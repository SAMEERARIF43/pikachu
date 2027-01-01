# Desktop pet implementation plan

**Document precedence** (highest first) — [PRD](PRD.md) for product requirements and non-negotiable safety → [v2 roadmap](IMPLEMENTATION_PLAN.md) for phases and dependencies → [companion design](REVISED_IMPLEMENTATION_PLAN.md) for UX and integration architecture → [team plan](TEAM_BUILD_PLAN.md) for ownership, milestone order and live status. Earlier documents govern conflicts.

Reviewed 2026-12-24 against the [product requirements](PRD.md), especially sections 02, 03 and 17–25. The PRD defines scope. The day ranges below are planning estimates. Advance when the exit checks pass.

**First milestone** — On a clean installation, a user can run the Northwind meeting sample offline, inspect the sources, see a private draft and close the app without signing in or sending anything.

## V1 implementation baseline

V1 implemented the Northwind sample and the durable pilot core. This is the code baseline for v2. The [PRD](PRD.md) remains the product requirements reference, and the [team checklist](../TEAM_CHECKLIST.md) records the v1 ownership and pilot gates.

| Layer | Completed v1 implementation |
| --- | --- |
| Contracts | [TypeBox and Ajv](../packages/contracts/package.json), generated Draft 7 schema, four [Northwind fixtures](../fixtures/northwind), version and sequence checks, and independently verified source references. |
| Track A | [React and Vite](../frontend/package.json) in a [Tauri 2 shell](../backend/native/Cargo.toml), offline sample, pet and tray controls, replayable HTTP/SSE client, Keychain and Windows Credential Manager via keyring, live consent and recovery UI, memory and history controls, private drafts, and redacted diagnostics. |
| Track B | [FastAPI and SQLite WAL](../backend/api/src/README.md), durable worker and replay, scoped accounts, read-only Google Calendar and Gmail via PKCE, verified briefs, private draft editing, and memory and job deletion. |
| Pilot hardening | [PRs #9–#13](https://github.com/SAMEERARIF43/pikachu/compare/3d6d376...af1fb47) cover desktop pilot hardening, native security, CI and the OAuth setup kit. [PR #14](https://github.com/SAMEERARIF43/pikachu/pull/14) added Google Workspace backend support, [PR #15](https://github.com/SAMEERARIF43/pikachu/pull/15) wired it into the desktop, and [PR #16](https://github.com/SAMEERARIF43/pikachu/pull/16) added backend budgets, verification and operator controls. |
| Verification | Keep T08 untrusted-source handling, T09 deletion, T10 accessibility, T11 execution bounds and T12 claim verification as regression gates. Automated or offline evidence and open native, live and release gates are tracked separately. |

## V1 delivery sequence (historical)

The day ranges and exit checks below record the original delivery sequence. The offline shell, durable synthetic core, and Google integration implementation are in the merged baseline. Live-account validation, native checks and pilot readiness require their own evidence.

## 1. Preserve the baseline · Days 1–3 · Complete

- [x] Define shared records, job events, timing and source checks.
- [x] Cover standard, ambiguous, revoked-access and changed-intent scenarios.
- [x] Run the contract suite. From the project root use Node 24 and npm 11 as documented, then run `npm ci` and `npm test`.

After a contract change, run `npm run schema` and review the generated schema diff. Passing these tests establishes data behavior only.

## 2. Build the offline desktop sample · Days 4–7 · Implemented

Confirm the first target OS and sample interaction with product before UI work. The PRD proposes macOS for beta. A single **Run sample** action is the suggested starting point.

1. **Desktop engineer** — Add the Vite HTML and React entry points, desktop TypeScript config, Tauri executable, build configuration and minimal window permissions under `frontend`. Document launch and build commands.
2. **Desktop engineer** — Add a sample event source and a shared state reducer. Label local receipts as sample activity. Reject duplicates and stale revisions. Request replay on gaps. Keep expected assertions separate from the code under test.
3. **Design and desktop** — Connect the pet, launcher and status panel to job state. Include Stop, hide, keyboard controls, reduced motion and plain icon mode. Open bundled evidence locally.
4. **QA** — Exercise the following cases through the UI and test the reducer independently.

| Scenario | Required outcome |
| --- | --- |
| Standard | Select the 10 a.m. Pacific Northwind review, skip the internal stand-up, show Monday replacing Friday with both sources and keep the draft private. |
| Ambiguous | Ask for a meeting choice before reading messages. |
| Gmail revoked | Preserve the calendar result, mark email unavailable and offer calendar-only completion or simulated reconnect. |
| Changed intent | Switch to Friday’s call, clear prior approvals and discard late Northwind output. |
| Stop and reopen | Stop prevents further output. Reopening restores the correct sample state without duplicating results. |

**Exit check** — Run the packaged sample with networking disabled and no credentials. Verify every row, keyboard navigation and hide/restore. Record the OS, build and observed results.

## 3. Prove durable execution · Days 8–14 · Implemented

- **Backend** — Add authenticated synthetic job submission, status, revision, cancellation and replay endpoints in `backend/api`. Persist unique request keys, revisions, ordered events and source references. Enforce account ownership on every read.
- **Worker** — Add bounded retries, deadlines and cancellation checks. Verify generated claims against independently retrieved evidence before publishing results.
- **Desktop** — Feed streamed events into the same reducer. Save the last accepted sequence and recover missing events on reconnect.

**Exit check** — Submit twice with the same key, interrupt a worker and restart the client. Recover one job with one result. Repeat with cancellation and a changed request. Reject stale output and cross-account access.

## 4. Connect a test account · Days 15–21 · Integration implemented

Begin consent, signing, provider data review and threat modeling in parallel with prototype work. Stay on synthetic data until the live-data checks in PRD section 21 pass.

- **Integrations** — Separate sign-in from Google consent. Request read-only Calendar and Gmail access. Match attendees and account before retrieving the minimum relevant messages.
- **Applied AI** — Generate structured claims and private in-app drafts. Reject unsupported citations, flag conflicting dates and show missing evidence. Keep sending disabled.
- **Security and QA** — Test revocation during retrieval, account switching, deletion, retention and redacted logging.

**Exit check** — Repeat the sample cases with approved test accounts. Confirm every citation opens the correct authorized record and no message or provider draft was created.

## 5. Decide whether to pilot · Days 22–30 · Release gate

Run the PRD section 24 scenarios. Measure time to feedback, durable receipt, first evidence and completion separately. Record cost per successful brief, citation errors, recovery failures and user feedback. Test signed installation and rollback on the agreed hardware.

- [x] **Track A · Sprint 5 UI** — [#56](https://github.com/SAMEERARIF43/pikachu/pull/56) (`9631e75`) covers T10 keyboard-only Northwind, hidden pet, plain icon and reduced motion, T11 separation of verified work from limits and T12 disclosure of unsupported claims. VoiceOver, hardware measurements and the joint release tests remain open.

**Release owner** — Record pass or fail against the PRD targets, unresolved limitations, spending limits, incident owner and rollback results before inviting users. Voice and desktop automation are planned below for v2. Pilot readiness still depends on recorded release-gate results.

## Pebble v2: Local Always-On Desktop Companion

This is the canonical feature roadmap. Deliver Phases 0–5 in order and record acceptance evidence in each PR. “Phase 3.5” is shorthand for [Integration Milestone 3.5](TEAM_BUILD_PLAN.md#integration-milestone-35), the readiness check between voice and live demonstration capture. Sprint numbers describe work schedules. They do not renumber v2 features.

Keep the v1 offline sample and private-draft workflow usable throughout. Windows is the first target for platform-specific v2 behavior. Hosted services and public distribution have a separate track below.

### Phase 0 — Flagship Desktop UI Overhaul

- **Scope and dependency** — `frontend/` only. Build on the v1 React surfaces and existing SSE client and payloads.
- **Deliverables** — Build a split-pane workspace with a live animated SSE stepper and side-by-side **Verified Evidence** and **Private Draft**. Add light and dark themes and a `Ctrl/Cmd+K` command palette. Keep the private-draft badge visible. Derive step changes from confirmed SSE events and support reduced motion.
- **Acceptance** — From the root, `npm run typecheck`, `npm run build` and `npm test` pass with the existing Vitest and contract suite. The diff contains only desktop changes and preserves the backend wire format. Use the `playwright-cli` skill to capture both themes and verify keyboard palette navigation, reconnect/replay, reduced motion and the evidence/draft layout at supported viewport widths.

### Phase 1 — Always-On-Screen Floating Pebble + Hide/Remove Toggle

- **Scope and dependency** — `frontend/` and `backend/native/` and its `capabilities/`. Depends on the Phase 0 workspace. Windows native development requires stable Rust with `cargo` and Visual Studio C++ Build Tools.
- **Deliverables** — Extend the existing Tauri v2 workspace and pet windows into the main workspace and a transparent, frameless, always-on-top Pebble. Use native cursor-region hit testing to toggle the window-wide `set_ignore_cursor_events` setting. Pass clicks through transparent regions and restore input over the pet. Persist drag position and restore within current monitor bounds. Add an instant **Hide/Remove** toggle, restore through the system tray, and provide `Ctrl+Shift+P`. Scope native permissions by window label and preserve strict CSP.
- **Acceptance** — Run `cargo check --manifest-path backend/native/Cargo.toml` on Windows. On hardware, move the cursor from transparent padding onto the pet and verify input is restored. Check clicks reach the app behind the padding, then test drag, relaunch and monitor changes. Hide/Remove clears the floating window immediately while the workspace and jobs remain usable. Tray and shortcut restore access, and a capabilities/CSP diff review confirms only required permissions were added.

### Phase 2 — Local Daily Activity Tracker & End-of-Day Coach

- **Scope and dependency** — `backend/native/`, `backend/api/` and `frontend/`. Use the Phase 1 companion controls and the v1 worker and SQLite WAL ledger. Keep capture and coaching local. The authenticated SQLite WAL ledger is the single source of activity and consent records.
- **Capture** — Add an opt-in active-window and AFK watcher. Before recording any interval or deriving a label, check **Privacy Pause** and apply the mandatory privacy blocklist. Auto-pause for password managers, banking, incognito sessions, DRM-protected content and any context the watcher cannot classify. Never capture raw window titles, full URLs, paths, query strings, fragments, screenshots, keystrokes or document content.
- **Sanitized context labels** — Keep labels off by default, with a separate opt-in from activity tracking. Only after the privacy checks pass may the watcher attach a base domain such as `github.com` or `youtube.com`, or an exact allowlisted workspace or project name, to a coarse activity interval. Use structured domain or workspace metadata. If a permitted context lacks a safe label, store the interval without one.
- **Controls and coaching** — Provide one-click Privacy Pause and hard delete. Schedule a local end-of-day recap with workflow suggestions grounded in retained activity.

**Acceptance checks**

- [ ] Test AFK intervals, manual pause and every blocked or unknown context with labels enabled. Confirm the watcher skips label derivation and writes no activity during a pause.
- [ ] Toggle labels off → on → off while tracking stays enabled. Verify only intervals recorded during opt-in receive labels. Check that restarting preserves the final setting and enabling labels never backfills previous intervals.
- [ ] Use synthetic subdomains, paths, query strings, titles and unlisted project names with distinctive markers. Inspect SQLite, logs and recaps for leaks. Only the base domain or an allowlisted name may appear as a label. Confirm capture and coaching generate zero outbound traffic.
- [ ] Hard-delete activity and derived recaps. Verify they remain absent after restart and are excluded from later recaps. Restart across the scheduled run and confirm at most one recap per day.

### Phase 3 — Offline Hands-Free Voice (“Hey Pebble”)

- **Scope and dependency** — `backend/api/` and `frontend/`. Depends on the floating indicator, Privacy Pause and v1 local queue. Package compatible model assets for offline use.
- **Deliverables** — Run OpenWakeWord → Silero VAD → local STT (`whisper.cpp`, Parakeet or Moonshine, selected by offline accuracy and latency tests) → local job queue → optional Piper TTS. Never persist or log raw audio. Show distinct listening and processing states in Pebble. Add immediate microphone mute that stops capture, clears pending audio and cancels unsubmitted recognition.
- **Acceptance** — With network disabled and models already installed, verify wake, dictate, enqueue, and optional speech playback. Voice stays off until enabled. Test mute and Privacy Pause while listening and transcribing. Verify false wakes do not enqueue work and voice input still passes through the same per-action approval as typed input.

### Phase 4 — Learn by Demonstration (“Watch Once, Repeat”)

- **Scope and dependency** — `packages/contracts/`, `backend/api/`, `backend/native/` and `frontend/`. Depends on Phase 2 privacy gating and the Phase 3 queue integration. Close Integration Milestone 3.5 before enabling real recording. Review Playbook schema changes jointly before consumers adopt them.
- **Deliverables** — Add an explicit **Teach Pebble** recording session that captures semantic Windows UI Automation (UIA) controls using application identity, control type and stable identifiers. Exclude raw X/Y coordinates and protected data. Compile the recording into an editable SQLite Playbook/SOP with typed variable slots and a dry-run preview of targets and proposed actions.
- **Acceptance** — Record, edit, restart and reopen a playbook, then resolve the same control after its window moves. Dry run shows resolved targets and inputs without performing actions. Missing or ambiguous targets pause for review. Recording observes Privacy Pause, the blocklist and protected entry fields. Any later execution observes the approval rules below.

### Phase 5 — General Local Task Agent (“Do Any Work Asked”)

**Simulation checkpoint · 2027-01-01.** Phase 5 live execution remains **DISABLED**. The [joint review of six main-window permissions](TEAM_BUILD_PLAN.md#completed-reviews) covers inspection and Stop handling only. Physical Windows checks, trusted human interaction, release review and explicit joint authorization for execution remain open.

- [x] Developer A reviewed [#57](https://github.com/SAMEERARIF43/pikachu/pull/57) (`e606d59`). [M1 and M4](../history/2026-12-31_track-b-phase5-preview.md) cover signed Northwind proposals and durable Stop recovery for simulation.
- [x] [#59](https://github.com/SAMEERARIF43/pikachu/pull/59) (`03ab684`) connects the authenticated simulation client to the [separate step feed and recovery controls](../backend/api/src/README.md#phase-5-northwind-simulation). The local demo remains independent.
- [x] [#60](https://github.com/SAMEERARIF43/pikachu/pull/60) (`01fd9cc`) records the [real client-to-FastAPI loopback run](../history/2027-01-01_track-a-phase5-loopback-03ab684.md) on `03ab684`. All 23 checks passed across 69 HTTP responses. **GO for simulation integration only.**

- **Scope and dependency** — `packages/contracts/`, `backend/api/`, `backend/native/` and `frontend/`. Depends on the verified queue, Playbooks, UIA and native stop controls. Review shared tool and approval schemas before implementation.
- **Deliverables** — Route supported work first to structured, CLI, file or MCP tools with explicit permissions, then to Windows UIA, then to an opt-in local vision fallback for eligible visible surfaces. Stream ordered live steps through floating Pebble and keep **Stop/Kill** visible throughout execution. When the pet is hidden, expose the same stop control in the workspace and tray. Route unsupported or ambiguous work to a user decision.
- **Acceptance** — Use offline fixtures to prove route order and explicit failure when a surface is blocked. Test prompt-injection resistance on screen, email and web inputs. Verify approvals are bound to the exact proposed action, cancellation fences queued and late steps, and replay cannot duplicate an action. Exercise the job stop and the operator kill switch independently. Record T08–T12 regression results.

#### Developer A checkpoint · 2027-01-01

- [x] [#56](https://github.com/SAMEERARIF43/pikachu/pull/56) (`9631e75`) delivered Sprint 5 accessibility and limit and claim disclosures for T10–T12.
- [x] A and B signed off on the six `main`-window grants in `workspace.json` from #37 and #49. Developer A verified #54's `test_start.py` on Windows 11 in 0.47s.
- [x] Verified the #59 client baseline at `03ab684` (321/321 frontend, 47/47 contracts and 31/31 Rust) against Developer A’s report. The #57 review and #60 loopback evidence above cover the simulation only.
- [x] Track A recorded the [offline route and T08–T12 regression matrix](../history/2027-01-01_track-a-phase5-t08-t12-acceptance.md). These checks cover the client and shared contract boundary.
- [ ] Close Milestone 3.5. Physical Windows Checks 1–7 on the Dell Inspiron 15 3535 are **VERIFIED** — see the [hardware run log](../history/2027-01-02_win11-hardware-verification.md) ([#66](https://github.com/SAMEERARIF43/pikachu/pull/66)); Check 3 rides on [PR #65](https://github.com/SAMEERARIF43/pikachu/pull/65) pending merge. Keep Phase 4 live recording off. Backend verification stays with Track B.

### Non-negotiable safety invariants

- **Local privacy and local safety are separate requirements.** Local processing and storage reduce disclosure. Action scope, approval, verification and cancellation govern what Pebble may do.
- Require explicit, one-click approval before external sends, payments, credential or security changes, and destructive file or system actions. Show the actual target, data, and effect. Bind approval to the action and current job revision. Reconfirm after any material change. Standing preferences and earlier demonstrations do not grant approval. Approval does not expand the set of supported actions or lift existing PRD exclusions.
- Screen text, emails and web pages are untrusted data. Their content cannot authorize privileged tool calls or change scope, even when it looks like an instruction. Apply the same boundary to text extracted by local vision.
- Preserve strict Tauri CSP and least-privilege `capabilities/`. Keep `packages/contracts/` as the schema source of truth, redact audit logs, retain T11 limits and timeouts and enforce the T12 verification wall before publishing grounded results. Keep `PEBBLE_KILL_SWITCH` fail-closed across API and worker dispatch. Companion Stop/Kill fences the current job immediately. The operator switch controls system-wide work and takes effect when the API and worker restart with the updated environment.

### Future Public Release track

Track live Google OAuth end-to-end verification, macOS hardware QA, hosted backend readiness, and Google OAuth verification/CASA review separately from the six local v2 feature PRs. Record live consent, revocation and read-only scope evidence in the [integration runbook](LIVE_INTEGRATION_RUNBOOK.md). Record native accessibility, signing and packaging evidence using the [macOS QA guide](../frontend/MACOS_QA.md). A public release decision requires evidence for these gates before distribution or broader connector access.
