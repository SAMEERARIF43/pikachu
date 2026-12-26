# Desktop pet implementation plan

**Note:** `docs/REVISED_IMPLEMENTATION_PLAN.md` is now authoritative for the AI Desktop Pet direction
(12-hour / 24-hour rolling activity summaries, consent-gated local activity tracking, and the desktop
pet companion). This file is retained for historical context and existing meeting-assistant behavior;
where it conflicts with the revised plan, the revised plan takes precedence.

Reviewed 2026-12-24 against the [product requirements](PRD.md), especially sections 02, 03 and 17–25. The PRD defines scope. The day ranges below are planning estimates. Advance when the exit checks pass.

**First milestone** — On a clean installation, a user can run the Northwind meeting sample offline, inspect the sources, see a private draft and close the app without signing in or sending anything.

## Technology review

| Layer | Repository evidence | Recommendation |
| --- | --- | --- |
| Contracts | [TypeBox and Ajv](../packages/contracts/package.json), TypeScript, generated Draft 7 schema and four [fixtures](../fixtures/northwind) are implemented. | Keep this as the shared data definition. Validate Python and TypeScript against the same examples. Check event order and source ownership separately from schema validation. |
| Desktop | [React 19, Vite 7](../frontend/package.json) and [Tauri 2 with Rust](../backend/native/Cargo.toml) are declared. No runnable window exists. | Keep React for panels and Rust for native controls. Test transparency, focus and keyboard access on the target OS before investing in animation. Start with a static icon. Evaluate Rive once states work. |
| Local state | Persistence is proposed. | Use SQLite for preferences and replay positions when resume is introduced. On macOS use Keychain for session credentials. Keep email content out of local settings. |
| API | [Python 3.12+ and FastAPI](../backend/api/pyproject.toml) are declared. No routes or database exist. | Keep one backend codebase. Introduce Pydantic, SQLAlchemy, Alembic and PostgreSQL with durable jobs. Use REST for commands and server-sent events for updates. |
| Execution and AI | Workers, providers and connectors are proposed. | Evaluate Temporal Cloud with a Python worker on synthetic jobs. Prove recovery before live access. Compare model adapters against the fixtures before choosing a provider. |

**Build gap** — The [root TypeScript configuration](../tsconfig.json) covers contracts only. Add desktop type checking and build checks when the UI lands. Review and lock Rust and Python dependencies at first build. Keep the existing npm lockfile in sync.

## 1. Preserve the baseline · Days 1–3 · Complete

- [x] Define shared records, job events, timing and source checks.
- [x] Cover standard, ambiguous, revoked-access and changed-intent scenarios.
- [x] Run the contract suite. From the project root use Node 24 and npm 11 as documented, then run `npm ci` and `npm test`.

After a contract change, run `npm run schema` and review the generated schema diff. Passing these tests establishes data behavior only.

## 2. Build the offline desktop sample · Days 4–7 · Next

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

## 3. Prove durable execution · Days 8–14

- **Backend** — Add authenticated synthetic job submission, status, revision, cancellation and replay endpoints in `backend/api`. Persist unique request keys, revisions, ordered events and source references. Enforce account ownership on every read.
- **Worker** — Add bounded retries, deadlines and cancellation checks. Verify generated claims against independently retrieved evidence before publishing results.
- **Desktop** — Feed streamed events into the same reducer. Save the last accepted sequence and recover missing events on reconnect.

**Exit check** — Submit twice with the same key, interrupt a worker and restart the client. Recover one job with one result. Repeat with cancellation and a changed request. Reject stale output and cross-account access.

## 4. Connect a test account · Days 15–21

Begin consent, signing, provider data review and threat modeling in parallel with prototype work. Stay on synthetic data until the live-data checks in PRD section 21 pass.

- **Integrations** — Separate sign-in from Google consent. Request read-only Calendar and Gmail access. Match attendees and account before retrieving the minimum relevant messages.
- **Applied AI** — Generate structured claims and private in-app drafts. Reject unsupported citations, flag conflicting dates and show missing evidence. Keep sending disabled.
- **Security and QA** — Test revocation during retrieval, account switching, deletion, retention and redacted logging.

**Exit check** — Repeat the sample cases with approved test accounts. Confirm every citation opens the correct authorized record and no message or provider draft was created.

## 5. Decide whether to pilot · Days 22–30

Run the PRD section 24 scenarios. Measure time to feedback, durable receipt, first evidence and completion separately. Record cost per successful brief, citation errors, recovery failures and user feedback. Test signed installation and rollback on the agreed hardware.

**Release owner** — Record pass or fail against the PRD targets, unresolved limitations, spending limits, incident owner and rollback results before inviting users. Defer voice, mobile, autonomous writes and extra characters until the core workflow passes.
