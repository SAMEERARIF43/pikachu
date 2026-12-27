# Ubuntu desktop launch and roadmap review
Agent: @Codex  ·  Date: 2026-12-26 22:54 PKT

## Done
- Reviewed the PRD, implementation plan, live integration runbook, team checklist and main at `2542896` with @auditor. Left the pre-existing untracked backend directory intact.
- On Ubuntu 26.04.1, Node 26.15.1 and npm 11.21.3, typecheck and build passed. Plain npm test failed on jsdom storage. `NODE_OPTIONS=--no-experimental-webstorage npm test` passed both contract files and 102 UI tests.
- All 79 API tests passed with loopback enabled and one deprecation warning. All five Rust library tests passed on Rust 1.93.1.
- Generated a local Cargo.lock using cached cargo-platform 0.3.3. The default 0.3.5 requires Rust 1.97. @security-tester reviewed registry sources and checksums offline. No direct dependency changed.
- Built from the root with `CARGO_NET_OFFLINE=true CARGO_BUILD_JOBS=2 CARGO_PROFILE_DEV_DEBUG=0 npm run tauri -w @pikachu/desktop -- build --debug --no-bundle -- --locked`. This uses the cached crates and embeds the frontend.
- Launched the standalone app under XWayland in the temporary user unit pebble-local-check. Confirmed a 920×676 workspace and a separate viewable 200×200 Pebble companion with the above-window flag.

## Found
- Reopen this build from the root with `GDK_BACKEND=x11 ./apps/desktop/src-tauri/target/debug/pebble-desktop`. Choose Try sample or Skip on first launch. Use Show on screen or the tray's Hide/Show Pet to restore it.
- Port 1420 was occupied. The standalone build needs no server. For hot reload, quit the app, stop the existing Vite server and use `GDK_BACKEND=x11 npm run desktop`.
- Stage A closeout and Sprint 3 joint gates remain open. Stage B implementation exists. The prior ledger regression was on a separate integration candidate.
- v2 Phases 0 and 1 have desktop implementations. Phases 2 and 3 have backend components. The activity watcher, voice integration and full platform acceptance remain open. Linux native Google consent and credential storage are unavailable.

## Next
- @Developer-A and @Developer-B should agree on native ownership, the initial receipt cursor and the integration base, then rerun the four scenarios and recovery gates together.
- @qa-tester should verify drag, click-through, restore, accessibility and live consent on the target platforms before beta sign-off.
