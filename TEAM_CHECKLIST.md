Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
# Pebble team checklist · Days 8–30

Use this checklist to close Stage A and decide whether to invite the Stage B private beta cohort. The [PRD](docs/PRD.md) is the source of truth. Sections 23–25 define the measurements, release blockers and pilot protocol.

Check a task when its owner can link to the implementation or a redacted test result. For each joint gate, record the build, environment, observed outcome and both owners’ sign-off in the sprint PR. Keep any failed or untested item open.

## Developer A · Pebble v2 progress

This snapshot uses `main` at `595c9ec`. The [team plan](docs/TEAM_BUILD_PLAN.md#integration-milestone-35) sets the integration order. The Days 8–30 sections below retain the v1 pilot checks. A checked item here covers only the named merge or observed result.

### Completed work

- [x] **Phase 0** — Merged the split workspace, confirmed-event stepper, themes and command palette in [#17](https://github.com/SAMEERARIF43/pikachu/pull/17). The offline sample and evidence flow have been tested.
- [x] **README** — Removed the template boilerplate in [#18](https://github.com/SAMEERARIF43/pikachu/pull/18).
- [x] **Phase 1 implementation** — Merged the floating companion and Hide/Remove controls in [#20](https://github.com/SAMEERARIF43/pikachu/pull/20). [#28](https://github.com/SAMEERARIF43/pikachu/pull/28) combined the shell and placement code under `backend/native/`.
- [x] **Roadmap and launch paths** — [#29](https://github.com/SAMEERARIF43/pikachu/pull/29) restored Phases 3–5 and absolute privacy prohibitions, assigned native ownership to A and fixed both Tauri npm hooks in [tauri.conf.json](backend/native/tauri.conf.json) to use `--prefix ../frontend`.
- [x] **Windows build and launch** — Developer A reports that local MSVC `cargo check` passed, `cargo test` passed 9/9 in `backend/native/`, and `pebble-desktop.exe` built and launched. This evidence covers startup only and does not verify the watcher in PR #30.

### Integration Milestone 3.5 · Developer A remaining work

- [ ] **Phase 1 hardware checks** — Test transparent click-through and input recovery over the pet, drag and restore across relaunch and display changes, focus, instant Hide/Remove with jobs running, tray restore, `Ctrl+Shift+P` and shortcut conflicts. Check keyboard and plain-icon access. Record the device, OS, build and results.
- [ ] **Phase 2 integration** — The activity API merged in [#22](https://github.com/SAMEERARIF43/pikachu/pull/22). The Windows watcher and workspace/compact controls are implemented in open [#30](https://github.com/SAMEERARIF43/pikachu/pull/30). Verify native permissions with B, then test the authenticated flow on Windows from permitted active/AFK minutes to 12h/24h summaries and the daily recap. Check separate label consent, blocked and unknown contexts, immediate Privacy Pause during outages, deletion and restart without stale records.
- [ ] **Phase 3 integration** — The offline voice pipeline merged in [#23](https://github.com/SAMEERARIF43/pikachu/pull/23). Wire listening and processing indicators and instant mic mute. Once B provisions local models, test offline queue admission, false wakes and cancellation during mute or Privacy Pause with no retained audio.

**Open dependencies owned by Developer B** — Consolidate the authenticated SQLite WAL ledger, migrate or retire the legacy activity database, type the summary contract, lock the initial SSE receipt and replay cursor semantics with A, and rebase [#25](https://github.com/SAMEERARIF43/pikachu/pull/25) for Phase 4. Both owners review shared contracts and native capabilities. Keep live demonstration recording off until the joint Milestone 3.5 checks pass.

## Desktop follow-up · Developer B request

The Developer B desktop follow-up is tracked separately from the original track
labels below. See [the run record](history/2026-12-25_developer-b-desktop.md)
for the candidate build, test evidence and unresolved backend and macOS work.
No joint gate below is signed off by the desktop-only changes.

## Ownership and anti-conflict rules

| Owner | Files | Responsibilities | Branch pattern |
|---|---|---|---|
| Track A — Developer A | `frontend/`, `backend/native/`, `fixtures/` | Tauri shell, Windows activity/AFK watcher, future UIA recorder, UX, client security, accessibility, benchmarks and moderated sessions | `feat/track-a-...` |
| Track B — Person 2 | `backend/api/` | API, workers, AI, Google integrations, privacy, limits and recovery | `feat/track-b-...` |
| Both | `packages/contracts/`, `docs/PRD.md` | Shared schemas, behavior, acceptance criteria and compatibility | Separate shared PR |

- [ ] **Both** agree on the integration base before starting work. Include the [Sprint 2 shell](history/2026-12-24_stage-a-desktop-shell.md) and follow [AGENTS.md](AGENTS.md). Use feature branches and PRs. Never push directly to `main` or force-push.
- [ ] **Both** approve shared changes in the PR before either track builds against them. Record both owners’ assent, including the author’s explicit sign-off and the other owner’s approving review. Merge the agreed contract first.
- [ ] **Both** name one editor for each cross-track change, including root manifests and lockfiles. Ask the owning track to change its files. Track B consumes the [Northwind fixtures](fixtures/northwind/) read-only and requests additions from Track A.
- [ ] **Track A** document the distribution decision in the release notes. Ship directly to Apple silicon Macs via a signed, notarized DMG. The transparent Tauri window uses a macOS private API, so the Mac App Store is outside this beta.

## Phase 5 readiness · Developer B

[Verification record](history/2026-12-31_track-b-phase5-preview.md) for the Northwind simulation on the review branch. **Live execution stays disabled.**

- [x] Verify the existing [Developer B capability sign-off](https://github.com/SAMEERARIF43/pikachu/pull/49#issuecomment-8231016287) and the [Windows Bash startup test](https://github.com/SAMEERARIF43/pikachu/actions/runs/52815834420/job/163488886941).
- [x] Verify M1 signatures against shared vectors, changed proposals and decision failures.
- [x] Verify M4 WAL migration, atomic decisions, Stop races, restart and authenticated ordered step replay.
- [ ] Obtain Developer A's independent sign-off and all seven physical Windows results.
- [ ] Complete desktop and backend integration, independent operator checks, PR review, CI and explicit team authorization.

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
- [ ] Replace runtime schema compilation with build-time validators generated from approved schemas. Remove `unsafe-eval` from the desktop CSP and verify valid and invalid fixtures under the stricter policy.
- [ ] Keep the offline sample as the default. Put authenticated HTTP and server-sent events (SSE) behind a visible local/live toggle. In this sprint the live API uses synthetic data only.
- [ ] Persist the job ID, request key, revision and last applied sequence per account. Reconnect with `Last-Event-ID`, ignore duplicates, reload the snapshot on a gap or expired cursor and reject stale revisions.
- [ ] Wire all six commands and show pending actions until acknowledged. Keep a stop requested offline visible across reconnects.

### Track B — Persist and replay synthetic jobs

- [x] Compare all four fixture submissions on the [integration branch](https://github.com/SAMEERARIF43/pikachu/pull/21) at `5ecbc3c` and the existing service at `5da7484`. See the [run results and recovery checks](history/2026-12-26_sprint3-synthetic.md).
- [x] Restore the durable ledger and preserve the separate local activity database. [Integration evidence](history/2026-12-26_integrate-sprint3.md).
- [ ] Confirm the initial cursor behavior with Developer A. The existing service commits the queued event at sequence 1. The Sprint 3 request expects 0 on the receipt.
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

- [ ] Open the system browser for sign-in. Show the account and separate Calendar and Gmail consent screens, actual scope reach and a cancel path that preserves the local sample.
- [ ] On lost Gmail access, preserve the calendar result and mark email commitments unknown. Offer **Reconnect** for the original account and **Finish with calendar only** as a new revision.
- [ ] Show source dates, conflicts, missing context and the private draft badge. Keep the draft editable and never offer a send action.
- [ ] Build the memory dashboard with confirmed values, origin, scope, expiry, edit, Forget and temporary mode. Remove forgotten values from local caches.
- [ ] Add scoped Activity history export and deletion with a preview explaining what remains in Google. Show deletion status and recovery instructions.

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
