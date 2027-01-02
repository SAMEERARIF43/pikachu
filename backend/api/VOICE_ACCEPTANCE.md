# Pebble offline voice review

**Decision pending. Real microphone work and release remain NO-GO.** This record is for Developer A, Developer B and the Linux device owner. Evaluating the V1 foundation does not authorize a microphone session or live execution.

## Candidate and scope

Base commit `2c6e6cc3b3454276416995ce60a2393304f5b0b7` on `fix/track-b-backend-finalization` has six passing [CI jobs](https://github.com/SAMEERARIF43/pikachu/actions/runs/53284011901) and a passing [framework check](https://github.com/SAMEERARIF43/pikachu/actions/runs/53284011862). [PR #68](https://github.com/SAMEERARIF43/pikachu/pull/68) was open at review. Those results cover the base only. The local V1 corrections require review and CI on their eventual commit.

The [roadmap](../../docs/IMPLEMENTATION_PLAN.md#phase-3--offline-hands-free-voice-hey-pebble) assigns offline voice to product Phase 3. The [team plan](../../docs/TEAM_BUILD_PLAN.md#integration-milestone-35) places it in Milestone 3.5. The V1 and V2 terms below describe the voice work. No separate approved V3 conversational feature set or selected speech recognizer was found. Product Phases 4 and 5 cover teaching and local task execution. Both live paths stay disabled.

## V1 review evidence

On 2027-01-02 the local Linux candidate passed 241 backend tests in 86.15 seconds, including 72 voice cases. The separate voice run passed all 72. Ruff lint, formatting and offline lock and environment checks passed on Python 3.12.16. The suite emitted one Starlette TestClient deprecation warning. The existing activity panel suite passed 67 tests on Node 26 with the workaround below. Sessions, devices, model responses and audio were synthetic.

To identify the reviewed code before a commit is assigned, run this from the repository root. The SHA-256 of the local source and test diff was `a9aa97009d69c8029181f200e0e38897c39fd6e4478b2f012b8133e18e0d238a`. Review the final commit and CI together before signing.

```sh
git diff 2c6e6cc -- backend/api/src/activity.py backend/api/src/api.py \
  backend/api/src/voice.py backend/api/src/voice_models.py backend/api/tests/test_voice.py | sha256sum
```

| Item | Evidence and limits |
|---|---|
| Controls and isolation | Existing authenticated loopback API and single-owner capture. Unauthenticated requests, remote enable attempts and interference from another workspace are covered by [voice tests](tests/test_voice.py). |
| Cancellation | Synthetic tests cover delayed enable, overlapping pauses, failed pause storage, late model results, operator blocking, in-flight frame cleanup and cancellation at job admission. |
| Resources | Injected failures cover absent dependencies, device denial, short reads, unexpected disconnect, thread startup, slow or failed close and API shutdown. A fresh app opens with voice off. See [cleanup limits](src/README.md#lifecycle-and-privacy-limits). |
| Job boundaries | A valid synthetic transcript reaches only the existing Northwind meeting-brief path. Tests cover a single committed job, duplicate worker delivery, event replay from 0 and 1, workspace isolation, Stop and rejection of malformed recognition results. A wake score alone cannot submit a job. |
| Audio privacy | The synthetic marker test checks mutable frames, application logs and disposable SQLite files. It provides no evidence about real driver buffers, crash dumps or network isolation. |
| Desktop | Existing controls use status, enable, mute and disable only. Developer A owns [the panel](../../frontend/src/ActivityPanel.tsx) and [tray integration](../../frontend/src/trayStop.ts). The tray halt currently stops tracking and teaching separately from voice. |

### Reproduce the baseline

Use the locked Python 3.12 environment, loopback access, an isolated home and disposable database. Run from `backend/api` after the development environment is installed. The tests inject devices and model responses without accessing a microphone.

```sh
uv lock --check --offline
uv sync --check --locked --offline
trial=$(mktemp -d)
run_pebble_tests() {
  env -i PATH="$PWD/.venv/bin:/usr/bin:/bin" HOME="$trial" TMPDIR="$trial" \
    LANG=C.UTF-8 PEBBLE_DATABASE_URL="sqlite:///$trial/fallback.sqlite3" \
    .venv/bin/python -B -m pytest -q -p no:cacheprovider --tb=line --show-capture=no "$@"
}
run_pebble_tests tests/test_voice.py
run_pebble_tests
.venv/bin/ruff check --no-cache src tests
.venv/bin/ruff format --no-cache --check src tests
```

Use Node 24 from the repository root for `npm test`. On Node 26 the local workaround is `NODE_OPTIONS=--no-experimental-webstorage npm test`.

## Decisions to record

Each reviewer should identify the exact build, date, decision and evidence link. A pending row grants no authority. Keep private device information and credentials out of this record.

| Decision | Reviewer | Build or scope | Result | Evidence |
|---|---|---|---|---|
| V1 stabilization and permission to start real integration | Responsible developer | Pending | Pending | Pending |
| Desktop and backend acceptance of the same V1 candidate | Developer A | Pending | Pending | Pending |
| Desktop and backend acceptance of the same V1 candidate | Developer B | Pending | Pending | Pending |
| Local microphone use for the agreed Linux test session | Device owner | Pending | Pending | Pending |
| Runtime licenses and verified Hey Pebble assets | Developer B and security reviewer | Pending | Pending | Pending |

## Remaining work in dependency order

1. **Developer A and B** review the candidate, attach its CI run and record the V1 decision and both sign-offs. For desktop Stop, test from visible and hidden panels, during delayed enable and after reload. Confirm that a tray halt requests authenticated mute, displays an unconfirmed stop on failure, and never re-enables capture on acknowledgement. Preserve separate controls for already committed jobs.
2. **Developer B** after the required approvals, review and lock optional runtime dependencies. Record the exact model source, training rights or consent, license, version and SHA-256 of each asset. Verify the custom `hey_pebble` model and feature models before loading. Fail closed for missing or altered assets. Never substitute a different phrase.
3. **Both** isolate wake-only validation from the existing synthetic transcript path. Verify device selection, health, duplicate suppression, cancellation and zero jobs before advancing. Review any interface change together. Keep microphone testing conditional on separate device-owner permission.
4. **Authorized tester** provision verified assets first. Use an approved offline environment that retains local IPC. Record the isolation method and verify external connectivity is blocked. Start the API and desktop with capture off, then explicitly enable the selected input. Compare one intended wake per trial at recorded distances and noise conditions against unrelated speech and silence. Repeat during mute, Privacy Pause, emergency Stop and after restart. Verify no late events, outbound connections, raw audio files, logs or jobs. Record counts of attempts, misses, duplicate events, false activations per hour and latency percentiles. Keep only aggregate measurements.
5. **Developer B and both reviewers** after wake-only acceptance, validate speech segmentation and benchmark the planned local recognizers. Verify only authorized intents can use normal admission and Stop controls. Test optional local playback with cancellation and microphone suspension. Record offline evidence separately from synthetic results. Complete [joint acceptance](../../TEAM_CHECKLIST.md#L28) before changing the milestone status.

No real detection latency, accuracy, missed-wake, false-activation or hardware results are available for this candidate.
