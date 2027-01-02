# Track B stabilization and next development gate report
Agent: @Developer-B · Date: 2027-01-01 20:03 UTC

## Done
- Inspected outer root and nested pikachu repository: branch `fix/track-b-voice-stabilization` at `4c9f69f`, one commit ahead of `origin/main` (`4acb870`, the PR #64 merge). `origin/main` is an ancestor of the current branch, so the local tree already contains the approved integration base; no fetch/pull performed (would require authorization). Local `main` (`c1b1976`) is 23 commits behind `origin/main`.
- Working tree has 12 modified files and one untracked file (`docs/WINDOWS_VERIFICATION_HANDOFF.md`) — existing Developer B work preserved, not discarded or committed.
- Read AGENTS.md, TEAM_CHECKLIST.md, docs/TEAM_BUILD_PLAN.md, docs/REVISED_IMPLEMENTATION_PLAN.md, docs/PRD.md, backend/api/src/README.md, .github/workflows/ci.yml, .github/workflows/check.yml, and recent history records (latest: 2027-01-01_voice-stabilization.md).
- Analyzed the cancelled macOS backend-startup job (run 53182599899): ci.yml concurrency group `CI-${{ github.event.pull_request.number || github.ref }}` with `cancel-in-progress: true`; backend-startup matrix runs windows-latest + macos-latest. Most likely cause is concurrency cancellation of an in-progress job by a same-group rerun/re-trigger; cannot confirm without GitHub logs (fetch not authorized). macOS backend startup remains UNVERIFIED; subsequent run 53182599967 passed a separate check job only.
- Ran backend Python tests (venv, Python 3.14.4): full suite 202 passed; test_voice.py 35 passed; test_start.py 1 passed; retention tests 7 passed; T11 cost/deadline tests 15 passed. Four T11 tests fail only when a subset of files is run in a specific order (shared module/env state interference — `live.time` patching, env vars); they pass individually and the full suite is green, so this is test isolation, not an application defect.
- Confirmed retention implementation: `PEBBLE_ACTIVITY_RETENTION_DAYS` default 30, range 0–3650, unset/0 disables expiry, invalid values raise RuntimeError at `bound()`/`validate_limits()`; API (`summary_service.oldest_day`, activity read filters) and worker (`recap_due` purge) derive the same cutoff; expired activity deleted and stays deleted after reopen (test_retention_purge_survives_database_restart, test_activity_delete_survives_process_restart_and_reconnect). Production retention duration not yet agreed — requires both developers.
- Audited voice subsystem: voice.py and voice_models.py are real implementations (Voice lifecycle, LocalMic/sounddevice, OpenWakeWord, Silero VAD, Piper) but `create_app()` is called with `voice_factory=None` in main.py, so voice is off by default (enable → 503). Tests use adapter doubles; no physical mic, no real models, no network. Zero raw audio persistence verified (test_no_pcm_in_local_storage, wipe() throughout).
- Confirmed Milestone 3.5 remains open at 4/10; all 7 physical Windows checks UNVERIFIED (Developer A); Phase 4 live recording disabled; Phase 5 live execution disabled; no push/force-push/deploy.

## Found
- Backend evidence is complete and green for: test_voice.py (35 simulated cases), durable deletion after restart, T11 worker cost/deadline enforcement, authentication (401 voice + API), stop fences, Signed ApprovalRecord (test_agent/test_approvals), retention regression tests, SSE receipt/replay cursors (test_new_receipt_commits_first_event_before_replay; cursor -1 → 422, 999 → 409).
- macOS backend startup is the single open CI item; root cause not established from local evidence alone.
- The 4 T11 subset-run failures are test-ordering interference, reproducible only by combining test files in a non-default order; not a code defect.
- Retention behavior is implemented and tested; only the production duration value is undecided (joint A+B decision).
- Voice is real code but unwired by default; physical offline voice is the next major gate, gated on this stabilization report being reviewed.

## Next
- @Developer-B — Write this stabilization report and run log; do not begin large-scale offline voice implementation until the report is reviewed.
- @Developer-B — Request authorization to rerun the cancelled macOS backend-startup job (e.g. `gh run rerun 53182599899` or `gh run rerun --failed 53182599899`) to close the macOS startup CI gap.
- @Developer-A + @Developer-B — Agree the production `PEBBLE_ACTIVITY_RETENTION_DAYS` value (default currently 30; explicit 0 disables) and record both sign-offs before an upgraded worker starts.
- @Developer-A — Complete physical Windows Checks 1–7 on the Dell Inspiron 15 3535 pinned build including #51 (`1d043e8` / local base `4c9f69f`).
- @Developer-B — After report review, implement real offline voice in sequence: wire a local voice_factory (sounddevice mic → OpenWakeWord Hey Pebble → Silero VAD → local STT benchmark → authenticated job queue → optional Piper TTS), with mute/Privacy Pause/Stop cancellation, zero raw audio persistence, default-off capture, and network-disabled physical mic verification. No external voice API keys.
