# Pebble physical Windows verification

**0 of 7 verified. Developer A owns all seven physical runs.** Developer B supports the disposable API, worker and ledger for checks 2, 3 and 6. Both owners review evidence for the joint exit. Milestone 3.5 stays open at 4/10. Phase 4 live recording and Phase 5 live execution stay disabled throughout.

## Run conditions

- Use the **Dell Inspiron 15 3535** with physical keyboard, mouse or touchpad, Windows desktop, WebView2 and the native Tauri tray. The equipment listed under each check is additional. Start with check 1.
- Pin the exact build, including [#51](https://github.com/SAMEERARIF43/pikachu/commit/1d043e8). Local base `4c9f69f` includes #51. A build of the new working tree needs its own revision or reproducible patch identifier. Record Windows edition/version/build, device, monitor layout, DPI, installed app versions, tester, local time and zone.
- Use a clean test profile, synthetic documents, a disposable authenticated loopback ledger and matched API/worker retention. Keep provider access and microphone capture off. Leave `PEBBLE_ENABLE_LIVE_TEACH` unset. Use a network monitor showing destinations and counts only. Never collect window contents, credentials, activity payloads or private screenshots as evidence.
- The [original checklist](../history/2026-12-30_track-a-windows-verification-a996b65.md) has no physical results. [Windows Rust CI at `4acb870`](https://github.com/SAMEERARIF43/pikachu/actions/runs/53182599899/job/164689539670), Linux Rust tests and frontend doubles supply automated evidence only.

## 1. Companion placement and click-through — UNVERIFIED

**Developer A** needs a second physical display with different scaling and a harmless clickable window beneath the companion.

- **Existing evidence** includes [placement tests](../backend/native/src/placement.rs), [mask tests](../backend/native/src/companion.rs) and the [Ubuntu virtual display run](../history/2026-12-31_ubuntu-drag-launcher.md). Physical Windows focus, hit testing, shortcut conflicts and monitor removal remain unobserved.
- **Procedure** — Start with no saved position. Type in the underlying editor. Click transparent corners, the visible companion and its hide control separately. Drag across both work areas, restart, then disconnect the second display and reopen. During a local sample job, use Hide/Remove, tray **Hide/Show Pet**, `Ctrl+Shift+P` and **Plain Icon Mode**. Exercise keyboard access and a registered shortcut conflict.
- **Expected** — First placement is at the right, vertically centered. The saved position remains reachable after topology changes. Transparent pixels pass clicks through, visible controls respond, and ordinary typing keeps focus. Hiding leaves the job intact. Restore works, with a visible tray fallback on conflict.

## 2. Opt-in Activity watcher and Privacy Pause — UNVERIFIED

**Developer A** needs packaged Microsoft Store Notepad and Paint, a clock spanning local midnight, and Developer B's isolated ledger.

- **Existing evidence** includes [watcher exclusions](../backend/native/src/watcher.rs), [panel races](../frontend/src/ActivityPanel.test.tsx) and [SQLite activity tests](../backend/api/tests/test_activity.py). Native minutes, AFK, privacy transitions, traffic and recap accuracy still need comparison with timed observations.
- **Procedure**
  1. Observe a full minute before consent. Select **Allowed apps → Notepad only** and **Enable tracking**. Keep Notepad active from before a minute boundary through the next two complete minutes. For each timed observation discard the initial partial minute and record any polling gap longer than three seconds.
  2. Switch mid-minute to excluded Paint, then repeat with controlled private, banking, password-manager, protected, unknown and missing-signal test surfaces without sensitive content. Leave Notepad idle for five minutes and then a full clock minute between boundaries.
  3. Select **Include approved project labels** and **Editor project → Pebble**. Record one complete active Notepad minute. Turn labels off and record another. Check **Recorded minutes** for any backfill or labels outside consent.
  4. Press **Privacy Pause** mid-minute. Repeat during pending resume and during an API outage. Reconnect and confirm suspension before consenting again. While paused across midnight, verify that no new recap is generated.
  5. Explicitly resume tracking. After 00:01 local time, allow the worker another full maintenance cycle (up to a minute on an idle worker). Choose **Refresh activity** twice. Compare the closed-day recap and **Last 12 hours** and **Last 24 hours** with the timed log. A fallback labelled only **12h** or **24h** cannot confirm the summary API.
- **Expected** — Only complete, consented, eligible minutes count. Mixed or unsafe minutes are discarded before labelling. AFK carries no label. Labels apply only to future authorized minutes. Local suspension is immediate, failed confirmation stays visible and reconnect cannot silently restart capture. Both totals and the single recap agree with the clock. No outbound activity traffic or sensitive fields appear.

## 3. Approved editor semantic UIA inspection, no execution — UNVERIFIED

**Developer A** needs packaged Notepad or Paint and a preloaded, reviewed dry-run fixture in the test ledger. Developer B can supply the fixture. Leave teaching and recording off.

- **Existing evidence** includes [semantic matching and privacy fixtures](../backend/native/src/uia.rs) and [read-only preview controls](../frontend/src/PlaybooksPanel.tsx). A genuine Windows UI Automation match before and after relocation and restart remains missing.
- **Procedure** — Grant watcher consent for the selected editor. Open a dry-run preview targeting Notepad's `Button / SettingsButton / Settings` or Paint's `Button / ZoomInButton / Zoom in`. Choose **Check native targets** and switch to that editor within three seconds. Repeat after moving and restarting the editor. Repeat with a missing target, a protected dialog and a disallowed window. Use a controlled duplicate if available. If the fixture is absent, record the block and leave the check open.
- **Expected** — A unique eligible control resolves by semantic identity at both positions and after restart. Unsafe, ambiguous or missing targets pause for review. No click, typing, focus command, recording, screenshot, document content or raw coordinates are produced. Record the native outcome separately from the backend preview.

## 4. Tray Stop Active Work with workspace visible — UNVERIFIED

**Developer A** needs the Windows tray, a visible main workspace, an active consented watcher and a local Northwind preview awaiting a decision.

- **Existing evidence** includes [tray latching](../backend/native/src/emergency.rs) and [preview Stop tests](../frontend/src/AgentPanel.test.tsx). Real delivery, suspension latency and the visible notice remain unobserved.
- **Procedure** — Choose **Offline demo** in Agent preview when the mode selector is present. Start a local preview and leave it awaiting approval. From the tray choose **Stop Active Work** mid-minute with the workspace visible. Leave the notice unacknowledged. Record the number on **Acknowledge stop N**, observed wall time, preview state, availability of decision buttons and whether another watched minute appears.
- **Expected** — Native capture halts immediately, no stale minute is added, the preview stops and decisions stay blocked. **Stopped from system tray** identifies the pending stop. Voice and independent backend jobs have separate controls. This check cannot certify their cancellation.

## 5. Missed tray stop with hidden workspace and webview reload — UNVERIFIED

**Developer A** needs a build supporting main-webview reload without restarting the native process.

- **Existing evidence** includes [missed-notification and stale-status tests](../frontend/src/AgentPanel.test.tsx) and [the status read on mount](../frontend/src/trayStop.ts). Recovery across a physical webview reload is missing.
- **Procedure** — Hide the workspace, invoke **Stop Active Work** from the tray and do not acknowledge. Reload only the main webview, then **Reopen**. Record the new number on **Acknowledge stop N** and the observed wall time. Attempt a new preview and watcher start before acknowledgement. If the hidden listener handled the event, repeat while the webview is reloading so the notification is missed. The UI does not expose the native timestamp. Leave unobservable timing unverified.
- **Expected** — **Missed tray stop** recovers the outstanding record before controls unlock. Reload and reconnect cannot acknowledge it or restore activity, approvals or pending work. A full application restart loses the process-local latch and does not test this case.

## 6. Explicit acknowledgement and fresh watcher consent — UNVERIFIED

**Developer A** needs the outstanding latch from check 5, a packaged editor and the disposable API. Developer B verifies the activity counts.

- **Existing evidence** includes [exact generation checks](../backend/native/src/watcher.rs) and [late consent tests](../frontend/src/ActivityPanel.test.tsx). Physical acknowledgement and a new consented minute remain missing.
- **Procedure** — Issue another tray stop and verify the number advances. If an earlier acknowledgement is still pending, confirm it cannot release the new stop. Record that race separately as unverified if unavailable. Choose **Acknowledge stop N** for the latest number once. Wait one complete minute without consenting. Re-select **Allowed apps**, explicitly choose **Start local watcher**, **Enable tracking** or **Resume tracking** as applicable, then keep the chosen editor active across a full minute between boundaries. Refresh and verify the count.
- **Expected** — Only the latest acknowledgement clears the notice. No capture or old approval returns automatically. Only the new consent can produce the eligible minute. An independent Privacy Pause remains in force until explicitly ended.

## 7. Offline Northwind Approval Preview and Stop/Kill — UNVERIFIED

**Developer A** needs the network-disconnected Windows desktop, local Northwind sample, workspace, compact launcher and tray.

- **Existing evidence** includes [agent tests](../frontend/src/AgentPanel.test.tsx), [offline browser acceptance](../history/2027-01-01_track-a-phase5-t08-t12-acceptance.md) and [separate loopback simulation evidence](../history/2027-01-01_track-a-phase5-loopback-03ab684.md). Physical Stop controls and trusted keyboard and pointer interaction remain missing.
- **Procedure** — Clear the pending tray notice from check 6. Disconnect external networking. Choose **Offline demo** if shown, then **Start local preview**. Inspect risk, target, inputs, effect, revision and expiry. On separate previews exercise **Reject**, the five-minute **Approval expired** state and the inert sample **Approve**. After expiry use **Stop / Kill** before **New local preview**. Start fresh previews for **Stop / Kill** in the workspace, **Stop / Kill** in the compact launcher (`Ctrl+Shift+Space`) and tray **Stop Active Work**. Repeat with keyboard navigation and the companion hidden. Acknowledge each tray stop separately before starting another preview.
- **Expected** — Only the current sample offers a one-time decision. Nothing is sent or executed. Every Stop removes decision authority, reports the stopped state and prevents stale approval after navigation. Tray acknowledgement is separate. No outbound requests, provider charges or OS actions occur.

## Evidence return

For each numbered check, record the build and environment above, exact steps actually run, expected and observed behavior, result, anomalies and a reference to a sanitized test log. Mark PASS only after observing all conditions on hardware. Record FAIL with reproduction steps for a mismatch. Keep skipped or blocked portions UNVERIFIED.

The separate offline voice milestone still needs a physical microphone, optional speaker or headset, local OpenWakeWord, Silero VAD, STT and optional Piper assets with networking disabled. Verify default-off capture, wake accuracy, latency, queue admission, immediate mute and Privacy Pause during startup and recognition, and absence of stored raw audio. Neither voice doubles nor the seven checks establish this.
