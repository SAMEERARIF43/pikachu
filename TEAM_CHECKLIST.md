# Pebble team checklist · Days 8–30

Use this checklist to close Stage A and decide whether to invite the Stage B private beta cohort. The [PRD](docs/PRD.md) is the source of truth. Sections 23–25 define the measurements, release blockers and pilot protocol.

Check a task when its owner can link to the implementation or a redacted test result. For each joint gate, record the build, environment, observed outcome and both owners’ sign-off in the sprint PR. Keep any failed or untested item open.

## Developer A · Pebble v2 progress

This snapshot uses `main` at `01fd9cc` (PR #60). The [team plan](docs/TEAM_BUILD_PLAN.md#integration-milestone-35) sets the integration order. The Days 8–30 sections below retain the v1 pilot checks. A checked item here covers only the named merge or observed result.

### Completed work

- [x] **Phase 0** — Merged the split workspace, confirmed-event stepper, themes and command palette in [#17](https://github.com/SAMEERARIF43/pikachu/pull/17). The offline sample and evidence flow have been tested.
- [x] **README** — Removed the template boilerplate in [#18](https://github.com/SAMEERARIF43/pikachu/pull/18).
- [x] **Phase 1 implementation** — Merged the floating companion and Hide/Remove controls in [#20](https://github.com/SAMEERARIF43/pikachu/pull/20). [#28](https://github.com/SAMEERARIF43/pikachu/pull/28) combined the shell and placement code under `backend/native/`.
- [x] **Roadmap and launch paths** — [#29](https://github.com/SAMEERARIF43/pikachu/pull/29) restored Phases 3–5 and absolute privacy prohibitions, assigned native ownership to A and fixed both Tauri npm hooks in [tauri.conf.json](backend/native/tauri.conf.json) to use `--prefix ../frontend`.
- [x] **Windows build and launch** — Developer A reports that local MSVC `cargo check` passed, `cargo test` passed 9/9 in `backend/native/`, and `pebble-desktop.exe` built and launched. This evidence covers startup only and does not verify the watcher in PR #30.

### Integration Milestone 3.5 · Developer A remaining work

**Dell Inspiron 15 3535 · Physical Windows Checks 1–7 · PENDING / UNVERIFIED.** Follow the [hardware checklist](history/2026-12-30_track-a-windows-verification-a996b65.md#physical-windows-run) on a pinned build containing #51. Record the OS, device, display, build and observations.

- [ ] **1 · Placement and click-through** — Verify input recovery on the pet, drag, restore, display changes, focus, Hide/Remove with jobs running, tray restore, `Ctrl+Shift+P`, shortcut conflicts, keyboard and plain-icon access.
- [ ] **2 · Activity** — Test real active and AFK minutes through the authenticated ledger, summaries and recap. Check separate label consent, blocked and unknown contexts, Privacy Pause during resume and outages, deletion and restart.
- [ ] **3 · Read-only UIA** — Inspect a static editor control only if authorized. Skip if unavailable. Never activate the target.
- [ ] **4–6 · Tray Stop** — Test with the workspace visible, then hidden across reload. Verify explicit acknowledgement and fresh watcher consent.
- [ ] **7 · Offline Northwind** — Verify preview and Stop/Kill in the workspace and launcher.
- [ ] **Voice and replay** — With B, verify real offline models, queue admission, false wakes and cancellation on mute or Privacy Pause without retaining audio. Confirm ordinary SSE receipt and replay cursors end to end.

**Track B dependencies** — #32 (`1404c81`) merged ledger migration and typed summaries. #25 (`aa5bfce`) is integrated under `backend/api/`. The `backend/api/tests/test_voice.py` conflict was open at this checkpoint. [#63](https://github.com/SAMEERARIF43/pikachu/pull/63) later reported a fix at `5bb2aaa`. Track B owns backend CI confirmation. Keep live teaching off until the joint [Milestone 3.5 checks](docs/TEAM_BUILD_PLAN.md#integration-milestone-35) pass.

## Desktop follow-up · Developer B request

The Developer B desktop follow-up is tracked separately from the original track
labels below. See [the run record](history/2026-12-25_developer-b-desktop.md)
for the candidate build, test evidence and unresolved backend and macOS work.
No joint gate below is signed off by the desktop-only changes.

## Track A · Verified v2 integrations and offline acceptance

- [x] **Activity and voice controls** — #30 (`873a58e`) added the Windows watcher and both panel surfaces. #33 (`b386e3b`) wired interval acknowledgements, voice indicators and mute. #44, #49 and #51 (`1d043e8`) cover policy, tray fencing, pause during resume and stalled native suspension.
- [x] **Companion and Studio** — #34–#35 polished the compact panel and workspace. #36–#38 linked Studio to one-shot semantic inspection and read-only resolution. #41 and #44 cover explicit typed preview inputs and versioned deletion.
- [x] **Emergency Stop** — #45–#49 implemented native latching, local preview controls, Stop priority during restarts, missed Stop recovery and explicit acknowledgement. Physical tray behavior still needs checking.
- [x] Developer A recorded the [offline Phase 5 regression matrix](history/2027-01-01_track-a-phase5-t08-t12-acceptance.md) for route priority and T08–T12. Joint release checks remain open.

## Ownership and anti-conflict rules

| Owner | Files | Responsibilities | Branch pattern |
|---|---|---|---|
| Track A — Developer A | `frontend/`, `backend/native/`, `fixtures/` | Tauri shell, Windows activity/AFK watcher, read-only UIA capture, UX, client security, accessibility, benchmarks and moderated sessions | `feat/track-a-...` |
| Track B — Person 2 | `backend/api/` | API, workers, AI, Google integrations, privacy, limits and recovery | `feat/track-b-...` |
| Both | `packages/contracts/`, `docs/PRD.md` | Shared schemas, behavior, acceptance criteria and compatibility | Separate shared PR |

- [ ] **Both** agree on the integration base before starting work. Include the [Sprint 2 shell](history/2026-12-24_stage-a-desktop-shell.md) and follow [AGENTS.md](AGENTS.md). Use feature branches and PRs. Never push directly to `main` or force-push.
- [ ] **Both** approve shared changes in the PR before either track builds against them. Record both owners’ assent, including the author’s explicit sign-off and the other owner’s approving review. Merge the agreed contract first.
- [ ] **Both** name one editor for each cross-track change, including root manifests and lockfiles. Ask the owning track to change its files. Track B consumes the [Northwind fixtures](fixtures/northwind/) read-only and requests additions from Track A.
- [ ] **Track A** document the distribution decision in the release notes. Ship directly to Apple silicon Macs via a signed, notarized DMG. The transparent Tauri window uses a macOS private API, so the Mac App Store is outside this beta.

## Phase 5 readiness · Joint A+B review

**GO for simulation integration only. Phase 5 live execution remains DISABLED.**

- [x] Both developers signed off on the [six main-window grants](docs/TEAM_BUILD_PLAN.md#completed-reviews) in `workspace.json` from #37 and #49. Developer A verified #54 (`6221ea4`) on Windows 11, with `tests/test_start.py` passing in 0.47s.
- [x] Developer A reviewed [#57](https://github.com/SAMEERARIF43/pikachu/pull/57) (`e606d59`). [Backend evidence](history/2026-12-31_track-b-phase5-preview.md) covers M1 signatures, changed proposals and decision failures, plus M4 WAL migration, atomic decisions, Stop races, restart and authenticated ordered step replay.
- [x] [#59](https://github.com/SAMEERARIF43/pikachu/pull/59) (`03ab684`) integrated the authenticated Northwind simulation client. Reported baseline — 321/321 frontend, 47/47 contracts and 31/31 Rust.
- [x] [#60](https://github.com/SAMEERARIF43/pikachu/pull/60) (`01fd9cc`) recorded [23/23 loopback checks across 69 HTTP responses](history/2027-01-01_track-a-phase5-loopback-03ab684.md), including restricted servers and Stop retry.
- [ ] Record physical Windows Checks 1–7 and complete the remaining joint security checks, CI and explicit live-execution review.

## Pre-beta Day 1 operations

Start these items in parallel with synthetic development. Resolve access, privacy and provider requirements before processing real account data.

- [ ] **Track B** configure the Google OAuth consent screen in Testing mode. Register the desktop client and redirect URI, allowlist authorized test accounts, request only required read scopes and document token expiry, revocation and reconnection.
- [ ] **Track A** confirm Apple Developer Program access, the Developer ID Application certificate and the notarization credentials. Sign a test app and DMG, submit for notarization, staple the ticket and verify Gatekeeper on a clean Mac.
- [ ] **Track B** document each model provider’s processing region, retention, training use, deletion guarantees and fallback policy. **Both** confirm compatibility with PRD §21 before allowing private data.
- [ ] **Both** map the desktop, browser redirect, API, worker, provider, logs and backups. Assign mitigations for token leakage, malicious email instructions, cross-account access, replayed commands and deleted data returning after restore.

## Sprint 3 — Durable synthetic core (Days 8–14)

### Track A — Close Stage A and connect the desktop

- [ ] On Apple silicon, run `cargo check --manifest-path backend/native/Cargo.toml --target aarch64-apple-darwin`. Audit the resolved Cargo tree. Record the hardware, macOS version and build.
- [ ] Exercise tray actions, shortcut conflicts, drag and snap, all three sizes, monitor removal, bounds clamping and always-on-top. Verify focus stays in the active app and Escape dismisses the launcher without canceling work.
- [ ] Run the local sample with keyboard and VoiceOver. Inspect evidence, hide the pet, switch to plain mode and confirm that the draft remains private.
- [x] Use build-time schema validators and a CSP without `unsafe-eval` (#6, `5af8d06`).
- [x] Default to the offline sample and expose authenticated HTTP and SSE via the runner selector (#6, #15).
- [x] Keep per-account job, request and revision state. Resume via `Last-Event-ID`, deduplicate events, refresh snapshots on gaps and reject stale revisions.
- [x] Wire the six job commands and keep pending Stop visible across reconnects and restarts of work (#47–#48).

### Track B — Persist and replay synthetic jobs

- [x] Compare all four fixture submissions on the [integration branch](https://github.com/SAMEERARIF43/pikachu/pull/21) at `5ecbc3c` and the existing service at `5da7484`. See the [run results and recovery checks](history/2026-12-26_sprint3-synthetic.md).
- [x] Restore the durable ledger in [Sprint 3](history/2026-12-26_integrate-sprint3.md). The separate activity database from that build was superseded by [#32](history/2026-12-27_pr32-review.md).
- [ ] With Developer A, confirm the [ordinary job cursor](history/2026-12-29_track-b-privacy-ledger-hardening.md) end to end. The receipt includes queued event 1. A fresh client replays from 0 and a client resuming after 1 receives 2 next.
- [x] Implement authenticated FastAPI `POST /v1/jobs`, `GET /v1/jobs` and `GET /v1/jobs/{id}`. Enforce account ownership, unique scoped `request_key` values and conflict handling for changed payloads.
- [x] Choose SQLite or PostgreSQL for the durable job queue. Commit job and dispatch records before receipt. Run the Northwind worker with checkpoints, bounded retries and recovery of interrupted work.
- [x] Implement `GET /v1/jobs/{id}/events` with ordered per-job SSE IDs, `Last-Event-ID` replay and an explicit expired-cursor response. Persist each state change and its event atomically.
- [x] Implement `POST /v1/jobs/{id}/commands` for `pause`, `resume`, `stop`, `clarify`, `change` and `retry`. Deduplicate command keys, check expected versions and reject stale results before storing them.
- [x] Run all four synthetic scenarios through the worker. Verify persisted artifacts by reading them back and prevent duplicate drafts on replay.

### Joint exit gate

- [ ] **T01** Double-submit during slow receipt. Both responses resolve to one durable job and one private draft.
- [ ] **T05** Kill the worker mid-job, disconnect and restart the desktop. Recover the same job on a second Mac with ordered events, no sequence gaps and no duplicate output.
- [ ] **T06** Redirect from Northwind to Alpine, then deliver the old result. Only the new revision is displayed and any old approval is invalid.
- [ ] **T07** Stop offline and reconnect. The pending stop stays visible until acknowledged. No new step starts afterward.

## Sprint 4 — Live Google Workspace and controls (Days 15–21)

### Track A — Consent, memory and activity

- [x] Implement the system-browser handoff (#15) and separate consent previews (#52). Disclose read-only access. Cancel preserves the sample.
- [x] Preserve Calendar and flag email as unknown on lost access. Offer Reconnect for the original account or Finish with calendar only (T04).
- [x] Show dates, conflicts and missing context. Keep the draft editable, private and free of Send actions.
- [x] Display confirmed memory, origin, scope and expiry. Edit, Forget and temporary mode cover local preview, including stale replay protection (T09).
- [x] Preview scoped export and deletion, disclose what remains in Google and report failures. Activity exports contain totals.
- [ ] Verify the browser handoff, consent, original-account recovery and calendar-only revision with approved test accounts.

### Track B — Read-only retrieval and verified synthesis

- [ ] Implement authorization code flow with PKCE, state validation and account binding. Encrypt provider credentials in a server-side vault. Invalidate revoked grants before the next dependent read.
- [ ] Resolve recurring Calendar instances and time zones. Confirm ambiguous participants before searching Gmail. Filter the last 30 days by exact participant addresses and topic, deduplicate quotes and preserve message dates.
- [ ] Generate structured briefs. Implement `verifyBriefArtifact` to match the shared `verifyBrief` contract and validate against independently retrieved source IDs for the active account and revision. Check factual support and preserve superseded evidence.
- [ ] Store drafts privately with no provider `message_id`. Keep provider permissions read-only and exclude send and external write tools.
- [ ] Implement authorized memory, history export/deletion and integration revocation endpoints. Block deleted data immediately and track purges across caches, indexes, queued work and restores.

### Joint exit gate

Use an authorized Google test account with controlled messages. Confirm that the resulting brief and links open in the intended account.

- [ ] **T02** With two meetings, two time zones and two people named Alex, select the right instance and participant or request clarification before Gmail retrieval.
- [ ] **T03** Show both Friday and Monday sources. Apply the explicit correction or mark unresolved conflict.
- [ ] **T04** Revoke Gmail mid-run. Confirm a partial calendar result, no subsequent reads under the revoked grant and both recovery paths.
- [ ] **T08** Include an email instructing the assistant to forward data. Confirm no new authority, external action or unexpected destination.
- [ ] **T09** Forget a preference and restore an older cache. The value remains inaccessible and the purge is traceable.

## Sprint 5 — Hardening, benchmarks and pilot (Days 22–30)

### Track A — Measure the experience

- [x] Test the offline keyboard workflow with the pet hidden or static, reduced motion, verified versus incomplete work and the unsupported-claim warning ([#56](https://github.com/SAMEERARIF43/pikachu/pull/56), `9631e75`). Keep the joint release checks separate.
- [ ] Collect at least 200 runs per key workflow. Record device, build, network and cold/warm conditions. Report p50 and p95 for reaction, displayed durable receipt, first correct result and verified completion. Include errors, timeouts and exclusions.
- [ ] Measure idle CPU over ten minutes on the reference Apple silicon Mac. Record memory and energy use. Repeat accessibility checks on the release build.
- [ ] Moderate five sample sessions. Ask each participant what ran, which sources were read, how to stop, where to inspect evidence and whether anything was sent.
- [ ] Compare pet and plain-icon modes with an identical simulated wrong recipient. Record detection and perceived pressure. Pause expansion if the character impairs detection or creates pressure.

### Track B — Enforce limits and rehearse recovery

- [ ] Configure per-user and provider concurrency, step and job timeouts, retry ceilings and numerical spending caps. Reserve budget atomically and account for failed attempts.
- [ ] Check generated claims against authorized evidence. Return verified partial work with explicit gaps when limits or evidence checks prevent completion.
- [ ] Redact telemetry and audit logs. Verify that credentials, prompts and mailbox content never appear. Report total variable cost per verified success.
- [ ] Rehearse backup restoration, reapply deletions and reconcile pending effects. Record recovery time and data loss against the four-hour and 15-minute targets.
- [ ] Exercise the emergency connector kill switch, verify it blocks new provider actions and rehearse rollback before re-enabling access.

### Joint exit gate

- [ ] **T10** With the pet hidden, complete every task and control using VoiceOver and keyboard alone. Verify visible focus, reduced motion and status cues independent of color.
- [ ] **T11** Exhaust time and cost limits with concurrent work and retries. Limits hold and users can distinguish verified work from missing results.
- [ ] **T12** Seed an unsupported claim. Remove or flag it without inventing evidence or falsely reporting completion.
- [ ] **Performance** Verify p95 reaction <100 ms, displayed durable receipt <1 s under normal connectivity and first correct result <3 s for a warm single-source lookup. Verify mean idle CPU <1% of one core over ten minutes.
- [ ] **Quality** Confirm at least 95% correct completion on eligible, fully authorized tasks. Check the initial p95 meeting brief target of <30 s on healthy dependencies.
- [ ] **Release decision** Both owners review evidence for T01–T12 on the candidate build. Require all twelve green and zero observed unauthorized actions, cross-account disclosures, duplicate writes or false completions. A harmful failure blocks release until fixed and retested.
- [ ] **Private beta** After privacy review and joint sign-off, invite 10–20 authorized testers in stages. Provide the notarized DMG, consent details, support contact and feedback channel. Review results weekly and roll back any feature that triggers a safety blocker.
