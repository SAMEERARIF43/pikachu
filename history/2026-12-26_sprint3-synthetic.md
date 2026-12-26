# Sprint 3 synthetic worker verification
Agent: @Codex (Developer B)  ·  Date: 2026-12-26 22:20 PKT

## Done
- Tested the integration base `5ecbc3c` and compared it with `main` at `5da7484` in separate directories. The original checkout has unresolved conflicts.
- Used Linux x86_64, Python 3.14.4, pytest 9.2.0, FastAPI 0.168.5, Uvicorn 0.58.0, SQLAlchemy 2.0.59 and SQLite 3.46.1. Used loopback HTTP and disposable databases.
- On `5ecbc3c`, 17 contract checks passed, TypeScript passed and 100 frontend tests passed across 16 files with Node 26.15.1, one Vitest worker and a 60-second test timeout. Earlier runs timed out under memory pressure.
- On `5da7484`, all 48 API tests passed on rerun after an initial T05 failure. Also ran the worker as a subprocess with unique request keys, SSE replay from 0, artifact GETs and duplicate submissions.
- Verified contiguous event IDs, unchanged replays, current revisions, shared MeetingBrief and PrivateDraft schemas, 30-day expiry and persisted draft counts on `5da7484`.

| Fixture on 5da7484 | Final state | Version | SSE range | Private drafts |
|---|---|---|---|---|
| standard | completed, Northwind | 1 | 1–6 | 1 |
| ambiguous-meeting | needs_input at 3, then completed after choosing Northwind | 2 | 1–8 | 1 |
| changed-intent | completed, Alpine | 2 | 1–8 | 1 |
| revoked-gmail | partial, calendar only | 1 | 1–5 | 0 |

## Found
- All four fixture tests on `5ecbc3c` failed Job validation. The POST response includes extra fields from `backend/api/src/db.py`. The 27 non-recovery tests produced 2 passes and 25 failures.
- On the same branch T01 and both T07 recovery tests failed. T05 timed out after 45 seconds. Across 31 tests the total was 2 passed, 28 failed and 1 timeout.
- The API factory passes None to a string operation in Database. The worker defaults to ledger.db even when given PEBBLE_DATABASE_URL. Use disposable copies without tracked databases for reproduction.
- Security review found missing scoped uniqueness, serialized writes and independent artifact retrieval receipts. The separate activity app in src.main does not serve the authenticated job API.
- Each initial receipt on `5da7484` returned 202, queued, version 1, last_sequence 1. The queued event was already durable. Last-Event-ID 0 replays it. The requested receipt value 0 remains unmet.
- T01 on `5da7484` held the first response after commit until the second returned. Both 202 responses for double-submit-test resolved to one ID, one job row and one private draft.
- T05 on `5da7484` killed the worker after event 2, restarted the worker and API with a fresh session and replayed 3–6. Full replay contained 1–6 with one brief and draft. No second physical desktop was tested.
- T06 on `5da7484` queued Alpine v2, rejected delayed v1 verification and returned only v2 artifacts. Stale change returned 409. Unsupported approve returned 422. No Stage C approval existed to invalidate.
- T07 on `5da7484` refused the offline connection. After restart the same stop was acknowledged and deduplicated. Only queued, stopping and stopped persisted while another job completed.
- QA review confirmed separate mocked desktop coverage of replay, stale event filtering and visible pending stops. Joint gates remain open pending integrated verification and both owners’ sign-off.

## Next
- @Developer-A and @Developer-B should confirm native ownership before coding. Developer A is proposed because Tauri is already in the desktop scope.
- @Developer-B should reconcile the existing durable ledger with the separate activity database, resolve the initial cursor requirement and rerun the four scenarios and gates on one candidate build.
