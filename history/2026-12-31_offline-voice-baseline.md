# Offline Voice Engine — Baseline Review (Milestone 3.5)
Agent: @Developer-B  ·  Date: 2026-12-31 PKT

## Done
- Inspected outer root (gitlink pikachu@main) and nested pikachu repo (branch main @ 2fed9f3, working tree clean except TEAM_BUILD_PLAN.md edit + untracked history files).
- Confirmed Developer B ownership: `backend/api/` (FastAPI, SQLite WAL ledger, worker, offline voice runtime, approval enforcement). Developer A owns `frontend/` and `backend/native/`.
- Reviewed AGENTS.md, PRD.md, IMPLEMENTATION_PLAN.md, REVISED_IMPLEMENTATION_PLAN.md, TEAM_BUILD_PLAN.md, README.md, backend/api/src/README.md.
- Audited existing voice implementation:
  - `backend/api/src/voice.py` — Voice state machine (off/starting/waiting/listening/processing/muted/stop_unconfirmed), microphone capture, OpenWakeWord/SileroVAD/LocalSTT/Piper adapters, transcript validation, authenticated `submit()` job creation, mute/stop/cancellation/privacy (Privacy Pause), kill-switch gating, audit redaction.
  - `backend/api/src/voice_models.py` — LocalMic (sounddevice 16 kHz mono PCM16), OpenWakeWord, SileroVAD, Piper bindings.
  - `backend/api/tests/test_voice.py` — 24 tests with fake adapters, outbound socket guards, mute/stop/startup-cancel/privacy/kill-switch/concurrency cases.
  - `frontend/src/voice.ts` — `useVoice` hook + `VoiceClient` consuming `/v1/voice` (GET/status, POST/enable, POST/mute, POST/disable).
- Confirmed PRs #39 (Phase 5 contracts/Stop), #40 (privacy hardening), #41 (Playbook API), #49 (Stop capability permissions) are MERGED, not open.
- Confirmed `backend/api/src/main.py` calls `create_app()` with NO voice factory → voice endpoints return 503 until a local composition root supplies a factory + models.
- Confirmed no real audio/model deps installed: `sounddevice`, `numpy`, `torch` absent; `uv.lock` has no sounddevice/numpy/torch/onnx/whisper/piper; no model files (hey_pebble.onnx, silero_vad.jit, STT weights).
- Ran baseline: backend 105 tests pass (incl. 24 voice), ruff check + format clean; contracts 21 tests pass + typecheck clean; frontend vitest has pre-existing jsdom/localStorage failures unrelated to voice.

## Found
- `services/api/src/` holds only stale `.pyc` bytecode (untracked), no `.py` sources; real tracked source is `backend/api/src/`. Reported as a tree mismatch, not touched.
- Milestone 3.5 "Offline voice" benchmark item in TEAM_BUILD_PLAN.md is correctly unchecked (requires real models + hardware).
- High finding from prior review (2026-12-29 milestone-35-review): voice startup should invalidate pending enable on mute; default API supplies no model factory. Existing `test_cancel_startup` covers mute-during-startup.

## Next
- @Developer-B: implement configurable microphone device selection + availability in `LocalMic` (testable with fakes, no real audio needed); add tests; run backend + contract suites; update TEAM_BUILD_PLAN.md voice marks; produce honest delivery report (V1 complete; model-dependent stages BLOCKED pending real model assets + hardware).
