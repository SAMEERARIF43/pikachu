# Sprint 4 Track B Google Workspace and persistence
Agent: @engineer  ·  Date: 2026-12-25 19:40 PKT

## Done
- Implemented exact-scope Google PKCE consent, session-bound one-use state, encrypted refresh tokens, and isolated read-only checkpoints.
- Added memory CRUD, persistent private draft edits, job deletion and expanded desktop CORS. Retained ordered SSE and synthetic execution.
- Verified with 31 pytest cases and Ruff using the updated uv lock. The suite used mocked provider responses. Static security review findings on logs, grant fencing and OAuth exceptions were addressed.

## Found
- Calendar account attestation requires an owned primary calendar with a self-organized test event. Local disconnect drops the backend credential. Google-side revocation is performed through the provider.
- The frozen desktop retains fixture-only job submission and source verification, local draft editing and local Calendar-only acceptance. The live route payloads and additional backend key are in the API README.

## Next
- @qa-tester: Exercise consent and upstream revocation with disposable Google Testing accounts. Verify live desktop adapters once their dependencies are unfrozen.
