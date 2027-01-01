# Windows 11 hardware verification · Checks 1–7
Agent: @Devin  ·  Date: 2027-01-02 PKT

## Done

Physical run on the reference Windows device: **Dell Inspiron 15 3535, Windows 11 Home build 26300, 1536x864 work area, interactive session**. Baseline `896b59b`; Check 3 additionally verified on the fix branch `fix/win11-uia-xaml-island` ([PR #65](https://github.com/SAMEERARIF43/pikachu/pull/65)). Phase 4 live recording OFF, Phase 5 live execution DISABLED throughout. No raw window titles, URLs, screenshots or keystrokes were logged.

| Check | Result | Evidence |
|---|---|---|
| 1 · Placement and click-through | PASS | Transparent-margin hit-test resolved to the underlying window; real click changed foreground to it. Pet body resolved to Pebble. `Ctrl+Shift+Space` launcher, `Ctrl+Shift+P` pet, `Ctrl+R` reload all worked. Companion drag (initial rect to moved rect) survived tray Quit + relaunch via `pet-position-v1`. WebView2 DevTools console showed 0 errors; `scrollWidth <= clientWidth` true. |
| 2 · Activity | PASS | Watcher starts OFF; opt-in with approved apps shows "Watcher on · uncertain contexts skipped". Privacy Pause persisted (`paused=1`); SQLite + WAL + SHM scan found only consent columns, zero raw titles/URLs/queries/images. Mic muted by absence. |
| 3 · Read-only UIA | PASS (after fix) | On `896b59b` capture always failed closed (root cause below). On PR #65 branch: Notepad `AddButton` captured as semantic label "New tab" — "Control captured for review. Nothing submitted.", zero UIA actions. Notepad Open dialog during the window failed closed; unapproved foreground app failed closed. Watcher stayed healthy; no consent loss; renderer responsive. |
| 4–6 · Tray Stop | PASS | Real tray `#32768` menu → Stop Active Work fenced tracking and approvals with "Acknowledge stop 1". After `Ctrl+R` reload the missed stop reconciled; a second Stop produced "Acknowledge stop 2". Acknowledge cleared the fence; watcher stayed OFF until a fresh manual Start. |
| 7 · Offline Northwind | PASS | Offline demo: fictional-data banner, approval card with revision + ~5 min expiry, Reject/Approve. "Approval expired" state removed Approve/Reject live. Ambiguous meeting → Needs Input with Stop; revoked-credential case → Partial with no approval path; changed-intent → Completed. Stop/Kill reachable in workspace, compact launcher and command palette. Tab order clean; excluded actions are never decidable (`canDecide` has no risk-class bypass). |

## Found

- **Check 3 root cause (fixed in PR #65):** Windows 11 Notepad's XAML tree contains `ControlType.Window` descendants with no HWND — an offscreen content island plus per-tab "Pop-up" flyout anchors. The descendant veto rejected every `Window` element, so capture could never succeed. Additionally, `IsPassword` is unsupported (not false) on ordinary WinUI panes under `GetCurrentPropertyValueEx(ignoreDefaultValue=true)`; UIA substitutes `false`, and only explicit `true` now vetoes.
- **Fix shape:** hwnd-less Window descendants pass only when non-dialog, non-password, and either surfaceless (`island_host`) or containing no interactive descendants (`inert_popup`, ≤256 nodes, read failure denies). HWND-backed windows, dialogs, and all other vetoes unchanged. `cargo test`: 34/34.
- **Known limitation:** with a modal dialog open, a UIA call inside the scan can block on the dialog's provider; the command still fails closed (session closes, no capture). Worth a follow-up timeout if it recurs.

## Next

- @Developer A: review and merge [PR #65](https://github.com/SAMEERARIF43/pikachu/pull/65), then re-run Check 3 on the merge commit during the Milestone 3.5 joint gate.
- Track B voice/replay item in `TEAM_CHECKLIST.md` remains open and untouched.
