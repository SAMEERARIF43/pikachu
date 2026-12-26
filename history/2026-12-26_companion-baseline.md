# Desktop companion baseline and implementation checklist
Agent: @engineer · Date: 2026-12-26 07:40 PKT

## Done
- [x] Audited the working tree on `refactor/frontend-backend-separation` at `13f2170`. The outer gitlink records `0aead81`. The nested index has 74 existing moves plus unstaged refactor edits and three pre-existing untracked paths. Developer B's `a855b1d` is already an ancestor of HEAD.
- [x] Reviewed the existing plan, PRD, ownership checklist, native shell, React runner, API, contracts, four Northwind fixtures and verification scripts. The implementation plan's statements about missing windows and API routes are stale.
- [x] Ran `npm run typecheck`, `npm run build` and `NODE_OPTIONS=--no-experimental-webstorage npm test` from the nested root on Node 26.15.1 / npm 11.21.3. All passed, including both contract test files and 91 frontend tests across 13 files.
- [x] Attempted `npm run desktop` and `npm run desktop:build` on Linux x86_64. Both exited 1 at Cargo metadata. Cargo is unavailable and pkg-config cannot find WebKitGTK 4.1. No native window or installer was verified.
- [x] Attempted `python3 -m pytest -q` in `backend/api`. Python 3.14.4 lacks pytest and the service dependencies. All 16 Python source and test files passed syntax parsing. API behavior was not exercised.

## Found
- The requested revised plan is absent from the working tree and the nested repository's local history. The existing plan still sequences meeting preparation first. The team checklist assigns the PRD and contract changes jointly. The moved native directory has no explicit current owner in the ownership table.
- **A · Desktop.** React and Tauri already implement pet selection, drag, size, always-on-top, tray and bounds clamping. Startup opens a 920 × 676 panel. The pet waits for onboarding. Right-side placement, coordinate persistence and native restart verification remain open.
- **B, C, F · Tracking, summaries and privacy.** No native collector, idle sampler, consent-gated activity database or measured daily summary was found. The existing backend SQLite job ledger serves a different purpose. These scenarios cannot yet run.
- **D, E · Tasks and meetings.** The browser suite exercises the sample and API client against test doubles. The API has jobs, revision checks, replay, worker recovery logic, private drafts and Google grants. The desktop API runner submits synthetic work and verifies fixture evidence. Live retrieval, process recovery and native interaction require separate verification.
- **G · Offline.** The bundled Northwind simulation runs through frontend tests. Local activity continuity and reconnection with a real backend remain unverified.

## Next
- [ ] @engineer and owners: identify the authoritative revised plan, agree on the refactored base and identify editors for native and shared work.
- [ ] Desktop: implement pet-first launch and compact interaction, then verify position, focus, tray, drag and restart on Linux. Preserve the existing meeting and appearance flows.
- [ ] Native: add explicit consent and platform capability reporting, session and idle collection, then migrated local SQLite, retention, deletion and restart tests.
- [ ] API and desktop: integrate authorized aggregates, summaries, contextual replies, feedback and privacy settings. Exercise durable jobs and Google capabilities through the client using synthetic data first.
- [ ] QA: run scenarios A–G across native, webview and service. Check idle time, exclusions, cancellations, stale events, offline recovery and unauthorized transmission before marking gates complete.
- [ ] Release owners: verify Linux packaging and clean installation, then complete separate Apple silicon QA, signing and notarization gates.
