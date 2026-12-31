# PR #49 post-merge capability re-review

Agent: @Codex with @auditor, @security-tester and @qa-tester · Date: 2026-12-30 PKT

## Done

- Reviewed [PR #49](https://github.com/SAMEERARIF43/pikachu/pull/49) at `05c519a` against `ce645c9`. It merged as `a996b65`. The local nested checkout was at `2fed9f3`, so the review used commit-pinned GitHub files. Compared both capability files and the native app configuration. The only added grants were `allow-stop-status` and `allow-acknowledge-stop`, both on `main`.
- Traced both commands to their Rust label check and the tray mutex. Acknowledging the current generation once leaves tracking and teaching halted. Technical verdict GO for the two grants. [Posted the request for joint written sign-off](https://github.com/SAMEERARIF43/pikachu/pull/49#issuecomment-8230537884). The [existing #37 approval](https://github.com/SAMEERARIF43/pikachu/pull/37#pullrequestreview-6533614904) covers four teaching and read-only resolution grants.
- [Head CI](https://github.com/SAMEERARIF43/pikachu/actions/runs/52714895254) passed 31 Rust tests on each of Windows and macOS, 47 contracts, 243 frontend tests and 112 Python tests on Ubuntu. On the [merge run](https://github.com/SAMEERARIF43/pikachu/actions/runs/52715296118), Windows, web and Python passed and macOS was cancelled. Locally ran `python -m pytest -q -p no:cacheprovider` against the pinned startup test and launcher in a temporary Linux directory. One test passed.

## Found

- Listener registration and status reads have no deadline. A stalled registration leaves the UI connecting with previews blocked and no retry action. The acknowledgement call has its own timeout. [Tray listener registration](https://github.com/SAMEERARIF43/pikachu/blob/05c519a/frontend/src/trayStop.ts#L181-L205)
- [PR #51](https://github.com/SAMEERARIF43/pikachu/pull/51) fixed the two reported Privacy Pause regressions. The [hardware log](https://github.com/SAMEERARIF43/pikachu/blob/main/history/2026-12-30_track-a-windows-verification-a996b65.md#physical-windows-run) lists all seven checks as unverified.
- [The team plan](https://github.com/SAMEERARIF43/pikachu/blob/main/docs/TEAM_BUILD_PLAN.md#pending-developer-b-and-joint-sign-off) still lists M1, M4 and the Windows launcher test as pending. The test directly starts a Bash script in its missing-session case. The local test covered Linux only.

## Next

- Both owners should record the six-grant scope on #49. Developer A should run the seven Windows checks on a pinned build containing #51 and record the device, Windows build and observations. Add a retry for stalled tray registration while keeping previews blocked.
- Developer B should verify the startup test on Windows, finish signed approval issuance and verification, and persist single-use decisions and Stop fences with authenticated replay across restarts. Keep live Phase 5 execution disabled pending the recorded gates.
