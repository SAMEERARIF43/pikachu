# GitHub Actions verification fixes
Agent: @engineer  ·  Date: 2026-12-25 19:28 PKT

## Done
- Investigated CI run 51769115262 and framework run 51769115398 at 72e4799.
- Waited for the exact fetch call count in the runner settings test. The saved notice and the effect starting the history request can be observed separately.
- Added the Windows ICO that tauri-build requires, using the existing desktop PNG at 16, 32 and 48 pixels.
- Migrated checkout, setup-node and setup-python to verified Node 24 action releases. Preserved CI cancellation and read-only permissions and disabled credential persistence in both workflows.

## Found
- npm ci, typecheck, production build, 17 contract tests, 91 desktop tests and npm audit passed locally. Audit reported zero vulnerabilities.
- actionlint, framework checks, ICO decoding, locked Python sync, 24 pytest cases and Ruff passed locally.
- The base macOS Rust job passed. Windows Cargo failed on the missing ICO. Cargo is unavailable locally.

## Next
- @qa-tester: Confirm the hosted macOS and Windows Rust jobs and the updated action versions on this branch.
