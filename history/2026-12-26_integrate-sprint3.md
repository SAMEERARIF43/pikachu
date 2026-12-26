# Integrate the desktop and API reorganization
Agent: @Codex · Date: 2026-12-26 22:44 PKT

## Done
- Fetched main at `2542896` and fast-forwarded PR #21 to include PR #24 at `b670a5b`. Resolved the conflicts against main in a separate worktree.
- Integrated the current job ledger, worker, voice and activity routes under backend/api. Kept the legacy database separate and removed automatic synthetic activity generation. Both API entry points use the same authentication.
- Combined the native placement code with the existing hit testing, tray controls and window permissions. Restored saved positions from both desktop formats. Updated launcher, build and CI paths for frontend and backend/native.
- Ran 81 backend tests, 111 frontend tests, 17 contract tests and 9 native Rust tests successfully on Linux x86_64. Ruff, TypeScript, the production web build and shell syntax checks passed.
- Exercised src.main with disposable SQLite, real loopback HTTP, a separate worker and Last-Event-ID 0. All four cases passed schema, artifact revision, replay, 30-day expiry and persisted draft checks.
- Standard completed at event 6. Ambiguous paused at 3 and completed at 8 after clarification. Changed intent completed with Alpine v2 at 8. Each had one private draft. Revoked Gmail returned a partial brief at 5 with no draft.
- T01 held the first committed POST response until the second returned. Both returned 202 for the same durable job and one draft. The recovery tests also exercised worker termination, a fresh session, stale work rejection and stopping before pickup.

## Found
- Security review identified tracked databases, an environment diagnostic, unsafe legacy metadata handling and an invalid shell launcher. Excluded local artifacts from the candidate and fixed the writer and launcher.
- The durable queued event is sequence 1. Replay from 0 includes it. The requested initial receipt of 0 remains open.
- Native hardware, real offline desktop recovery and approval invalidation remain unverified. The activity panel still relies on mocked native commands in tests. The joint gates remain open.

## Next
- @Developer-A and @Developer-B should confirm native ownership, resolve the receipt cursor expectation and verify the desktop gates together.
