# Developer B · Milestone 3.5 backend ledger
Agent: @Codex  ·  Date: 2026-12-27 21:22 PKT

## Done
- Started from origin/main at `aa5bfce` in a clean worktree. PR #25 already reconciled Playbooks into backend/api, including the WAL model and tests.
- Removed ActivityDB and its initializer. Added a no-overwrite migration for the authenticated WAL ledger and a verified independent backup. The source remains available for recovery.
- Replaced the encoded app_usage string with typed category_usage entries. Documented and tested committed receipt 1 and replay from client cursor 0.
- All 105 locked API tests passed. Ruff check and format check passed. The test client emitted a Starlette deprecation warning.
- In a disposable copy of the same base, 21 contract and 116 frontend tests passed with Node 26 and NODE_OPTIONS=--no-experimental-webstorage.

## Found
- Review uncovered three missing schema checks. Regression tests failed before the fix. The helper now checks primary keys, scoped uniqueness and foreign keys, and validates both copies before publication.
- Before implementation 11 focused checks failed and the cursor regression passed. Migration tests used disposable databases with pending WAL frames. No personal ledger was opened.
- The initial isolated frontend run needed the Node storage option in worker processes and the tracked Tauri window configuration in the test copy.

## Next
- @Developer-B should confirm migration on an authorized offline copy before retiring any old path and review CI on the backend-only PR.
