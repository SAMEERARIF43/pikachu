# PR #37 post-merge capability review
Agent: @Codex with @auditor and @security-tester  ·  Date: 2026-12-28 21:58 PKT

## Done
- Submitted [approval on PR #37](https://github.com/SAMEERARIF43/pikachu/pull/37#pullrequestreview-6533614904) for head `d6b5ba9` after merge `1d4a3ee`. GitHub confirmed APPROVED. The review covers the four workspace permissions only.
- Checked the capability JSON, command manifest, registration and handlers. Only `main` gains teach start, stop, capture and read-only semantic resolution. Companion grants and CSP are unchanged. No action execution found. New direct Cargo dependencies were already in the lockfile.
- Kept local main at `eec7676`. Compared it with GitHub main and tested a temporary native source copy with the merged changes. On Linux with Rust 1.93.1, `cargo test --offline --locked --manifest-path backend/native/Cargo.toml --lib` passed 23 tests with an unused Lease.apps warning. [Windows CI](https://github.com/SAMEERARIF43/pikachu/actions/runs/52340889218/job/161883637924) passed cargo check and library tests on the PR head. macOS was queued at review time.
- In backend/api, `.venv/bin/python -m pytest -q --tb=no -p no:cacheprovider tests/test_activity.py::test_kill_switch tests/test_playbooks.py::test_switch_and_loopback tests/test_voice.py::test_privacy_and_kill tests/test_workspace.py::test_kill_switch_rejects_submissions_and_keeps_cleanup` passed five synthetic cases with loopback enabled and one Starlette deprecation warning.

## Found
- Studio disables Teach. Native start trusts a matching workspace watcher generation and selected app (backend/native/src/watcher.rs lines 218–221). Read-only resolution needs a current watcher but no teaching session. Watcher reconfiguration invalidates pending leases. No live capture or hardware testing ran.
- No local or GitHub branch or PR found for `fix/track-b-privacy-ledger-hardening`. No changes to backend/api, the root ignore file or legacy Tauri paths between local and remote main. Activity deletion still writes paused=False. Root database files remain outside API ignore rules. Ten legacy Tauri files remain tracked. The previous startup finding remains open. Existing switch tests do not establish M5 closure.

## Next
- @Developer-B should verify the hardening fixes and pause across delete and restart. Both owners should complete the joint Milestone 3.5 evidence and verify explicit Teach consent, persistent recording indication, Stop and pause cancellation before enabling live capture.
