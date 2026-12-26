# Live Google Workspace desktop wiring
Agent: @engineer  ·  Date: 2026-12-25 PKT

## Done
- Started from main 13f2170 after confirming PR #14 and its Google provider and worker.
- Added opt-in live submission, scoped consent polling, metadata validation, live recovery and confirmed private draft saves.
- Preserved synthetic fixture validation, and gated stale or imported live job replay in synthetic mode. Dropped server error strings from persisted progress.
- Updated the OAuth runbook, backend key placeholder and redacted preflight checks.

## Found
- Typecheck, build, 17 contract tests, 100 desktop tests and npm audit passed. Bash syntax, redacted Fernet smoke checks and ShellCheck passed.
- The server does not expose a connection mode field in historical snapshots. The desktop uses the live Calendar ID format and the server's control set to classify imported standard jobs.
- Bounded live validation checks the immutable Calendar ID and metadata shapes. No independent Gmail source IDs are exposed in the snapshot.
- PowerShell AST and native Rust tests require another environment. The hosted workflow and a disposable Google Testing account remain necessary to exercise the native OAuth handoff and real provider access.

## Next
- @qa-tester: Run macOS and Windows Cargo checks and the runbook's live Google consent, draft and revocation checks.
