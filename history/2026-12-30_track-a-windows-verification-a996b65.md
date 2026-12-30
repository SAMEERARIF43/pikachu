# Windows verification — Pebble at a996b65
Agent: @Codex  ·  Date: 2026-12-30 14:03 PKT

## Done
- Reviewed the Windows baseline for [PR #49](https://github.com/SAMEERARIF43/pikachu/pull/49), commit [`a996b65`](https://github.com/SAMEERARIF43/pikachu/commit/a996b658eae9192b6f815c29bba37e31e9723193). The date above records this evidence review.
- Developer A reported the automated results below. The linked CI jobs independently confirm the counts for the same commit.

| Automated check | Reported result | CI evidence |
|---|---|---|
| Windows MSVC native Rust | 31/31 passed, zero Rust warnings | [Windows MSVC job](https://github.com/SAMEERARIF43/pikachu/actions/runs/52715296118/job/163147282212) |
| Shared contracts | 47/47 passed | [Web and contracts job](https://github.com/SAMEERARIF43/pikachu/actions/runs/52715296118/job/163147281678) |
| Frontend | 243/243 passed across 23 test files | [Web and contracts job](https://github.com/SAMEERARIF43/pikachu/actions/runs/52715296118/job/163147281678) |

## Found

### Physical Windows run

**Pending at `a996b65`. All seven checks are UNTESTED / UNVERIFIED.** Automated tests cannot establish physical desktop behavior.

- Run date and time zone — Pending
- Windows edition, version and build — Pending
- Device and display setup — Pending
- Tester — Pending

After the run, replace a result with PASS or FAIL only for a check you performed. Record the observed behavior in the same row. Leave unchecked items UNTESTED / UNVERIFIED.

| # | Physical Windows check | Result | Observations |
|---|---|---|---|
| 1 | Companion placement and click-through | UNTESTED / UNVERIFIED | — |
| 2 | Opt-in Activity watcher and Privacy Pause | UNTESTED / UNVERIFIED | — |
| 3 | Approved editor semantic UIA inspection, no execution | UNTESTED / UNVERIFIED | — |
| 4 | Tray **Stop Active Work** with workspace visible | UNTESTED / UNVERIFIED | — |
| 5 | Missed tray stop with workspace hidden, then webview reload | UNTESTED / UNVERIFIED | — |
| 6 | Explicit acknowledgement and fresh watcher consent | UNTESTED / UNVERIFIED | — |
| 7 | Offline Northwind Approval Preview and Stop/Kill surfaces | UNTESTED / UNVERIFIED | — |

### Open items

- The #49 code review identified two follow-ups for Developer A. Keep Privacy Pause accessible during a pending resume and apply policy denial immediately if native suspension stalls. These are code-review findings, separate from the manual results.
- **Phase 5 live execution is DISABLED.** It requires M1 signed approval records, the M4 durable approval/Stop ledger and authenticated stream, joint written `workspace.json` sign-off for #37 and #49, and documented passes on checks 1–7. Acknowledging a local tray stop grants no execution approval.

## Next
- @Developer-A should record the device, Windows version, run date and observed outcome for each check at this commit. Keep failures and untested cases explicit.
- @Developer-B should resolve the Windows `test_start.py` failure and complete the M1 signing work and the M4 ledger and stream checks.
- Both owners should record [joint sign-off](../docs/TEAM_BUILD_PLAN.md#pending-developer-b-and-joint-sign-off) on the workspace permissions and Milestone 3.5 cursor and offline voice checks.
