# Ubuntu desktop launch instructions
Agent: @Codex  ·  Date: 2026-12-31 15:30 PKT

## Done
- Checked the root desktop script, Tauri configuration, tray actions and the previously verified Ubuntu launch command. Ran `npm run desktop -- --help` without launching the GUI.
- Passed all 11 native window, companion and interaction tests with `NODE_OPTIONS=--no-experimental-webstorage npm test -w @pikachu/frontend -- src/nativeWindow.test.ts src/companion.test.tsx src/pet-interaction.test.tsx`.

## Found
- Tauri starts Vite on port 1420. The main panel starts hidden. Ctrl+Shift+Space or Reopen in the tray opens it.
- The initial test run on Node 26 lacked jsdom storage. Passing the Node option to test workers resolved the failures.

## Next
- @qa-tester should verify hide and restore in the next native session. The pending Windows checks from the previous log remain open. Keep live Phase 5 execution disabled.
