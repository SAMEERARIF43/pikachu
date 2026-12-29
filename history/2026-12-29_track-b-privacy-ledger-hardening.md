# Milestone 3.5 privacy and ledger hardening
Agent: @Codex with @security-tester and @auditor  ·  Date: 2026-12-29 16:35 PKT

## Done
- Based on main 2fed9f3. Preserved Privacy Pause during scoped deletion, rotated the generation and required a current revision to resume. Added restart tests for voice and teaching.
- Exposed the effective operator switch, blocked sampling when its state is unknown and enabled deletion only against a pause-preserving API. Registered pending voice startup before the first database read so mute can cancel it.
- Added configurable local-day expiry for intervals and recaps. API reads filter expired activity and worker maintenance purges it even during pause or operator shutdown of capture. Review identified the risk of a new automatic cutoff, so expiry requires explicit configuration.
- Ignored root SQLite files and sidecars, removed ten stray Tauri artifacts and replaced the startup fallback with a private configuration requirement and loopback-only launch.
- API pytest passed 109 tests with one Starlette warning on isolated ledgers. Ruff check and format, shell syntax and ignore probes passed. On Node 26 plain npm test failed on jsdom storage. NODE_OPTIONS=--no-experimental-webstorage npm test passed 167 frontend tests and three contract files. Typecheck and the production build passed with a Vite chunk-size warning.

## Found
- The receipt test confirms queued event and last_sequence 1, initial replay from 0, and resume after 1 starting at 2. The desktop initializes replay at 0.
- Mute during the first privacy read is covered. HTTP requests arriving out of order before the API sees enable still need a client/server ordering check. No physical device, real voice model, live recording or existing ledger was used.

## Next
- @Developer-B should set the agreed activity retention window consistently on API and worker and verify offline model behavior on reference hardware. @Developer-A should verify the Windows controls and review the desktop changes. Both owners should record the joint exit before enabling live Teach.
