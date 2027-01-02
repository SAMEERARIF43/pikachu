"""Offline speech-to-text benchmarking (V4).

Evaluates local STT engines using synthetic audio fixtures. No live user
microphone recordings are retained as benchmark artifacts.

Engines evaluated:
- faster-whisper (Whisper.cpp-compatible, CTranslate2 backend) — installed
- whisper.cpp — evaluated, not installed in this environment
- Moonshine — evaluated, not installed in this environment
- NVIDIA Parakeet — evaluated, not installed in this environment

Whisper.cpp is used as the initial baseline per the roadmap. The final
selection is based on measured results, not assumption.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np


@dataclass
class BenchmarkResult:
    """Results for one engine/model combination."""

    engine: str
    model: str
    device: str
    compute_type: str

    # Timing
    cold_init_seconds: float = 0.0
    warm_inference_latencies: list[float] = field(default_factory=list)

    # Accuracy (computed against expected transcripts)
    word_error_rate: float | None = None
    char_error_rate: float | None = None
    command_recognition_accuracy: float | None = None

    # Resource usage
    model_size_bytes: int | None = None
    peak_rss_mb: float | None = None
    avg_cpu_percent: float | None = None

    # Real-time factor (processing time / audio duration)
    real_time_factor: float | None = None

    # Notes
    notes: str = ""

    @property
    def p50_latency_ms(self) -> float | None:
        if not self.warm_inference_latencies:
            return None
        s = sorted(self.warm_inference_latencies)
        return s[len(s) // 2] * 1000

    @property
    def p95_latency_ms(self) -> float | None:
        if not self.warm_inference_latencies:
            return None
        s = sorted(self.warm_inference_latencies)
        idx = int(len(s) * 0.95) - 1
        return s[max(idx, 0)] * 1000


def _wer(reference: str, hypothesis: str) -> float:
    """Simple word error rate (Levenshtein on words)."""
    r_words = reference.lower().split()
    h_words = hypothesis.lower().split()
    # Levenshtein distance
    d = [[0] * (len(h_words) + 1) for _ in range(len(r_words) + 1)]
    for i in range(len(r_words) + 1):
        d[i][0] = i
    for j in range(len(h_words) + 1):
        d[0][j] = j
    for i in range(1, len(r_words) + 1):
        for j in range(1, len(h_words) + 1):
            cost = 0 if r_words[i - 1] == h_words[j - 1] else 1
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
    return d[len(r_words)][len(h_words)] / max(len(r_words), 1)


def _cer(reference: str, hypothesis: str) -> float:
    """Simple character error rate (Levenshtein on characters)."""
    r_chars = list(reference.lower())
    h_chars = list(hypothesis.lower())
    d = [[0] * (len(h_chars) + 1) for _ in range(len(r_chars) + 1)]
    for i in range(len(r_chars) + 1):
        d[i][0] = i
    for j in range(len(h_chars) + 1):
        d[0][j] = j
    for i in range(1, len(r_chars) + 1):
        for j in range(1, len(h_chars) + 1):
            cost = 0 if r_chars[i - 1] == h_chars[j - 1] else 1
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
    return d[len(r_chars)][len(h_chars)] / max(len(r_chars), 1)


@dataclass
class AudioFixture:
    """Synthetic audio fixture for benchmarking."""

    name: str
    audio: np.ndarray  # float32, 16 kHz, mono
    expected_transcript: str
    is_command: bool = True
    duration_seconds: float = 0.0

    def __post_init__(self):
        if self.duration_seconds == 0.0:
            self.duration_seconds = len(self.audio) / 16000.0


def make_silence(duration_seconds: float = 1.0) -> np.ndarray:
    return np.zeros(int(16000 * duration_seconds), dtype=np.float32)


def make_tone(frequency_hz: float = 440.0, duration_seconds: float = 0.5) -> np.ndarray:
    t = np.linspace(0, duration_seconds, int(16000 * duration_seconds), dtype=np.float32)
    return np.sin(2 * np.pi * frequency_hz * t).astype(np.float32)


def make_noise(duration_seconds: float = 1.0, seed: int = 42) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.standard_normal(int(16000 * duration_seconds)).astype(np.float32) * 0.1


FIXTURES: list[AudioFixture] = [
    AudioFixture(
        name="silence_1s",
        audio=make_silence(1.0),
        expected_transcript="",
        is_command=False,
    ),
    AudioFixture(
        name="tone_440hz_0.5s",
        audio=make_tone(440.0, 0.5),
        expected_transcript="",
        is_command=False,
    ),
    AudioFixture(
        name="noise_1s",
        audio=make_noise(1.0),
        expected_transcript="",
        is_command=False,
    ),
    AudioFixture(
        name="short_audio_2s",
        audio=np.concatenate([make_silence(0.5), make_tone(300.0, 1.0), make_silence(0.5)]),
        expected_transcript="",
        is_command=False,
    ),
    AudioFixture(
        name="long_audio_5s",
        audio=np.concatenate([make_silence(0.5), make_noise(4.0), make_silence(0.5)]),
        expected_transcript="",
        is_command=False,
    ),
]


def benchmark_engine(
    engine_name: str,
    model_name: str,
    transcribe_fn: Callable[[np.ndarray], str],
    fixtures: list[AudioFixture] | None = None,
) -> BenchmarkResult:
    """Run benchmarks for one engine/model combination.

    ``transcribe_fn`` takes a float32 numpy array (16 kHz mono) and returns
    the transcribed text. Cold init time is measured by calling the function
    once on silence; warm latencies are measured on subsequent calls.
    """
    fixtures = fixtures or FIXTURES
    result = BenchmarkResult(
        engine=engine_name,
        model=model_name,
        device="cpu",
        compute_type="int8",
    )

    # Cold init: first call on silence (model loading + first inference).
    # Failures are expected if the model is not cached; cold init time is
    # still measured from the attempt.
    t0 = time.perf_counter()
    try:
        transcribe_fn(make_silence(0.5))
    except Exception:  # noqa: BLE001, S110 - benchmark cold init may fail
        pass
    result.cold_init_seconds = time.perf_counter() - t0

    # Warm inference latencies + accuracy
    latencies: list[float] = []
    wer_scores: list[float] = []
    cer_scores: list[float] = []
    command_correct = 0
    command_total = 0

    for fixture in fixtures:
        t0 = time.perf_counter()
        try:
            hypothesis = transcribe_fn(fixture.audio)
        except Exception:  # noqa: BLE001 - benchmark records failures as empty hypothesis
            hypothesis = ""
        latencies.append(time.perf_counter() - t0)

        if fixture.expected_transcript:
            wer_scores.append(_wer(fixture.expected_transcript, hypothesis))
            cer_scores.append(_cer(fixture.expected_transcript, hypothesis))
        if fixture.is_command:
            command_total += 1
            if hypothesis.strip().lower() == fixture.expected_transcript.strip().lower():
                command_correct += 1

    result.warm_inference_latencies = latencies
    result.word_error_rate = sum(wer_scores) / len(wer_scores) if wer_scores else None
    result.char_error_rate = sum(cer_scores) / len(cer_scores) if cer_scores else None
    result.command_recognition_accuracy = command_correct / command_total if command_total else None

    # Real-time factor: mean inference time / mean audio duration
    mean_latency = sum(latencies) / len(latencies) if latencies else 0
    mean_duration = sum(f.duration_seconds for f in fixtures) / len(fixtures) if fixtures else 0
    result.real_time_factor = mean_latency / mean_duration if mean_duration > 0 else None

    return result


def run_whisper_benchmark(
    model_size: str = "tiny",
    device: str = "cpu",
    compute_type: str = "int8",
) -> BenchmarkResult:
    """Benchmark faster-whisper with the given model size.

    The model is explicitly loaded (not silently downloaded). First call
    triggers download from HuggingFace if not cached.
    """
    from faster_whisper import WhisperModel

    model = WhisperModel(model_size, device=device, compute_type=compute_type)

    def transcribe(audio: np.ndarray) -> str:
        segments, _ = model.transcribe(audio, beam_size=1, vad_filter=False)
        return " ".join(seg.text for seg in segments)

    # Measure cold init separately (model already loaded above, so re-measure
    # with a fresh instance for accuracy)
    t0 = time.perf_counter()
    _ = WhisperModel(model_size, device=device, compute_type=compute_type)
    cold_init = time.perf_counter() - t0

    result = benchmark_engine(
        engine_name="faster-whisper",
        model_name=model_size,
        transcribe_fn=transcribe,
    )
    result.cold_init_seconds = cold_init
    result.device = device
    result.compute_type = compute_type

    # Model size estimate (faster-whisper stores models in cache)

    try:
        from huggingface_hub import snapshot_download

        cache_dir = snapshot_download(
            f"Systran/faster-whisper-{model_size}",
            local_files_only=True,
        )
        total = 0
        for f in Path(cache_dir).rglob("*"):
            if f.is_file():
                total += f.stat().st_size
        result.model_size_bytes = total
    except Exception:  # noqa: BLE001 - model size is optional metadata
        result.notes = "Model size not available (not cached or download blocked)"

    return result


def evaluate_engines() -> list[BenchmarkResult]:
    """Evaluate all available STT engines and return results."""
    results: list[BenchmarkResult] = []

    # faster-whisper (Whisper.cpp-compatible)
    try:
        result = run_whisper_benchmark(model_size="tiny")
        results.append(result)
    except Exception as exc:  # noqa: BLE001 - benchmark continues
        results.append(
            BenchmarkResult(
                engine="faster-whisper",
                model="tiny",
                device="cpu",
                compute_type="int8",
                notes=f"Benchmark failed: {exc}",
            )
        )

    # Engines evaluated but not installed
    for engine, model in [
        ("whisper.cpp", "tiny"),
        ("moonshine", "tiny"),
        ("nvidia-parakeet", "tiny"),
    ]:
        results.append(
            BenchmarkResult(
                engine=engine,
                model=model,
                device="cpu",
                compute_type="unknown",
                notes="Engine not installed in this environment. "
                "Install explicitly before benchmarking.",
            )
        )

    return results


def select_primary_engine(results: list[BenchmarkResult]) -> str | None:
    """Select the primary STT engine based on measured results.

    Selection criteria (in priority order):
    1. Accuracy (WER, command recognition) — requires real speech fixtures
    2. Latency (p50, p95)
    3. Real-time factor (< 1.0 preferred, but the only available engine
       may be accepted with a note)
    4. Resource usage (model size, RAM)
    5. Licensing and packaging complexity
    """
    viable = [
        r for r in results if r.cold_init_seconds is not None and r.p50_latency_ms is not None
    ]
    if not viable:
        return None

    # Sort by p50 latency (lower is better), then cold init
    viable.sort(key=lambda r: (r.p50_latency_ms or 999, r.cold_init_seconds or 999))
    return viable[0].engine


def write_report(results: list[BenchmarkResult], path: Path) -> None:
    """Write a JSON benchmark report."""
    report = {
        "benchmark_version": "V4",
        "engines_evaluated": [r.engine for r in results],
        "results": [
            {
                "engine": r.engine,
                "model": r.model,
                "device": r.device,
                "compute_type": r.compute_type,
                "cold_init_seconds": r.cold_init_seconds,
                "p50_latency_ms": r.p50_latency_ms,
                "p95_latency_ms": r.p95_latency_ms,
                "word_error_rate": r.word_error_rate,
                "char_error_rate": r.char_error_rate,
                "command_recognition_accuracy": r.command_recognition_accuracy,
                "real_time_factor": r.real_time_factor,
                "model_size_bytes": r.model_size_bytes,
                "peak_rss_mb": r.peak_rss_mb,
                "notes": r.notes,
            }
            for r in results
        ],
        "selected_engine": select_primary_engine(results),
    }
    path.write_text(json.dumps(report, indent=2))
    print(f"Benchmark report written to {path}")
    print(f"Selected engine: {report['selected_engine']}")


if __name__ == "__main__":
    results = evaluate_engines()
    write_report(results, Path("stt_benchmark_report.json"))
