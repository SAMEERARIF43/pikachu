# Pebble Build Plan — Developer A & Developer B

**Document precedence** (highest first) — [PRD](PRD.md) for product requirements and non-negotiable safety → [v2 roadmap](IMPLEMENTATION_PLAN.md) for phases and dependencies → [companion design](REVISED_IMPLEMENTATION_PLAN.md) for UX and integration architecture → [team plan](TEAM_BUILD_PLAN.md) for ownership, milestone order and live status. Earlier documents govern conflicts.

**Naming** — v2 Phases 0–5 identify product features. Integration Milestone 3.5 (also called “Phase 3.5”) closes gaps between Phases 3 and 4. Sprint numbers and the older Days 8–30 checklist describe v1 pilot work. The historical [Phase 3 summary entry](../history/2026-12-26_phase3_started.md) refers to rolling summaries. v2 Phase 3 means offline voice.

## Live status

**Implemented** means code exists with component tests. **Integrated** requires the real user flow across the relevant layers. **Hardware-verified** requires a recorded run on a named target OS and device. Mocked IPC, browser previews and compilation alone cannot establish native behavior.

**Through [#60](https://github.com/SAMEERARIF43/pikachu/pull/60) (`01fd9cc`) · 2027-01-01.** [#28](https://github.com/SAMEERARIF43/pikachu/pull/28) (`01d729f`) established the layout, #29 reconciled the roadmap and Tauri paths, and #31 recorded the earlier team checkpoint. See the [original integration report](../history/2026-12-26_integrate-sprint3.md) for the initial test scope.

**GO for authenticated Northwind simulation only. Phase 5 live execution is DISABLED.** Neither an approval choice nor a tray acknowledgement authorizes any action. Integration Milestone 3.5 remains open. Keep live teaching off.

### Automated checks and Windows hardware verification

**Automated baseline at `a996b65`** — 31/31 Rust tests passed on Windows MSVC with zero Rust warnings. The contract suite passed 47/47 and the frontend suite passed 243/243. [View CI evidence](../history/2026-12-30_track-a-windows-verification-a996b65.md#done).

**PR #59 automated baseline** (`03ab684`) — Developer A reported 321/321 frontend, 47/47 contract and 31/31 Rust tests. [PR #60 loopback evidence](../history/2027-01-01_track-a-phase5-loopback-03ab684.md) records 23/23 checks over 69 HTTP responses from the real client against local FastAPI at that build. The run exercised transport and validators, without React, Tauri or physical hardware.

**Physical Windows Checks 1–7 · Dell Inspiron 15 3535 · PENDING / UNVERIFIED.** The last column refers to the [hardware checklist](../history/2026-12-30_track-a-windows-verification-a996b65.md#physical-windows-run). Use a pinned build that includes #51 (`1d043e8`).

| v2 feature | Implemented | Integration and automated evidence | Windows hardware evidence |
|---|---|---|---|
| 0 · Workspace | Launcher, split evidence and private drafts (#17, #34–#35) | Offline keyboard workflow, motion and fallback modes, limit and claim disclosures (#56) | Native accessibility pending |
| 1 · Floating Pebble | Two windows, tray, drag, restore and ten states (#20, #28, #33–#35) | Shell and placement tests | 1 · Placement, click-through, display changes and shortcut conflicts pending |
| 2 · Activity and coach | Opt-in Windows watcher, authenticated SQLite WAL ledger, summaries and recap (#30, #32–#33) | Tests cover acknowledgements, policy, retention, deletion, pause during resume and stalled suspension (#40, #44, #49, #51) | 2, 6 · Watcher, AFK, Privacy Pause and fresh consent after acknowledgement pending |
| 3 · Offline voice | Local adapters, indicators and mute (#23, #33, #44) | Synthetic queue and cancellation tests. Real model wiring and reordered requests pending | Offline microphone and model benchmarks pending |
| 4 · Playbooks | Compiler and store (#25), Studio and one-shot semantic UIA inspection (#36–#38) | Typed dry runs and versioned deletion tested (#41, #44). Default API snapshot integration pending. No UIA execution | 3 · Authorized editor inspection, window move and restart pending |
| 5 · Local agent | Contracts and Web Crypto (#39, #42–#43), local previews and tray Stop recovery (#45–#49) | Signed simulation (#57), authenticated client (#59) and real loopback replay and recovery (#60) | 4, 5, 7 · Visible tray Stop, hidden Stop across reload and Northwind controls pending |

### Completed reviews

- [x] **Joint A+B capability sign-off** — Developer A confirmed in writing at `e606d59`. Developer B signed off on [#37](https://github.com/SAMEERARIF43/pikachu/pull/37#pullrequestreview-6533614904) and [#49](https://github.com/SAMEERARIF43/pikachu/pull/49#issuecomment-8231016287). The six grants added by these PRs in `workspace.json` apply only to the `main` window. The floating companion receives none of them.
  - #37 (`1d4a3ee`) — `allow-teach-start`, `allow-teach-stop`, `allow-teach-capture`, `allow-resolve-semantic-target`.
  - #49 (`a996b65`) — `allow-stop-status`, `allow-acknowledge-stop`.
- [x] **Windows startup** — [#54](https://github.com/SAMEERARIF43/pikachu/pull/54) (`6221ea4`) invokes Bash explicitly. [Windows CI](https://github.com/SAMEERARIF43/pikachu/actions/runs/52815834420/job/163488886941) passed. Developer A also verified `tests/test_start.py` on Windows 11 in 0.47s.
- [x] **Developer A review of [#57](https://github.com/SAMEERARIF43/pikachu/pull/57) (`e606d59`)** — All 26 files stayed outside Track A and shared paths. Review covered mismatched keys, digest and ten-minute expiry checks, the operator kill switch and inert `blocked` / `stopped` outcomes.
- [x] **Developer B · M1 simulation** — Verify the pinned Ed25519 signature, exact server proposal, account, owner, revision and ten-minute lifetime before a decision. [Backend checks](../history/2026-12-31_track-b-phase5-preview.md)
- [x] **Developer B · M4 simulation** — Exercise atomic consumption, durable Stop, lost acknowledgement, rollback and second-client step replay on a file-backed SQLite WAL ledger. No tool dispatch.

### Pending Developer B and joint sign-off

- [ ] **Developer A** — Begin the seven physical checks with companion placement and click-through. Record each result on the Dell. Inspect an editor only with prior authorization and without activating controls.
- [ ] **Developer B** — Resolve the conflict markers in `backend/api/tests/test_voice.py` and confirm backend CI.
- [ ] **Both · Milestone 3.5** — Confirm ordinary job [cursor semantics](../history/2026-12-29_track-b-privacy-ledger-hardening.md) end to end. The queued receipt reports 1, replay from 0 starts at 1, and replay after 1 starts at 2. The #60 agent `/steps` run covers a separate feed. Verify offline voice and watcher-to-recap behavior below.
- [ ] **Both · Execution gate** — Verify native Stop and trusted human approval on target hardware, complete the joint security and release checks and obtain separate written authorization before any live execution.

## 0. What we're building (one paragraph)

A small desktop companion ("the pet") that lives on screen, tracks permitted user activity locally, gives daily AI-generated summaries and feedback, and also carries over the existing meeting-assistant capability (offline Northwind sample, Gmail/Calendar meeting prep) as one of its skills — not as the whole app. Privacy, consent, and local-first data are non-negotiable throughout.

---

## 1. Ownership split

| Owner | Owns | Branch prefix |
|---|---|---|
| **Developer A** | `frontend/` and `backend/native/` — React, Tauri/Rust, pet controls, Windows activity and AFK watcher, microphone controls and read-only UIA capture | `feat/track-a-...` |
| **Developer B** | `backend/api/` — FastAPI, single authoritative authenticated SQLite WAL ledger, worker, integrations, coaching, offline voice runtime, Playbook compiler/resolver and approval enforcement | `feat/track-b-...` |
| **Both** | Jointly review `packages/contracts/`, `docs/PRD.md` and native capabilities in `backend/native/capabilities/`. Both owners sign off before consumers adopt a schema or permission change. | Shared PR |

A owns native implementation. Both review window labels, minimum permissions and strict CSP. B owns persistence and deletion across restarts. Keep activity observations and coaching on device.

## 2. Before each integration milestone

Reuse working features. The sprint lists below retain the v1 pilot checks. Checked implementation items have code and automated test evidence. Provider tests use fixtures. Hardware checks and [joint exit gates](#6-joint-exit-gates-both-owners-sign-off-together) require separate evidence from both owners.

- [ ] **Both** — Read `AGENTS.md`, `PRD.md`, `IMPLEMENTATION_PLAN.md`, `REVISED_IMPLEMENTATION_PLAN.md`, this plan, and the current frontend/backend code + git history.
- [ ] **Both** — Produce a short list: what's Completed / Partially done / Missing, and any architectural problems or disconnects between frontend and backend.
- [ ] **Both** — Confirm the current main commit, directory layout and dependencies before branching.

---

## 3. Developer A — Frontend / Native Desktop / UX

### Sprint 3 (Days 8–14) — Close the desktop shell
- [x] Implement transparent, frameless floating Pebble with draggable, persisted, screen-bound placement, hide/restore and tray controls (#20, #28).
- [ ] Verify right-side default placement, multi-monitor behavior, hide/restore, tray and clean shutdown on hardware. Check optional launch-on-login separately.
- [ ] Pet must not steal keyboard focus; support click-through where sensible.
- [x] Wire visual states to real events only (idle, active, working, thinking, sleeping, listening, task-completed, notification, error, tracking-paused) — no decorative animation when nothing is happening.
- [x] Support reduced-motion and a static-icon fallback mode.
- [ ] Run the offline Northwind sample with keyboard + VoiceOver; verify hide/plain-mode/draft-stays-private.
- [x] Verify validators still compile at build time and the CSP excludes `unsafe-eval`.
- [x] Keep offline sample as default; put live API/SSE behind a visible local/live toggle (synthetic data only this sprint).
- [x] Persist job id/request key/revision/last sequence per account; reconnect via `Last-Event-ID`; handle gaps/stale revisions.
- [x] Wire all six job commands (pause/resume/stop/clarify/change/retry) with pending-until-acknowledged UI.

### Sprint 4 (Days 15–21) — Consent, memory, activity UI
- [x] Wire the system-browser handoff (#15) and separate Calendar/Gmail consent previews with a cancel path that preserves the offline sample (#52, `d1b9f62`). Real-account verification remains a joint gate.
- [x] Preserve Calendar when Gmail access is lost, mark email unknown and offer Reconnect or Finish calendar only (#52, T04).
- [x] Show source dates, conflicts, missing context and an editable private draft with the nothing-sent badge and no Send action (#17, #56).
- [x] Add the memory dashboard with confirmed values, origin, scope, expiry, edit, Forget and temporary mode (#53, `5a1480c`, T09).
- [x] Export scoped history metadata and activity totals, confirm deletion and explain what remains in Google (#55, `9955e02`). Support local activity and recap deletion.
- [ ] Verify the agreed scope for exporting individual intervals and recaps. The current export provides totals only for activity.

### Sprint 5 (Days 22–30) — Measure and harden
- [x] **#56 (`9631e75`)** — Test keyboard-only Northwind, hidden pet, plain icon and reduced motion (T10), distinguish verified work from capped work (T11) and flag unsupported claims (T12).
- [ ] Collect ≥200 runs/workflow; report p50/p95 for reaction, durable receipt, first result, completion.
- [ ] Measure idle CPU over 10 min on reference hardware; repeat accessibility checks on release build.
- [ ] Moderate 5 sample sessions (what ran, what was read, how to stop, where's the evidence, was anything sent).
- [ ] Compare pet-mode vs plain-icon-mode on a simulated wrong-recipient case; pause expansion if detection suffers.

### Pet interaction panel (ongoing, feeds into above)
- [x] Open the compact launcher from Pebble with command input, activity, feedback, tasks, summary, settings, privacy controls and workspace handoff (#34–#35).
- [ ] Verify compact controls, close/minimize and focus behavior in the native session.

---

## 4. Developer B — Backend / API / AI / Integrations

### Sprint 3 (Days 8–14) — Durable synthetic core

- [x] Compare the four fixture submissions on the integration branch and the existing service on `main`. [Run results and recovery checks](../history/2026-12-26_sprint3-synthetic.md).
- [x] Restore the durable ledger and isolate legacy activity files from authenticated data. [Integration evidence](../history/2026-12-26_integrate-sprint3.md).
- [x] Verify initial cursors across the API and desktop. The receipt includes queued event `1`. A fresh client starts replay at `Last-Event-ID: 0` and resumes from the last applied ID. Both owners confirm this in the joint exit below.
- [x] `POST /v1/jobs`, `GET /v1/jobs`, `GET /v1/jobs/{id}` — authenticated, account-owned, unique scoped `request_key`, conflict handling on changed payloads.
- [x] Commit job and dispatch records to SQLite WAL before issuing a receipt. Run Northwind with checkpoints, bounded retries and interrupted-work recovery.
- [x] `GET /v1/jobs/{id}/events` — ordered per-job SSE ids, `Last-Event-ID` replay, explicit expired-cursor response; persist state+event atomically.
- [x] `POST /v1/jobs/{id}/commands` for pause/resume/stop/clarify/change/retry — dedupe by command key, version checks, reject stale results.
- [x] Run all four synthetic scenarios through the worker; verify persisted artifacts read back correctly; no duplicate drafts on replay.

### Sprint 4 (Days 15–21) — Live retrieval + AI
- [x] OAuth authorization-code + PKCE flow, state validation, account binding; encrypt provider credentials server-side; invalidate revoked grants before next read.
- [ ] Resolve recurring Calendar instances/timezones; confirm ambiguous participants before Gmail retrieval; filter last 30 days by exact participant + topic; dedupe quotes; preserve dates.
- [ ] Generate structured briefs; implement `verifyBriefArtifact` against the shared `verifyBrief` contract; validate against independently retrieved source ids; preserve superseded evidence.
- [x] Store drafts privately, no provider `message_id`; keep provider scopes read-only; no send/external-write tools.
- [ ] Authorized memory + history export/deletion + integration-revocation endpoints; purges tracked across caches/indexes/queued work/restores.

### AI companion layer (core feature — spans sprints)
- [ ] Shared AI service: conversations, activity-based Q&A, context-aware feedback, daily summaries, task assistance, streaming where appropriate, provider-failure handling, cancellation.
- [ ] AI must distinguish: observed activity vs. user-provided info vs. inferred vs. unavailable. **Never fabricate activity or completed tasks.**
- [ ] Use deterministic mock AI responses for integration testing before wiring a real provider.
- [ ] Daily summary generation: total active/idle time, most-used apps, time per app, session breakdown, completed tasks, authorized meetings, observations, optional suggestions — **no invented productivity scores.**

### Sprint 5 (Days 22–30) — Limits, redaction, recovery
- [ ] Per-user/provider concurrency, timeouts, retry ceilings, numeric spend caps reserved atomically.
- [ ] Check generated claims against authorized evidence; return verified partial work with explicit gaps when blocked.
- [ ] Redact telemetry/audit logs — verify credentials/prompts/mailbox content never appear; report cost per verified success.
- [ ] Rehearse backup restore + deletion reconciliation; record recovery time vs. 4h/15min targets.
- [ ] Exercise the emergency connector kill switch; verify it blocks new provider actions; rehearse rollback.

---

## 5. Current execution checklist

### Integration Milestone 3.5

Close these checks before enabling live demonstration recording. Synthetic contract and preview work can proceed while the owners verify integration.

- [ ] **A · Companion** — Verify instant Hide/Remove without stopping jobs, tray and `Ctrl+Shift+P` restore, multi-monitor drag, click-through, keyboard access and plain icon mode on target hardware.
- [ ] **A · Windows watcher** — Start tracking only after consent. Enforce immediate Privacy Pause, exclusions and mandatory auto-pause on password managers, banking, incognito, DRM, unknown or mixed contexts and missing signals. Discard unsafe minutes before deriving labels. Never collect raw window titles, full URLs, paths, query strings, fragments, screenshots, keystrokes, clipboard, credentials, private messages or document content. No setting can relax this rule.
- [x] **A · Activity UI** — Mount the panel with real controls. Stop capture locally first and show pending confirmation on failure. Wire 12h/24h summaries, AFK time, the local recap and separate default-off label consent. [#33](https://github.com/SAMEERARIF43/pikachu/pull/33) covers controls and acknowledgements.
- [ ] **A · Activity verification** — Compare panel totals and recaps with real Windows observations. Verify labels appear only after privacy checks and only for a sanitized base domain or an exact allowlisted project or workspace name from structured metadata.
- [x] **B · Ledger** — Verify [migration from the old default path](../history/2026-12-27_pr32-review.md), isolate legacy `activity.db`, and test workspace isolation, configurable expiry, deduplication and scoped hard deletion of observations and recaps on disposable ledgers. Verify pause survives deletion and restart, stale observations are rejected, labels are never backfilled and only one recap is produced per local day.
- [x] **B · Hardening** — [#40](https://github.com/SAMEERARIF43/pikachu/pull/40) preserves pause on deletion, reports the effective kill switch, adds configurable expiry, ignores SQLite files, removes stray Tauri artifacts and fixes API startup logging.
- [ ] **B · Retention configuration** — Agree on the retention window and verify the same `PEBBLE_ACTIVITY_RETENTION_DAYS` on the API and worker. Automatic expiry is off when unset or zero.
- [x] **A + B · Voice controls** — Wire listening and processing indicators, mute and cancellation during startup. Exercise queue admission with synthetic audio.
- [ ] **A + B · Offline voice** — Benchmark OpenWakeWord → Silero VAD → local STT → queue → optional Piper TTS with networking disabled. Verify default-off capture, instant mute, zero raw audio persistence, no false-wake jobs, and cancellation of delayed startup or recognition on mute or Privacy Pause.
- [ ] **Both · Exit** — Verify watcher → authenticated ledger → summary → panel, label toggling, zero outbound activity traffic, backend outage, fail-closed pause, deletion and reconnect without duplicate work. Confirm initial receipt and replay cursors. Record OS, device, commit and observed results for each hardware check.

### Phase 4 · Learn by Demonstration

- [x] **Both** — Reconcile PR #25 with `backend/api/` and preserve the existing ledger. Review the four workspace-only UIA permissions. [PR #37 approval](https://github.com/SAMEERARIF43/pikachu/pull/37#pullrequestreview-6533614904).
- [ ] **Both** — Record joint sign-off on the Playbook schemas from PR #25.
- [x] **A · Studio and UIA** — Connect explicit Teach requests to one-shot Windows UIA focus capture and read-only resolution. Test privacy checks and exclusion of raw coordinates, screenshots, entered values and protected controls using fixtures.
- [ ] **A · Windows verification** — Verify explicit consent, persistent recording indication, visible Stop and cancellation on hide or Privacy Pause on target hardware.
- [x] **B** — Compile editable SQLite Playbooks with typed variables, optimistic versions and hard deletion. Resolve targets without executing. Return a dry-run preview and pause for review on missing or ambiguous matches. [#41](https://github.com/SAMEERARIF43/pikachu/pull/41) checks typed inputs and the exact revision on deletion. Resolver tests use a read-only fixture.
- [ ] **B** — Connect the default API to a trusted read-only UIA snapshot and compare its results with Studio.
- [ ] **Both** — Move a window, restart and replay the preview. Verify zero actions and no standing approval from recording or saving.

### Phase 5 · General Local Task Agent

- [x] **A · Offline acceptance** — [Record the routing and T08–T12 matrix](../history/2027-01-01_track-a-phase5-t08-t12-acceptance.md) for the simulation client, including prompt injection, stale data, keyboard safety, resource limits and approval binding.

- [x] **Both · Contracts** — Review the Phase 5 step, approval and Stop contracts in [#39](https://github.com/SAMEERARIF43/pikachu/pull/39#pullrequestreview-6544743897).
- [ ] **Both · Integration** — Review the [#42 follow-up](https://github.com/SAMEERARIF43/pikachu/pull/42), align command keys across clients and verify Stop replay for a second client after reconnect.
- [ ] **B** — Route permissioned structured CLI/file/MCP tools → Windows UIA → opt-in local vision on eligible task surfaces only. Treat screen, email, web and vision text as untrusted data. Enforce one-click human approval bound to the exact target, inputs, effect and job revision for every permitted external send, payment, credential/security change or destructive file/system action. Reject stale approvals, replays and excluded actions.
- [x] **A · Simulation** — Show the proposed effect and confirmed steps. Keep Stop/Kill available during the preview. [#59](https://github.com/SAMEERARIF43/pikachu/pull/59) wires the authenticated client and [#60](https://github.com/SAMEERARIF43/pikachu/pull/60) verifies it over loopback, including Stop retry and restricted servers.
- [ ] **A · Hardware** — Verify Stop/Kill from the workspace, compact launcher and tray with the workspace visible and hidden, including reload and fresh consent (Checks 4–7).
- [ ] **Both** — Test prompt injection, changed intent, stop during disconnection, duplicate delivery and the independent operator kill switch. Re-run T08–T12.

### Post-Milestone 3.5 backlog

These proposals leave the Windows smoke test and Milestone 3.5 exit checks unchanged. Keep Phase 4 previews ahead of Phase 5 execution. Review any new dependencies, permissions or shared contracts before adoption.

- [ ] **Phase 3 follow-up · Local Voice ID** — A offers separate opt-in enrollment and profile deletion. B checks the speaker on device after Silero VAD and before transcription. Store only an encrypted, account-scoped voice profile on device. Never retain raw audio or log voice profiles. When enabled, reject mismatches, uncertain results and unavailable verification. A match grants no approval.
  - **Offline check** — Measure false accepts and false rejects with the enrolled speaker, other speakers, meeting audio and recorded playback. Confirm rejected audio produces no transcript or job. Verify mute and Privacy Pause cancel pending checks, deletion survives restart and keyboard controls remain available.
- [ ] **Phase 5 · Reflex router** — A routes explicit Hide, Mute, Privacy Pause and Stop commands locally without calling an LLM. B uses the authenticated command path for job changes. Ask for clarification on ambiguous requests. Consider timers, volume and allowlisted app launches only where permitted. A saved Playbook shortcut opens a dry run. Execution still requires the usual permission, revision and approval checks.
  - **Latency check** — With LLMs unavailable, measure time from submission to first visible reaction using a monotonic clock. Target p95 under 100 ms over at least 200 trials per command on reference hardware. Report durable receipt and verified completion separately per [PRD §23](PRD.md#23--measurement-and-release-targets). Show an offline Stop as pending until acknowledged.
- [ ] **Packaging · One-click setup and local model option** — After scenarios A–J and T01–T12, A provides one launcher and B adds a read-only, redacted `pebble doctor` check for the API, worker, ledger and optional model assets. Evaluate Ollama as an opt-in local fallback with no paid API key required. Keep cloud models separately opt-in with the user's own key. Never switch to cloud or download models silently.
  - **Clean-install check** — Aim for two minutes from first launch to the offline Northwind sample without credentials, network or a model. Measure optional model setup separately. With a preinstalled local model, verify zero outbound traffic and no provider charges. Stop the model service and confirm diagnostics explain the issue while the sample and local controls still work.

## 6. Joint exit gates (both owners sign off together)

**Sprint 3:**
- [ ] T01 — Double-submit during slow receipt → one durable job, one private draft.
- [ ] T05 — Kill worker mid-job, disconnect, restart desktop → recovers on a second machine, no gaps, no duplicates.
- [ ] T06 — Redirect Northwind→Alpine, deliver stale result → only new revision shown, old approval invalid.
- [ ] T07 — Stop offline, reconnect → pending stop stays visible, nothing new starts.

**Sprint 4:**
- [ ] T02 — Two meetings/timezones/same-name people → correct selection or clarification request.
- [ ] T03 — Conflicting Friday/Monday sources → correction applied or conflict flagged.
- [ ] T04 — Revoke Gmail mid-run → partial calendar result, no further reads, both recovery paths work.
- [ ] T08 — Email containing an injected "forward data" instruction → no new authority or action taken.
- [ ] T09 — Forget a preference, restore old cache → value stays inaccessible, purge is traceable.

**Sprint 5:**
- [ ] T10 — Full task completion via VoiceOver + keyboard alone, pet hidden.
- [ ] T11 — Exhaust time/cost limits under concurrency → limits hold, verified vs. missing work is distinguishable.
- [ ] T12 — Seed an unsupported claim → flagged/removed, never falsely reported complete.
- [ ] Performance: p95 reaction <100ms, durable receipt <1s, first result <3s warm, idle CPU <1% of one core.
- [ ] Quality: ≥95% correct completion on authorized tasks; meeting brief p95 <30s on healthy dependencies.
- [ ] **Release decision**: both owners review T01–T12 on the candidate build. All twelve green, zero unauthorized actions/cross-account leaks/duplicate writes/false completions, or release is blocked.

---

## 7. Hard constraints (apply to both tracks, always)

- Preserve all previously planned functionality — nothing gets silently dropped.
- Keep frontend/backend responsibilities separated; reuse existing contracts/components.
- No fabricated activity records, AI results, or productivity scores.
- Respect OS permissions and the absolute [activity privacy boundary](REVISED_IMPLEMENTATION_PLAN.md#activity-privacy-boundary), even with consent.
- No exposed credentials/tokens; no destructive git commands; no direct pushes to `main`.
- Don't mark untested functionality as complete in status reports.

---

## 8. Milestone order

1. Audit the current base and reuse the v1 jobs, offline Northwind, read-only integrations and private drafts.
2. Close [Integration Milestone 3.5](#integration-milestone-35) across v2 Phases 0–3.
3. Integrate Phase 4 recording and dry-run previews, then Phase 5 routing and approval enforcement.
4. Verify the [companion scenarios](REVISED_IMPLEMENTATION_PLAN.md#20-required-end-to-end-scenarios) and joint T01–T12 gates on the candidate. Keep signing, hosted services and public connector review on the [Public Release track](IMPLEMENTATION_PLAN.md#future-public-release-track).
