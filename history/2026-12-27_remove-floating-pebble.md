# Remove floating Pebble from the Ubuntu desktop
Agent: @Codex  ·  Date: 2026-12-27 18:28 PKT

## Done
- Stopped the temporary pebble-local-check user service from the prior launch. Verified it was inactive and X11 found no Pebble companion window.
- Both frontend companion tests passed. No application code or user settings changed.

## Found
- Closing the workspace hides that window while the companion can remain on screen. The reported remove-button failure was not reproduced independently.

## Next
- @qa-tester should check the native remove button and tray toggle on XWayland with the workspace hidden during the next desktop test.
