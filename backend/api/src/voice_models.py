"""Bindings for preloaded, local models. No model lookup or downloads."""

from collections.abc import Callable
from dataclasses import dataclass
from threading import Event, Lock


class LocalMic:
    """PortAudio via sounddevice. Open lazily and suspend during STT and TTS."""

    def __init__(self, device=None):
        import sounddevice

        self.device = device
        self.stream = sounddevice.RawInputStream(
            samplerate=16000,
            channels=1,
            dtype="int16",
            blocksize=2560,
            device=device,
        )
        self.lock = Lock()
        self.closed = Event()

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
                if not self.stream.active:
                    self.stream.start()
                if self.stream.read_available >= 2560:
                    pcm, overflow = self.stream.read(2560)
                    view = memoryview(pcm).cast("B")
                    try:
                        if overflow:
                            raise RuntimeError("Input overflow")
                        return bytearray(view)
                    finally:
                        view[:] = bytes(len(view))
            self.closed.wait(0.01)
        return None

    def suspend(self):
        with self.lock:
            if not self.closed.is_set():
                self.stream.abort()

    def close(self):
        with self.lock:
            self.closed.set()
            self.stream.close()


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
        return float(self.model.predict(self.convert(frame))["hey_pebble"])


@dataclass
class SileroVAD:
    model: Callable
    convert: Callable = as_float

    def __call__(self, frame):
        # Advance every 512-sample window, including silence, in order.
        view = memoryview(frame)
        scores = [
            float(self.model(self.convert(view[i : i + 1024]), 16000))
            for i in range(0, len(frame), 1024)
        ]
        if not all(0 <= score <= 1 for score in scores):
            raise ValueError("Invalid VAD score")
        return sum(score >= 0.5 for score in scores) >= 2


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
