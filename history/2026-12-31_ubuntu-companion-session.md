# Ubuntu companion session and voice readiness
Agent: @Codex  ·  Date: 2026-12-31 19:59 PKT

## Done
- At `8cca8a3`, started the local Vite server and the existing Pebble debug binary in temporary user services on Ubuntu 26.04.1 with XWayland. Selected the tray's Hide/Show Pet. Verified a viewable, always-on-top 200 × 200 companion with rendered pixels. No microphone, backend, live execution or login autostart was enabled.
- From the npm root, `NODE_OPTIONS=--no-experimental-webstorage npm test -w @pikachu/frontend -- src/nativeWindow.test.ts src/companion.test.tsx src/pet-interaction.test.tsx` passed 11 tests in 3 files.

## Found
- `cargo build --offline --locked` in backend/native exited 101. Rust 1.93.1 rejected try_update in emergency.rs and uia.rs. The running binary predates emergency.rs. Do not rely on it for current native security or tray Stop verification.
- In backend/api, `.venv/bin/python -m pytest -q -p no:cacheprovider tests/test_voice.py --show-capture=no --tb=short` exited 2 during collection. Tracked merge markers remain in tests/test_voice.py and docs/TEAM_BUILD_PLAN.md. The default API lacks a voice factory. Local audio packages and the documented voice assets are absent. No hardware dictation test ran.

## Next
- Developer A should verify a current native build on a compatible toolchain. Developer B should reconcile the voice test with both test cases retained, verify the team plan with its owners and provision an approved recognizer before microphone testing. Stop both temporary services with `systemctl --user stop pebble-companion-session.service pebble-desktop-session.service` when finished.
