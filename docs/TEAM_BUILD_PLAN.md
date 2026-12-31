# Pebble Build Plan — Developer A & Developer B

**Document precedence** (highest first) — [PRD](PRD.md) for product requirements and non-negotiable safety → [v2 roadmap](IMPLEMENTATION_PLAN.md) for phases and dependencies → [companion design](REVISED_IMPLEMENTATION_PLAN.md) for UX and integration architecture → [team plan](TEAM_BUILD_PLAN.md) for ownership, milestone order and live status. Earlier documents govern conflicts.

**Naming** — v2 Phases 0–5 identify product features. Integration Milestone 3.5 (also called “Phase 3.5”) closes gaps between Phases 3 and 4. Sprint numbers and the older Days 8–30 checklist describe v1 pilot work. The historical [Phase 3 summary entry](../history/2026-12-26_phase3_started.md) refers to rolling summaries. v2 Phase 3 means offline voice.

## Live status

**Implemented** means code exists with component tests. **Integrated** requires the real user flow across the relevant layers. **Hardware-verified** requires a recorded run on a named target OS and device. Mocked IPC, browser previews and compilation alone cannot establish native behavior.

**2026-12-29 · Integration Milestone 3.5 remains open.** This checklist covers [GitHub main at `1cc2f3f`](https://github.com/SAMEERARIF43/pikachu/commit/1cc2f3f860162a6ad56721f04bf8af007a3bfc8a). Keep live teaching and agent execution disabled. See the [earlier integration report](../history/2026-12-26_integrate-sprint3.md) for the original test scope.

| v2 feature | Implemented | Integrated | Hardware-verified |
|---|---|---|---|
| 0 · Workspace | React workspace and sample | Offline sample and evidence flow tested | Native accessibility pending |
| 1 · Floating Pebble | Tauri windows, tray, drag, restore and ten display states | Shell and placement combined in #28. State and plain-icon tests pass. | Click-through, display changes and shortcut conflicts pending |
| 2 · Activity and coach | Windows watcher, activity controls, authenticated ledger, summaries and recaps | [#32](https://github.com/SAMEERARIF43/pikachu/pull/32) and [#40](https://github.com/SAMEERARIF43/pikachu/pull/40) cover migration, pause and configurable retention. End-to-end panel check pending. | Windows watcher and AFK checks pending |
| 3 · Offline voice | Adapter pipeline, indicators, mute and cancellation tests | Synthetic queue tests pass. Real model wiring and reordered requests pending. | Offline microphone and model benchmarks pending |
| 4 · Playbooks | [#25](https://github.com/SAMEERARIF43/pikachu/pull/25) API, Studio, native UIA and typed previews | [#38](https://github.com/SAMEERARIF43/pikachu/pull/38) connects Studio to UIA. Default API snapshot integration pending. | Moved-window and restart checks pending |
| 5 · Local agent | Contracts and validation helpers merged in [#39](https://github.com/SAMEERARIF43/pikachu/pull/39) and [#42](https://github.com/SAMEERARIF43/pikachu/pull/42) | Backend policy, durable approvals, Stop handling and execution pending | Pending |

## 0. What we're building (one paragraph)

A small desktop companion ("the pet") that lives on screen, tracks permitted user activity locally, gives daily AI-generated summaries and feedback, and also carries over the existing meeting-assistant capability (offline Northwind sample, Gmail/Calendar meeting prep) as one of its skills — not as the whole app. Privacy, consent, and local-first data are non-negotiable throughout.

---

## 1. Ownership split

| Owner | Owns | Branch prefix |
|---|---|---|
| **Developer A** | `frontend/` and `backend/native/` — React, Tauri/Rust, pet controls, Windows activity and AFK watcher, microphone controls and future UIA recorder | `feat/track-a-...` |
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
- [ ] Build/verify the native window: transparent, frameless, right-side default placement, draggable, screen-boundary aware, position persisted, multi-monitor safe, hide/restore, system tray, optional launch-on-login, clean shutdown.
- [ ] Pet must not steal keyboard focus; support click-through where sensible.
- [x] Wire visual states to real events only (idle, active, working, thinking, sleeping, listening, task-completed, notification, error, tracking-paused) — no decorative animation when nothing is happening.
- [x] Support reduced-motion and a static-icon fallback mode.
- [ ] Run the offline Northwind sample with keyboard + VoiceOver; verify hide/plain-mode/draft-stays-private.
- [x] Verify validators still compile at build time and the CSP excludes `unsafe-eval`.
- [x] Keep offline sample as default; put live API/SSE behind a visible local/live toggle (synthetic data only this sprint).
- [x] Persist job id/request key/revision/last sequence per account; reconnect via `Last-Event-ID`; handle gaps/stale revisions.
- [x] Wire all six job commands (pause/resume/stop/clarify/change/retry) with pending-until-acknowledged UI.

### Sprint 4 (Days 15–21) — Consent, memory, activity UI
- [ ] System-browser sign-in flow; separate Calendar/Gmail consent screens; cancel path preserves local sample.
- [x] On lost Gmail access: preserve calendar result, mark email unknown, offer Reconnect or Finish-calendar-only.
- [ ] Show source dates/conflicts/missing-context/private-draft badge; draft stays editable, never offer Send.
- [ ] Build memory dashboard (confirmed values, origin, scope, expiry, edit, Forget, temporary mode).
- [x] Export scoped job history, confirm deletion and explain that original Google events and messages remain. Delete local activity intervals and recaps.
- [ ] Export scoped activity intervals and recaps.

### Sprint 5 (Days 22–30) — Measure and harden
- [ ] Collect ≥200 runs/workflow; report p50/p95 for reaction, durable receipt, first result, completion.
- [ ] Measure idle CPU over 10 min on reference hardware; repeat accessibility checks on release build.
- [ ] Moderate 5 sample sessions (what ran, what was read, how to stop, where's the evidence, was anything sent).
- [ ] Compare pet-mode vs plain-icon-mode on a simulated wrong-recipient case; pause expansion if detection suffers.

### Pet interaction panel (ongoing, feeds into above)
- [ ] Compact panel on click: chat input, current activity, recent feedback, active tasks, daily summary, settings, pause/resume, close/minimize. Keep it compact — not a dashboard.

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

- [x] **Both · Contracts** — Review the Phase 5 step, approval and Stop contracts in [#39](https://github.com/SAMEERARIF43/pikachu/pull/39#pullrequestreview-6544743897).
- [ ] **Both · Integration** — Review the [#42 follow-up](https://github.com/SAMEERARIF43/pikachu/pull/42), align command keys across clients and verify Stop replay for a second client after reconnect.
- [ ] **B** — Route permissioned structured CLI/file/MCP tools → Windows UIA → opt-in local vision on eligible task surfaces only. Treat screen, email, web and vision text as untrusted data. Enforce one-click human approval bound to the exact target, inputs, effect and job revision for every permitted external send, payment, credential/security change or destructive file/system action. Reject stale approvals, replays and excluded actions.
- [ ] **A** — Show the proposed effect before approval and stream confirmed steps. Keep Stop/Kill always visible during work and accessible from the workspace and tray when hidden.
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
