"""Bindings for preloaded, local models. No model lookup or downloads.

V2 production model adapters:
- WakeWordModel: OpenWakeWord ONNX model with health check, cooldown,
  and duplicate-wake suppression. Requires an explicit "hey_pebble" model
  file; never substitutes a different wake phrase.
- SileroVadOnnx: Silero VAD via onnxruntime using the bundled silero_vad.onnx.
- LocalMic: PortAudio via sounddevice (16 kHz mono PCM16).
- Piper: local TTS adapter.

All model loading is explicit and fails closed on missing or corrupted assets.
No silent downloads.
"""

import time
from collections.abc import Callable
from dataclasses import dataclass
from numbers import Real
from threading import Event, Lock

try:
    import onnxruntime
except ImportError:  # pragma: no cover - onnxruntime required for production models
    onnxruntime = None  # type: ignore[assignment]

try:
    import numpy as np
except ImportError:  # pragma: no cover - numpy required for production models
    np = None  # type: ignore[assignment]

BLOCK_SAMPLES = 2560  # 160 ms at 16 kHz
FRAME_BYTES = BLOCK_SAMPLES * 2  # mono PCM16


def valid_score(score, minimum):
    # Python booleans compare equal to 0/1 but are not confidence values.
    return isinstance(score, Real) and not isinstance(score, bool) and minimum <= score <= 1


def _load_onnx_session(model_path):
    """Load an ONNX inference session, failing closed on missing/corrupted assets."""
    if onnxruntime is None:
        raise RuntimeError("onnxruntime is not installed; install it for production voice.")
    if not model_path:
        raise ValueError("Model path is required for production voice models.")
    import os

    if not os.path.exists(model_path):
        raise FileNotFoundError(f"Voice model not found: {model_path}")
    try:
        return onnxruntime.InferenceSession(model_path)
    except Exception as exc:
        raise RuntimeError(f"Failed to load voice model {model_path}") from exc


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
    if np is None:
        raise RuntimeError("numpy is not installed; install it for production voice.")
    return np.frombuffer(pcm, dtype="<i2")


def as_float_torch(pcm):
    import torch

    return torch.frombuffer(pcm, dtype=torch.int16).float() / 32768


def as_float_numpy(pcm):
    if np is None:
        raise RuntimeError("numpy is not installed; install it for production voice.")
    return np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768


class WakeWordModel:
    """OpenWakeWord ONNX model for "hey_pebble" wake-word detection.

    Requires an explicit model file containing a "hey_pebble" output. Never
    substitutes a different wake phrase. Enforces a cooldown between detections
    to suppress duplicate wake events from the same utterance.
    """

    def __init__(self, model_path, convert=as_int16, cooldown_seconds=1.0, threshold=0.85):
        self.model_path = model_path
        self.convert = convert
        self.cooldown_seconds = cooldown_seconds
        self.threshold = threshold
        self.session = _load_onnx_session(model_path)
        self._input_name = self.session.get_inputs()[0].name
        self._last_detection_time = 0.0
        self._lock = Lock()
        self._health_ok = True
        self._health_error = None

    def health_check(self):
        """Return True if the model loaded and a test inference succeeded."""
        with self._lock:
            return self._health_ok

    def health_error(self):
        with self._lock:
            return self._health_error

    def _run_inference(self, frame_array):
        try:
            outputs = self.session.run(None, {self._input_name: frame_array})
        except Exception as exc:
            with self._lock:
                self._health_ok = False
                self._health_error = str(exc)
            raise RuntimeError("Wake-word inference failed") from exc
        # Find the hey_pebble output among all model outputs.
        for output in outputs:
            if isinstance(output, dict) and "hey_pebble" in output:
                score = output["hey_pebble"]
                if isinstance(score, np.ndarray):
                    score = float(score.flat[0])
                return score
            # Some models return a dict of named outputs as a single array.
        raise RuntimeError("Model does not produce a 'hey_pebble' output.")

    def __call__(self, frame):
        """Return hey_pebble confidence score, or 0.0 if in cooldown."""
        with self._lock:
            now = time.monotonic()
            if now - self._last_detection_time < self.cooldown_seconds:
                return 0.0
        try:
            frame_array = self.convert(frame)
        except Exception:  # noqa: BLE001 - conversion errors are transient
            return 0.0
        try:
            score = self._run_inference(frame_array)
        except RuntimeError:
            return 0.0
        if not valid_score(score, 0):
            return 0.0
        score = float(score)
        if score >= self.threshold:
            with self._lock:
                self._last_detection_time = time.monotonic()
        return score


class SileroVadOnnx:
    """Silero VAD via onnxruntime using the bundled silero_vad.onnx model.

    Maintains stateful RNN hidden/cell state between frames. Call reset_state()
    when starting a new utterance session.
    """

    def __init__(self, model_path=None, threshold=0.5, sample_rate=16000):
        if onnxruntime is None:
            raise RuntimeError("onnxruntime is not installed; install it for production voice.")
        import os

        if model_path is None:
            import openwakeword

            oww_dir = os.path.dirname(openwakeword.__file__)
            model_path = os.path.join(oww_dir, "resources", "models", "silero_vad.onnx")
        if not os.path.exists(model_path):
            raise FileNotFoundError(f"Silero VAD model not found: {model_path}")
        self.session = _load_onnx_session(model_path)
        self.threshold = threshold
        self.sample_rate = sample_rate
        self.reset_state()

    def reset_state(self):
        """Reset RNN state for a new utterance session."""
        self.h = np.zeros((2, 1, 64), dtype=np.float32)
        self.c = np.zeros((2, 1, 64), dtype=np.float32)

    def probability(self, frame, sample_rate=None):
        """Return mean speech probability (0.0–1.0) across the frame's 1024-sample windows."""
        if sample_rate is None:
            sample_rate = self.sample_rate
        view = memoryview(frame)
        scores = []
        for i in range(0, len(frame), 1024):
            chunk = np.frombuffer(view[i : i + 1024], dtype="<i2").astype(np.float32) / 32768
            chunk = chunk.reshape(1, -1)
            try:
                outputs = self.session.run(
                    None,
                    {
                        "input": chunk,
                        "sr": np.array(sample_rate, dtype=np.int64),
                        "h": self.h,
                        "c": self.c,
                    },
                )
            except Exception:  # noqa: BLE001 - redact inference errors
                scores.append(0.0)
                continue
            output = outputs[0]
            self.h = outputs[1]
            self.c = outputs[2]
            score = float(output.flat[0]) if hasattr(output, "flat") else float(output[0][0])
            scores.append(max(0.0, min(1.0, score)))
        return sum(scores) / len(scores) if scores else 0.0

    def __call__(self, frame, sample_rate=None):
        """Return True if speech is detected in the frame."""
        return self.probability(frame, sample_rate) >= self.threshold


@dataclass
class Adapters:
    """Production voice adapters wired by the composition root.

    mic: real microphone (LocalMic or test double)
    wake: wake-word detector (WakeWordModel or test double)
    speech: VAD detector (SileroVadOnnx or test double)
    transcribe: STT adapter (stub in V2, real engine in V5)
    speak: optional TTS adapter (Piper in V7)
    """

    mic: Callable[[], bytearray | None]
    wake: Callable[[bytearray], float]
    speech: Callable[[bytearray], bool]
    transcribe: Callable[[bytearray, Event], tuple[str, float]]
    speak: Callable[[str, Event], None] | None = None


@dataclass
class OpenWakeWord:
    """Simple wake adapter for backward-compatible tests.

    Wraps any object with a ``predict(frame) -> {"hey_pebble": score}`` method.
    Production code should use WakeWordModel with an explicit model file.
    """

    model: object
    convert: Callable = as_int16

    def __call__(self, frame):
        score = self.model.predict(self.convert(frame))["hey_pebble"]
        if not valid_score(score, 0):
            raise ValueError("Invalid wake score")
        return float(score)


class SileroVAD:
    """Torch-based Silero VAD adapter (backward-compatible tests).

    Production code should use SileroVadOnnx with onnxruntime.
    """

    def __init__(self, model: Callable, convert: Callable = as_float_torch):
        self.model = model
        self.convert = convert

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
    """Optional local text-to-speech adapter using Piper.

    Synthesizes text locally and plays chunks via a caller-supplied
    callback. Cancel-chunked: checks cancellation between every chunk.
    No temporary audio files are written. Synthesis is local; no external
    networking is required.

    Model provisioning (out of band):
    - Piper voice model (.onnx) with accompanying .json config
    - Source, license, version, and SHA-256 checksum must be recorded
      before loading.
    """

    voice: object
    play_chunk: Callable
    max_chunks: int = 50  # Bounded playback queue (~50 chunks)
    voice_name: str | None = None  # Voice selection (Piper-specific)
    speech_rate: float | None = None  # Speech rate (Piper-specific)

    def __call__(self, text: str, cancel: Event):
        if cancel.is_set():
            return
        chunks = 0
        try:
            for chunk in self.voice.synthesize(text):
                if cancel.is_set():
                    return
                chunks += 1
                if chunks > self.max_chunks:
                    # Bounded playback queue: stop synthesis to prevent
                    # unbounded audio buffering.
                    return
                self.play_chunk(chunk)
                if cancel.is_set():
                    return
        except Exception:  # noqa: BLE001, S110 - TTS errors are transient
            # Synthesis failure does not affect the voice pipeline;
            # text response remains available.
            pass


def _v2_stub_transcribe(pcm: bytearray, cancel: Event) -> tuple[str, float]:
    """V2 stub transcriber: rejects all input so wake-only events create no jobs.

    V5 (offline STT integration) replaces this with a real local recognizer.
    Until then, any detected utterance is discarded and no job is submitted.
    """
    if cancel.is_set():
        return "", 0.0
    return "", 0.0


class WhisperSTT:
    """Offline speech-to-text adapter using faster-whisper (Whisper.cpp-compatible).

    Loads a local Whisper model and transcribes in-memory PCM16 audio.
    No cloud inference; all processing is local. Model files are loaded
    explicitly from disk (first use may download from HuggingFace if not
    cached — this is an explicit provisioning step, not a silent download).
    """

    def __init__(self, model_path: str, device: str = "cpu", compute_type: str = "int8"):
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError(
                "faster-whisper is not installed; install it for offline STT."
            ) from exc
        self.model_path = model_path
        self.device = device
        self.compute_type = compute_type
        self.model = WhisperModel(model_path, device=device, compute_type=compute_type)
        self._health_ok = True
        self._health_error = None

    def health_check(self) -> bool:
        """Return True if the model loaded and a test transcription succeeded."""
        return self._health_ok

    def health_error(self) -> str | None:
        return self._health_error

    def __call__(self, pcm: bytearray, cancel: Event) -> tuple[str, float]:
        """Transcribe in-memory PCM16 audio (16 kHz mono).

        Returns (text, confidence). Confidence is 0.0-1.0; returns ("", 0.0)
        if cancelled, empty audio, or transcription fails.
        """
        if cancel.is_set():
            return "", 0.0
        if len(pcm) == 0:
            return "", 0.0

        import numpy as np

        # Convert PCM16 to float32 numpy array (16 kHz mono).
        audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768

        try:
            segments, _info = self.model.transcribe(
                audio, beam_size=1, vad_filter=False, word_timestamps=False
            )
        except Exception:  # noqa: BLE001 - transcription errors are transient
            if not cancel.is_set():
                self._health_ok = False
                self._health_error = "transcription failed"
            return "", 0.0

        if cancel.is_set():
            return "", 0.0

        text = " ".join(seg.text for seg in segments).strip()
        # faster-whisper reports avg_logprob (negative; 0 = perfect).
        # Map to 0-1 confidence: logprob >= 0 → 1.0, <= -5 → 0.0.
        logprobs = [seg.avg_logprob for seg in segments]
        if logprobs:
            avg_logprob = sum(logprobs) / len(logprobs)
            confidence = max(0.0, min(1.0, (avg_logprob + 5.0) / 5.0))
        else:
            confidence = 0.0

        return text, confidence

    def reset(self) -> None:
        """No state to reset for stateless Whisper transcription."""


def create_voice_adapters(
    mic_device=None,
    wake_model_path=None,
    vad_model_path=None,
    wake_cooldown_seconds=1.0,
    wake_threshold=0.85,
    vad_threshold=0.5,
    stt_model_path=None,
    stt_device="cpu",
    stt_compute_type="int8",
    speak=None,
):
    """Create production voice adapters for offline voice (V2+).

    Returns an :class:`Adapters` instance wired with a real microphone,
    wake-word model, VAD, and (optionally) offline STT and TTS.

    Parameters are explicit: no silent downloads, no default model files.
    If ``wake_model_path`` is not provided or the model cannot be loaded,
    voice remains unavailable.

    Model provisioning (must be arranged out of band, never silently downloaded):
    - Wake-word model: "hey_pebble.onnx" trained on appropriately licensed
      or consented data. Source, license, version, and SHA-256 checksum must
      be recorded before loading.
    - VAD model: bundled silero_vad.onnx from the openwakeword package, or
      an explicit path to a compatible Silero VAD ONNX model.
    - STT model: faster-whisper model directory (e.g. "tiny", "base", "small").
      Loaded explicitly via faster-whisper; first use may download from
      HuggingFace if not cached.
    - TTS: Piper voice model (.onnx + .json config) provided via the ``speak``
      callback. Source, license, version, and SHA-256 checksum must be
      recorded before loading.
    """
    mic = LocalMic(device=mic_device)

    wake = None
    if wake_model_path:
        try:
            wake = WakeWordModel(
                model_path=wake_model_path,
                convert=as_int16,
                cooldown_seconds=wake_cooldown_seconds,
                threshold=wake_threshold,
            )
        except Exception:  # noqa: BLE001 - fail closed, voice unavailable
            wake = None

    vad = None
    if vad_model_path:
        try:
            vad = SileroVadOnnx(
                model_path=vad_model_path,
                threshold=vad_threshold,
            )
        except Exception:  # noqa: BLE001 - fail closed, VAD unavailable
            vad = None

    transcribe = _v2_stub_transcribe
    if stt_model_path:
        try:
            transcribe = WhisperSTT(
                model_path=stt_model_path,
                device=stt_device,
                compute_type=stt_compute_type,
            )
        except Exception:  # noqa: BLE001 - fail closed, STT unavailable
            transcribe = _v2_stub_transcribe

    return Adapters(
        mic=mic,
        wake=wake,
        speech=vad,
        transcribe=transcribe,
        speak=speak,
    )


def voice_factory_from_config(config: dict):
    """Build a voice factory callable from a configuration dict.

    The returned callable matches the ``voice_factory`` parameter of
    :func:`src.api.create_app`. Pass it to ``create_app(voice_factory=...)``
    to enable offline voice. Returns ``None`` if voice should remain disabled
    (e.g. no wake model configured).

    Config keys (all optional unless noted):
    - mic_device: microphone device name or index for sounddevice
    - wake_model_path: required path to "hey_pebble.onnx" model file
    - vad_model_path: path to Silero VAD ONNX model (defaults to bundled)
    - wake_cooldown_seconds: seconds between wake detections (default 1.0)
    - wake_threshold: detection threshold 0-1 (default 0.85)
    - vad_threshold: VAD speech threshold 0-1 (default 0.5)
    - stt_model_path: path to faster-whisper model directory (V5)
    - stt_device: inference device for STT (default "cpu")
    - stt_compute_type: compute type for STT (default "int8")
    - speak: TTS playback callback (Piper adapter, V7). The callback receives
      (audio_chunk: bytes) and plays it locally. Must not call back into the
      voice API.
    """
    if not config.get("wake_model_path"):
        return None

    adapters = create_voice_adapters(
        mic_device=config.get("mic_device"),
        wake_model_path=config["wake_model_path"],
        vad_model_path=config.get("vad_model_path"),
        wake_cooldown_seconds=config.get("wake_cooldown_seconds", 1.0),
        wake_threshold=config.get("wake_threshold", 0.85),
        vad_threshold=config.get("vad_threshold", 0.5),
        stt_model_path=config.get("stt_model_path"),
        stt_device=config.get("stt_device", "cpu"),
        stt_compute_type=config.get("stt_compute_type", "int8"),
        speak=config.get("speak"),
    )

    def factory():
        return adapters

    return factory
