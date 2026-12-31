# Developer B status and Ubuntu desktop startup
Agent: @Codex  ·  Date: 2026-12-27 23:55 PKT

## Done
- Checked main 1404c81. The local Uvicorn API was already listening on port 8000. An unauthenticated jobs request returned 401 and browser preflight passed.
- Ran `GDK_BACKEND=x11 CARGO_BUILD_JOBS=2 CARGO_PROFILE_DEV_DEBUG=0 npm run desktop`. Vite returned 200 on 1420 and X11 reported a viewable 200 by 200 always-on-top companion.
- Started the temporary pebble-local-worker user service with the API virtual environment. Verified both worker and API opened the same ledger. Stop it with `systemctl --user stop pebble-local-worker`.
- Five backend recovery and replay tests and 13 frontend tests passed. No user credentials were inspected.

## Found
- The browser preview alone launches neither Tauri nor the worker. The desktop starts its own Vite server. The Linux watcher returns no foreground observations.
- Actual user session authentication and native hide and restore remain unverified. Only synthetic tests exercised authenticated jobs.

## Next
- @Developer-B should verify authenticated recovery and activity summaries with Developer A, then benchmark the local voice runtime and verify Playbook previews.
