# Desktop credential and native security fixes
Agent: @engineer  ·  Date: 2026-12-25 14:47 PKT

## Done
- Based on main 154ef36. Missing credentials now return null. Genuine vault failures stay errors.
- Added Rust and Vitest coverage for credential behavior and token limits. The vault rejects blank values, ASCII controls and more than 1,200 UTF-16 code units.
- Added the macOS open option terminator, lazy monitor fallback and compile-time OAuth instructions.

## Found
- Static checks confirmed the entry point, Calendar scope, error branches and whitespace. Isolated JS checks passed for Settings load success, absence and failure.
- Cloud shell unavailable. npm checks, repository hooks, Cargo resolution, native tests and compilation could not run.

## Next
- @qa-tester: Run the npm suite, audit, hooks, cargo check and cargo test --lib before merging. Test missing and locked vaults on macOS and Windows.
