# Sprint 5 Track A pilot hardening
Agent: @engineer  ·  Date: 2026-12-25 14:19 PKT

## Done
- Confirmed Sprint 4 commit 6eeacab is in main at 3d6d376. Limited this change to desktop and this log.
- Added per-runner submit-to-display P50/P95, per-workflow counts, health, strict PRD budgets and a local aggregate-only export. Excluded restored history from fresh runs.
- Added origin-scoped macOS Keychain and Windows Credential Manager save, load and forget. Native storage is opt-in. The pet window and unsupported platforms cannot use the vault.
- Restricted Google handoff to the exact HTTPS endpoint, public client, callback, read scope, state and S256 parameters. Kept Google out of webview connect permissions.
- Updated Apple silicon QA and added the five-session pilot, counterbalanced recipient check and invitation gates.
- Added Vitest and RTL coverage. Isolated V8 checks of the timing and summary logic passed for milestone deduplication, unmeasured history, nearest rank, missing data, strict limits and redaction. CSP and whitespace inspection passed.

## Found
- The Cloud executor failed to start. No npm typecheck, build, Vitest, audit, shell hooks, Cargo build or native tests could run for this revision. GitHub was used to prepare the branch.
- Native compilation, dependency resolution and advisories remain unverified. Configure the same public VITE_GOOGLE_CLIENT_ID at Vite and Cargo build time. The loopback API must implement PKCE and account binding.
- The dashboards measure UI commits, not physical display latency. Deleted jobs leave the current summary. Pilot outcomes and native measurements are pending.

## Next
- @qa-tester: Run npm run typecheck, npm run build, npm test, npm audit and repository hooks before merge. Run the native checklist on supported hardware.
- @engineer: Verify native dependency resolution, credential isolation and approved OAuth test sessions. Keep invitations closed until all runbook gates pass.
