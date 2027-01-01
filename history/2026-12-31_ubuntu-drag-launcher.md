# Ubuntu companion dragging and launcher
Agent: @Codex with @qa-tester, @security-tester and @auditor  ·  Date: 2026-12-31 20:20 PKT

## Done
- Reproduced a missed second drag and click in WebKitGTK. Added a mouse fallback after the window manager consumes pointer release. Used local pointer coordinates and GTK input regions for the pet silhouette, badge and hide control.
- Used equivalent stable atomic updates in two modules to build on Rust 1.93.1. Added a per-user Ubuntu installer, an app menu entry and a desktop shortcut. Repeated launches restore the running companion without changing onboarding.
- Stopped the two previous development units and the temporary check build. Started the bundled local build in the transient user unit `pebble-companion.service`. Reopening both shortcuts reused PID 116959. Verified one viewable, always-on-top window at (1716, 789). No autostart, microphone, API or live execution enabled.
- Passed typecheck, frontend build, five contract test files and 276 frontend tests with `NODE_OPTIONS=--no-experimental-webstorage npm test`, 32 Rust library tests, both desktop entry validations and `git diff --check`.

## Found
- In a private Xvfb and Fluxbox session, the installed binary moved from (1080, 336) to (906, 249), (732, 162) and (558, 249). Clicking opened the panel. Hiding, reactivating and restarting preserved the final position. The live XWayland session did not route the synthetic pointer to Pebble, so no physical mouse drag was verified there.
- Temporary display tools were extracted under /tmp after Ubuntu package checks. No project dependency or native permission was added. The installer protects other shortcuts. The bundled app uses a separate web origin from Vite.

## Next
- @qa-tester should check physical dragging across scaled displays on GNOME. @Developer-B should retain both conflicting voice test cases and verify offline recognition separately.
