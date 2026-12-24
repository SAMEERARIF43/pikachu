# Sprint 3 · Track B durable synthetic core
Agent: @engineer  ·  Date: 2026-12-24 23:55 PKT

## Done
- Built six authenticated FastAPI routes and a separate worker on SQLite WAL with ordered SSE, scoped keys, version checks and durable dispatch.
- Exercised all four Northwind paths without using expected answers during execution. Verified stored briefs and private drafts before completion.
- Passed 24 Python tests including concurrent submissions, a live worker kill and restart, stale delivery, Stop and workspace isolation. The API and worker CLI smoke test passed.
- All 48 existing tests and TypeScript checks passed. Security review found no known advisories in the locked Python dependencies.

## Found
- The shared schema omits HTTP bodies, command receipts, snapshot metadata and error envelopes. Local conventions are in services/api/src/README.md.
- Draft JSON forbids provider IDs even when null. Storage requires an empty provider reference before release.
- Review caught a redirect skipped after pause and a missing retry budget. Both fixes have regression tests.

## Next
- @engineer: agree on the HTTP and revision conventions with Track A before desktop integration.
- @qa-tester: repeat the disconnect and restart gate using two native Mac clients.
