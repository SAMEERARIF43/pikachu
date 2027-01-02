# Developer B backend verification and Windows handoff
Agent: @Codex with @qa-tester, @security-tester and @auditor · Date: 2027-01-02 00:55 PKT

## Done

**204/204 local backend tests passed. NO-GO for pushing the current branch.** The tested code includes uncommitted work. Pushing HEAD alone would omit the spend controls, deletion evidence and worker fixes. No commit, staging, push, Git fetch, merge, deployment or pointer change occurred. Phase 4 recording and Phase 5 execution stayed disabled.

### Candidate identity

- The outer checkout is `master` at `026eae9`. HEAD and index still record the mode-160000 `pikachu` entry at `13f2170`. There is no `.gitmodules` mapping, so recursive submodule status fails in the outer root. The nested checkout has its own Git history and no child gitlinks.
- The nested checkout is `fix/track-b-voice-stabilization` at `4c9f69f`, the retention follow-up to PR #64 (`4acb870`). Local refs show 1 ahead of `origin/main` and 6 ahead of `origin/fix/track-b-voice-stabilization` (`a29477e`), 0 behind either. Remote state may differ. Neither repository had staged or unmerged entries.
- `git merge-base --is-ancestor 5bb2aaa HEAD` succeeded. `git diff 5bb2aaa -- backend/api/tests/test_voice.py` was empty. PR #63, HEAD and the working file all have blob `1b30848f115e2792f716a0aa42dd1662bbc1fd31`. No conflict markers remain.
- At the start, 12 tracked files were modified and [the Windows handoff](../docs/WINDOWS_VERIFICATION_HANDOFF.md) was untracked. Existing changes included the spend tables, provider limits, lease recovery, consent checks and activity restart test. The tracked Python sources and tests used for the final run have digest `db370bd1f15f883f993b032bbb8b9cb88fe225c4815b9cd63572ebc0ee0fc341` from `git ls-files -- 'src/*.py' 'tests/*.py' | sort | xargs sha256sum | sha256sum` in `backend/api`.

### Local test evidence

Ubuntu 26.04.1 x86-64, Python 3.14.4, pytest 9.2.0, Ruff 0.17.8. Used the [documented virtualenv commands](2027-01-01_voice-stabilization.md) from `backend/api` with isolated HOME, temporary databases and synthetic sessions. Sandbox socket restrictions caused the first attempt to time out. The successful runs used local sockets with no live provider access. No dependencies were installed.

```sh
trial=$(mktemp -d)
run_backend_tests() {
  env -i PATH="$PWD/.venv/bin:/usr/bin:/bin" HOME="$trial" TMPDIR="$trial" \
    PEBBLE_DATABASE_URL="sqlite:///$trial/fallback.sqlite3" LANG=C.UTF-8 \
    timeout 180s .venv/bin/python -B -m pytest -q -p no:cacheprovider \
    --tb=no --show-capture=no "$@"
}
run_backend_tests tests/test_voice.py
run_backend_tests tests/test_activity.py
run_backend_tests -k t11
run_backend_tests
.venv/bin/ruff check --no-cache src tests
.venv/bin/ruff format --no-cache --check src tests
```

| Check | Observed |
| --- | --- |
| Starting working tree | 198 passed, including 35 voice cases |
| Final full suite | 204 passed in 58.57 s, no skips or failures. One Starlette warning about deprecated use of httpx in TestClient |
| Voice | 35 simulated cases, including authentication, queueing, mute, startup races, Pause, cancellation and Stop replay |
| Activity and ledger migration | 19 activity and 14 migration cases |
| Queue, worker and recovery | 30 core, 37 workspace and 4 recovery cases, including authenticated HTTP, SSE reconnect and worker process termination |
| Other regression suites | 27 agent, 27 approvals, 10 Playbooks and 1 launcher case |
| Targeted T11 | 25 passed, included in the 204 |
| Concurrency repeats | Five runs of `-k 't11_concurrent or t11_shared_provider_slot or queue_limit_across_workspaces'`, 4/4 each |
| Test order | `run_backend_tests tests/test_core.py tests/test_recovery.py tests/test_agent.py tests/test_workspace.py` passed 98/98 in 50.82 s. Reversing the file order passed 98/98 in 52.53 s |
| Static checks | Ruff lint passed, 35 files already formatted. Git whitespace checks passed |

The [CI workflow](../.github/workflows/ci.yml) calls uv with Python 3.12. Both were unavailable locally. Installed FastAPI 0.168.5 and rpds-py 2026.12.2 differ from the lockfile's 0.168.4 and 2026.9.1. The [team plan](../docs/TEAM_BUILD_PLAN.md) reports earlier Python and Windows startup CI success at #64 and a cancelled macOS startup job. The cause of that cancellation is unverified. No hosted run covers these local edits.

## Found

### Deletion and retention

The [activity regression](../backend/api/tests/test_activity.py) reopens a file-backed SQLite WAL database in a fresh interpreter. Missing and invalid sessions returned 401 and a simulated non-loopback peer returned 403. Owner scope comes from the session. A second workspace remained intact.

A separate temporary `activity_probe.py` ran with `.venv/bin/python -B`, loopback Uvicorn, actual HTTP clients, three successive API processes and three fresh processes calling the worker's `recap_due`. It used a synthetic clock across local midnight and explicit retention 0 to exclude automatic expiry. Each database integrity check returned `ok`.

| Observation | Target intervals / recaps | Other workspace | Both 12h and 24h totals |
| --- | --- | --- | --- |
| First API exited, maintenance ran, replacement API authenticated | 2 / 1 | 1 / 1 | 60 s active, 60 s idle |
| Two denied DELETE requests | 2 / 1 | 1 / 1 | Unchanged |
| Authorized `DELETE /v1/activity` returned 204, API exited and maintenance ran | 0 / 0 | 1 / 1 | 0 s active, 0 s idle |
| Third API, fresh session, explicit re-consent and another maintenance pass | 0 / 0 | 1 / 1 | Zero, no categories |

Pause survived deletion. Tracking and labels were off. Stale consent returned 409 and resubmitting a minute with the old generation returned `recorded=false`. This verifies the active SQLite ledger. Backup restoration and the Windows panel still need separate evidence.

An independent disposable database check fixed local time at 2026-03-15. Both unset retention and explicit 30 kept February 13 and purged February 12, even while paused. Explicit 0 kept both dates. The unset default is **today plus 30 previous local days**. Only explicit 0 disables expiry. The team must still agree on the duration and verify the deployed API and worker match.

### T11 and fixes

The [T11 gate](../docs/TEAM_BUILD_PLAN.md#6-joint-exit-gates-both-owners-sign-off-together) requires time and cost limits to hold under concurrency, with verified and missing work distinguishable. All provider responses here came from test doubles.

- Two workers using independent database engines raced for the last affordable request. At 7 units per attempt and a daily cap of 35, exactly five attempts were accepted. Both partial briefs retained Calendar evidence, identified the missing Gmail context and omitted the draft. Retrying either job and submitting a new one after deletion returned 429. A separate job with exactly five affordable attempts completed with both sources. The 80% warning fired.
- Concurrent synthetic steps crossed the job deadline. Neither published artifacts. Both retries returned 409. The tests also covered paused expiry, step timeouts, publication rollback, the retry ceiling and the operator switch.
- A worker exited immediately after reserving 7 units. The replacement retained the charge, rejected a retry at the job cap, expired the abandoned slot and admitted separate work. The crash test advanced lease times in the isolated database. The recovery suite also killed a real synthetic worker, restarted it and verified contiguous replay and a single brief and draft.
- Four added regressions failed before correction. During client setup Stop or expiry could precede an HTTP attempt. An expired API deadline could also roll back slot release, and a worker could emit a start after the claim deadline. Two further tests exposed setup and teardown delays during the first fix. All six now pass.
- [Google client](../backend/api/src/google.py) and [limits](../backend/api/src/limits.py) now bound the whole client lifetime and recheck authorization, remaining time and spend immediately before dispatch. Only cleanup of the acquired slot runs outside an expired API deadline. The charge remains. [Live worker](../backend/api/src/live.py) checks the job deadline and operator switch at claim and before accepting results. Stop invalidates later work and cannot recall an HTTP request already sent.

### Scope and reviews

- This run edited the three Python modules above, [workspace tests](../backend/api/tests/test_workspace.py), [backend README](../backend/api/src/README.md), [team plan](../docs/TEAM_BUILD_PLAN.md), the Windows handoff and this log. The pre-existing changes in `db.py`, `ledger.py`, `worker.py`, `workspace.py`, `test_activity.py` and `test_core.py` were preserved. No desktop, native, dependency or shared contract edits.
- Two other untracked files appeared during verification, `STABILIZATION_REPORT.md` and `history/2027-01-01_track-b-stabilization-report.md`. Both were left untouched. They describe a 202-test snapshot. Their claim that unset retention disables expiry conflicts with the source and the boundary check above. The reported ordering problem did not recur in either tested order. Its original cause is unconfirmed.
- QA reviewed the restart coverage and corrected the handoff's minute boundaries, consent, recap timing, tray observations and local preview expiry. Security review identified the dispatch and cleanup races. The auditor passed the scoped review with the following limitations.
- Monetary caps depend on all three pricing settings and a conservative fixed cost. Unset pricing enforces counts and concurrency only. Real invoices and variable pricing were not tested. A transport ignoring cancellation beyond the five-second reclamation grace period can overlap a replacement request. Keep the load gate open. Developer A should review the missing `job.provider_busy` label in [outcomes.ts](../frontend/src/outcomes.ts).

## Next

- Developer B should reconcile the working files before requesting separate commit and push authorization. Verify the exact candidate with locked CI and review pricing and concurrency under load.
- Developer A owns [all seven physical Windows checks](../docs/WINDOWS_VERIFICATION_HANDOFF.md). All remain unverified. No hardware audio, models or desktop were exercised.
- Both owners should keep Milestone 3.5 open at **4/10**. The open groups are companion hardware, Windows capture policy, observed activity accuracy, retention configuration, offline voice and joint end-to-end recovery. No live recording or execution is authorized.
