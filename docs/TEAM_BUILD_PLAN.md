# Pebble Build Plan — Developer A & Developer B

Consolidated from `IMPLEMENTATION_PLAN.md`, `REVISED_IMPLEMENTATION_PLAN.md`, and `TEAM_CHECKLIST.md`.
This is the single working plan to build against. Edit it as you go — it's meant to be changed.

---

## 0. What we're building (one paragraph)

A small desktop companion ("the pet") that lives on screen, tracks permitted user activity locally, gives daily AI-generated summaries and feedback, and also carries over the existing meeting-assistant capability (offline Northwind sample, Gmail/Calendar meeting prep) as one of its skills — not as the whole app. Privacy, consent, and local-first data are non-negotiable throughout.

---

## 1. Ownership split

| Owner | Owns | Branch prefix |
|---|---|---|
| **Developer A** | `frontend/` (React, Tauri/Rust native layer, pet UI, fixtures) | `feat/track-a-...` |
| **Developer B** | `backend/api/` (FastAPI, AI services, workers, integrations) | `feat/track-b-...` |
| **Both** | `packages/contracts/`, `docs/PRD.md` — shared schema/contract changes need both sign-offs before either side builds against them | shared PR |
| **Unassigned — needs an owner** | `backend/native/` (Tauri/Rust native window, OS activity APIs, idle detection, local SQLite) | `feat/native-...` once assigned |

**First real task for both of you, before any new code:** decide who takes `backend/native/`. It's currently nobody's, and it's the Watcher/tracking layer both the pet UI (A) and the AI summaries (B) depend on. Pick an owner before Sprint 3 work starts.

---

## 2. Day 0 — Repo audit (do this before writing anything new)

Per the Revised plan's own instructions: don't rebuild what's working. Before either of you starts a feature:

- [ ] **Both** — Read `AGENTS.md`, `PRD.md`, `IMPLEMENTATION_PLAN.md`, `REVISED_IMPLEMENTATION_PLAN.md`, this plan, and the current frontend/backend code + git history.
- [ ] **Both** — Produce a short list: what's Completed / Partially done / Missing, and any architectural problems or disconnects between frontend and backend.
- [ ] **Both** — Agree on the integration base (see Sprint 2 shell history) before branching.

---

## 3. Developer A — Frontend / Native Desktop / UX

### Sprint 3 (Days 8–14) — Close the desktop shell
- [ ] Build/verify the native window: transparent, frameless, right-side default placement, draggable, screen-boundary aware, position persisted, multi-monitor safe, hide/restore, system tray, optional launch-on-login, clean shutdown.
- [ ] Pet must not steal keyboard focus; support click-through where sensible.
- [ ] Wire visual states to real events only (idle, active, working, thinking, sleeping, listening, task-completed, notification, error, tracking-paused) — no decorative animation when nothing is happening.
- [ ] Support reduced-motion and a static-icon fallback mode.
- [ ] Run the offline Northwind sample with keyboard + VoiceOver; verify hide/plain-mode/draft-stays-private.
- [ ] Replace runtime schema validation with build-time validators; remove `unsafe-eval` from CSP.
- [ ] Keep offline sample as default; put live API/SSE behind a visible local/live toggle (synthetic data only this sprint).
- [ ] Persist job id/request key/revision/last sequence per account; reconnect via `Last-Event-ID`; handle gaps/stale revisions.
- [ ] Wire all six job commands (pause/resume/stop/clarify/change/retry) with pending-until-acknowledged UI.

### Sprint 4 (Days 15–21) — Consent, memory, activity UI
- [ ] System-browser sign-in flow; separate Calendar/Gmail consent screens; cancel path preserves local sample.
- [ ] On lost Gmail access: preserve calendar result, mark email unknown, offer Reconnect or Finish-calendar-only.
- [ ] Show source dates/conflicts/missing-context/private-draft badge; draft stays editable, never offer Send.
- [ ] Build memory dashboard (confirmed values, origin, scope, expiry, edit, Forget, temporary mode).
- [ ] Add scoped activity history export + deletion, with preview of what remains in Google.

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
- [ ] Resolve the ledger regression on `5ecbc3c`. The API rejects the default database configuration, the worker ignores the configured database, and all four POST receipts fail the shared Job schema. Preserve the separate activity database.
- [ ] Confirm the initial cursor behavior with Developer A. The existing service commits the queued event at sequence 1. The Sprint 3 request expects 0 on the receipt.
- [ ] `POST /v1/jobs`, `GET /v1/jobs`, `GET /v1/jobs/{id}` — authenticated, account-owned, unique scoped `request_key`, conflict handling on changed payloads.
- [ ] Durable job queue (SQLite or Postgres); commit job/dispatch records before receipt; Northwind worker with checkpoints, bounded retries, interrupted-work recovery.
- [ ] `GET /v1/jobs/{id}/events` — ordered per-job SSE ids, `Last-Event-ID` replay, explicit expired-cursor response; persist state+event atomically.
- [ ] `POST /v1/jobs/{id}/commands` for pause/resume/stop/clarify/change/retry — dedupe by command key, version checks, reject stale results.
- [ ] Run all four synthetic scenarios through the worker; verify persisted artifacts read back correctly; no duplicate drafts on replay.

### Sprint 4 (Days 15–21) — Live retrieval + AI
- [ ] OAuth authorization-code + PKCE flow, state validation, account binding; encrypt provider credentials server-side; invalidate revoked grants before next read.
- [ ] Resolve recurring Calendar instances/timezones; confirm ambiguous participants before Gmail retrieval; filter last 30 days by exact participant + topic; dedupe quotes; preserve dates.
- [ ] Generate structured briefs; implement `verifyBriefArtifact` against the shared `verifyBrief` contract; validate against independently retrieved source ids; preserve superseded evidence.
- [ ] Store drafts privately, no provider `message_id`; keep provider scopes read-only; no send/external-write tools.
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

## 5. Whoever takes `backend/native/` (currently unassigned)

- [ ] Native activity tracking: active app, app switching, time-in-app, sessions, idle/active periods, session start/end, app categories, optional authorized project context.
- [ ] **Never capture by default**: passwords, raw keystrokes, clipboard, screenshots, private messages, sensitive doc contents.
- [ ] Local SQLite: activity events, sessions, daily totals, preferences, excluded apps, tracking consent, generated summaries, sync state. Schema migrations, reliable writes, dedupe, retention config, deletion, restart recovery.
- [ ] Tracking pause/resume and per-app exclusion rules must be real controls, not cosmetic.
- [ ] If the OS restricts activity collection, report the limitation — never bypass OS security restrictions.

---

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
- No bypassing OS permissions; no collecting sensitive data without consent.
- No exposed credentials/tokens; no destructive git commands; no direct pushes to `main`.
- Don't mark untested functionality as complete in status reports.

---

## 8. Execution order (reference)

1. Repo audit (Section 2 above)
2. Native desktop pet + window behavior
3. Pet interaction + visual states
4. Native activity tracking
5. Local SQLite persistence
6. FastAPI backend completion
7. AI conversations, feedback, daily summaries
8. Durable task execution
9. Gmail/Calendar/meeting-assistant integration
10. Settings, customization, privacy controls
11. Full frontend/backend integration
12. Testing (automated + native desktop)
13. Packaging (signed/notarized DMG) + documentation
14. Final verification against acceptance criteria (Section 25 of Revised plan)
