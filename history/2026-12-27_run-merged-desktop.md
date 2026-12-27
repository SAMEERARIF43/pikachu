# Run the merged Pebble desktop sample
Agent: @Codex  ·  Date: 2026-12-27 23:11 PKT

## Done
- Confirmed main at 1404c81 and checked npm run desktop, startup visibility, tray controls and shortcuts. Five window and companion tests passed on Node 26.

## Found
- The workspace starts hidden. Tauri starts Vite on port 1420. This instruction check did not launch the GUI. PR #32 macOS job status was cancelled.

## Next
- @qa-tester should check XWayland hide and restore during the next native session.
