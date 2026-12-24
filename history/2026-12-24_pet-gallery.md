# Sprint 2.5 desktop glass and pet gallery
Agent: @engineer  ·  Date: 2026-12-24 19:28 PKT

## Done
- Branched feat/track-a-ui-pet-gallery from main at 80912e0 after the shell and checklist merges.
- Restyled Welcome, Settings, launcher, Activity and task detail. Shared the selected renderer with the floating window.
- Added five original SVG pets, eight poses, five Pebble colors, glasses and a flower.
- Added a typed local pack and Settings imports with name, accent, reset and deletion.
- Added keyboard, persistence, pose, file validation and delayed-import regression tests.
- Passed typecheck, production build, 48 tests (17 contract and 31 desktop), repo hooks, ShellCheck and npm audit.
- Production Chromium passed all four offline scenarios, keyboard T10, import and deletion, reduced motion, narrow layout and the floating renderer. One submit reached DOM feedback in 33.2 ms.

## Found
- Put still PNG/WebP files in apps/desktop/public/pets before Vite starts or builds. Optional manifest entries set file, name and accent.
- In-app imports accept PNG, WebP and passive SVG up to 2 MiB. Artwork is stored locally as a static PNG up to 384 px per side.
- @security-tester recommended dimension checks before decode and isolated SVG parsing. Both are implemented.
- @auditor flagged a late import restoring deleted artwork. Dismissing the form now invalidates its pending result.
- Vitest runs with one worker to avoid concurrent jsdom timeouts. The existing 20-second limit is unchanged.

## Next
- @qa-tester: verify the gallery, Tauri window sync, VoiceOver, focus and idle CPU on Apple silicon.
- @security-tester: review desktop CSP and replace runtime schema compilation before live data.
