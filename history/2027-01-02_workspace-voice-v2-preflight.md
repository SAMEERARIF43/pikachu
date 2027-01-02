# Offline Voice V2 preflight and decision
Agent: @Developer-B with @auditor  ·  Date: 2027-01-02 15:32 PKT

## Done
- **V2 implementation NO-GO. V3 NO-GO.** Stopped at mandatory preflight. Reviewed the voice baseline, team audit, stabilization records, plans, checklist, current code and GitHub evidence.
- Branch `fix/track-b-backend-finalization` at `2c6e6cc3b3454276416995ce60a2393304f5b0b7`. No tracked changes at entry. Preserved the five original reports and a separate untracked threat model that appeared during review. This run added only this history file. No code, dependency, model, branch, commit, push, merge or deployment changes.
- [PR #68](https://github.com/SAMEERARIF43/pikachu/pull/68) remains open at this commit. [All six CI jobs](https://github.com/SAMEERARIF43/pikachu/actions/runs/53284011901) and [Check framework](https://github.com/SAMEERARIF43/pikachu/actions/runs/53284011862) succeeded. This includes Windows and macOS backend startup.
- The existing backend suite passed 204/204 in 68.01 seconds with temporary databases and loopback, including simulated voice tests. One Starlette TestClient deprecation warning. Ruff lint and formatting passed.

## Found
- **V1 approval missing.** The [baseline](2026-12-31_offline-voice-baseline.md) and [team audit](2027-01-01_team-build-audit.md) contain no explicit V1 GO. No separate V1 acceptance audit was located. The [stabilization report](../STABILIZATION_REPORT.md#L256-L260) for an earlier build allows conditional commit preparation and explicitly records NO-GO for real voice development. No superseding decision found.
- **Joint acceptance missing.** [Voice and replay](../TEAM_CHECKLIST.md#L28) and [joint verification](../docs/TEAM_BUILD_PLAN.md#L180-L182) remain open. Existing simulation and Windows evidence does not authorize physical Linux audio capture.
- **Microphone authorization missing.** No device enumeration, live capture, model inference or network isolation was attempted. Hardware availability remains unknown.
- [Current API](../backend/api/src/voice.py#L283) uses authenticated, loopback-only status, enable, mute and disable endpoints. [Default startup](../backend/api/src/main.py) supplies no factory, so enable returns 503. Device selection, health and validated event endpoints are absent.
- [Existing adapters](../backend/api/src/voice_models.py) support device selection, 16 kHz mono PCM16 reads of 2,560 samples and a model score named `hey_pebble`. The existing post-wake path can reach transcription and job submission through injected adapters. It cannot be enabled as a wake-only path unchanged.
- [Current lifecycle](../backend/api/src/voice.py#L74) uses a lock, one owner, request receipt times, a cancellation event, Privacy Pause and buffer wiping. [Synthetic persistence tests](../backend/api/tests/test_voice.py#L160) check marker absence in test files and logs. OS buffers, third-party copies, crash dumps and real hardware remain unverified.
- **Model blocked.** No verified Hey Pebble model, provenance, license or checksum located in this checkout. Python 3.12.16 environment lacks sounddevice, OpenWakeWord, NumPy and ONNX Runtime. No alternative phrase or model was used.

### V2 acceptance checklist
- [x] Existing backend regression suite and current branch CI checked. V2-specific review and CI remain pending.
- [ ] Physical capture, real Hey Pebble validation, duplicate suppression, lifecycle, authentication and zero executable jobs from wake events.
- [ ] Mute, Privacy Pause, emergency Stop during inference, stale request rejection, shutdown cleanup and zero raw audio persistence with real capture.
- [ ] Network-disabled operation with local IPC. Latency, false activations, missed detections, distances and noise performance are unmeasured.
- [ ] V2 implementation, automated coverage, hardware evidence, model documentation, review and acceptance. No Phase 4 recording or Phase 5 execution enabled.

## Next
- @Developer-A and @Developer-B — Record the explicit V1 GO and joint acceptance evidence for the agreed baseline.
- @Developer-B — Confirm explicit device-owner permission for Linux microphone tests before implementation. Once all required gates clear, address verified model provisioning and wake-only integration. Keep V3 closed pending V2 acceptance and separate authorization.
