"""Bindings for preloaded, local models. No model lookup or downloads."""

from collections.abc import Callable
from dataclasses import dataclass
from numbers import Real
from threading import Event, Lock

BLOCK_SAMPLES = 2560  # 160 ms at 16 kHz
FRAME_BYTES = BLOCK_SAMPLES * 2  # mono PCM16


def valid_score(score, minimum):
    # Python booleans compare equal to 0/1 but are not confidence values.
    return isinstance(score, Real) and not isinstance(score, bool) and minimum <= score <= 1


class LocalMic:
    """PortAudio via sounddevice. Open lazily and suspend during STT and TTS."""

    def __init__(self, device=None):
        import sounddevice

        self.device = device
        self.stream = sounddevice.RawInputStream(
            samplerate=16000,
            channels=1,
            dtype="int16",
            blocksize=BLOCK_SAMPLES,
            device=device,
        )
        self.lock = Lock()
        self.closed = Event()
        self._released = False
        self._started = False

    @classmethod
    def available_devices(cls):
        """Return the sounddevice device list for the composition root to present.

        The caller validates a requested microphone device before constructing
        LocalMic; an invalid device raises from sounddevice at stream open.
        """
        import sounddevice

        return sounddevice.query_devices()

    def read(self):
        # Poll availability so close never races a blocking PortAudio read.
        while not self.closed.is_set():
            with self.lock:
                if self.closed.is_set():
                    return None
                if not self._started:
                    if not self.stream.active:
                        self.stream.start()
                    self._started = True
                if not self.stream.active:
                    raise RuntimeError("Input device stopped")
                if self.stream.read_available >= BLOCK_SAMPLES:
                    pcm, overflow = self.stream.read(BLOCK_SAMPLES)
                    view = memoryview(pcm).cast("B")
                    try:
                        if overflow:
                            raise RuntimeError("Input overflow")
                        if len(view) != FRAME_BYTES:
                            raise RuntimeError("Invalid input block")
                        return bytearray(view)
                    finally:
                        view[:] = bytes(len(view))
            self.closed.wait(0.01)
        return None

    def suspend(self):
        with self.lock:
            if not self.closed.is_set():
                self.stream.abort()
                self._started = False

    def close(self):
        with self.lock:
            self.closed.set()
            if not self._released:
                self.stream.close()
                self._released = True


def as_int16(pcm):
    import numpy as np

    return np.frombuffer(pcm, dtype="<i2")


def as_float(pcm):
    import torch

    return torch.frombuffer(pcm, dtype=torch.int16).float() / 32768


@dataclass
class OpenWakeWord:
    model: object
    convert: Callable = as_int16

    def __call__(self, frame):
        score = self.model.predict(self.convert(frame))["hey_pebble"]
        if not valid_score(score, 0):
            raise ValueError("Invalid wake score")
        return float(score)


@dataclass
class SileroVAD:
    model: Callable
    convert: Callable = as_float

    def __call__(self, frame):
        # Advance every 512-sample window, including silence, in order.
        view = memoryview(frame)
        voiced = 0
        for i in range(0, len(frame), 1024):
            output = self.model(self.convert(view[i : i + 1024]), 16000)
            score = output.item() if hasattr(output, "item") else output
            if not valid_score(score, 0):
                raise ValueError("Invalid VAD score")
            voiced += int(score >= 0.5)
        return voiced >= 2


@dataclass
class Piper:
    voice: object
    play_chunk: Callable

    def __call__(self, text: str, cancel: Event):
        if cancel.is_set():
            return
        for chunk in self.voice.synthesize(text):
            if cancel.is_set():
                return
            self.play_chunk(chunk)
            if cancel.is_set():
                return
