# Sprint 4 Track A Google consent, memory and history
Agent: @engineer  ·  Date: 2026-12-25 00:50 PKT

## Done
- Removed legacy bearer storage. Reload requires re-entry. The native Keychain stub fails closed and the browser requires session-only consent.
- Added separate read-only Calendar and Gmail cards, system browser handoff, original-account retry and calendar-only acceptance. The latter stays partial and moves to History locally.
- Added explicit memory CRUD, confirmation, stale-list filtering, redacted JSON downloads and confirmed history deletion. Draft edits stay session-local.
- Typecheck, production build, 17 contract and 48 desktop tests passed. npm audit found zero vulnerabilities.
- Chromium under the production CSP passed storage checks, real synthetic worker restart with re-entry and Last-Event-ID 3, redacted download and partial acceptance. New API routes used mocks.
- Security and UI re-reviews passed after OAuth client pinning, grant fencing and deletion race fixes.

## Found
- Main 5af8d06 lacks the new routes. CORS needs PATCH and DELETE. The requested singular /v1/memory differs from PRD section 20.
- Proposed connections GET returns items. POST takes service, account, scope and optional job_id and returns authorization_id and authorization_url. DELETE targets the grant ID.
- Pin VITE_GOOGLE_CLIENT_ID to the public client and register the exact API origin plus /v1/connections/callback. Track B owns PKCE, state, account checks and revocation.
- Memory GET returns items. POST and PATCH use kind and value. DELETE targets the memory or job ID. See apps/desktop/src/workspace.ts for provisional shapes.
- Synthetic retry cannot restore a revoked grant. There is no server command to accept narrower scope, draft write endpoint or verified purge receipt.

## Next
- @qa-tester: Test live consent, cross-device deletion and recovery after Track B integration. Complete Apple silicon, VoiceOver and native download checks.
- @engineer: Implement Keychain before real accounts. Agree on the calendar-only revision, memory retention and temporary-mode contract with Track B.
