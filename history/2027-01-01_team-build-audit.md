# Pebble team build audit
Agent: @Codex with @qa-tester, @security-tester and @auditor  ·  Date: 2027-01-01 20:19 PKT

## Done
- Reviewed the PRD, both implementation plans, team checklists, runbooks, package guides, history, application code and tests. Updated [the team plan](../docs/TEAM_BUILD_PLAN.md#live-status) only, alongside this record. Combined the two committed status blocks and retained unfinished work and owner gates.
- Reviewed local `main` at `2a9c82d` on Ubuntu 26.04.1 LTS with Node 26.15.1, npm 11.21.3, Rust 1.93.1 and Python 3.14.4. The outer gitlink still records `13f2170`. The nested worktree started clean. No fetch, merge, install or live access.
- From the nested root, `npm run typecheck`, `npm run build` and `NODE_OPTIONS=--no-experimental-webstorage npm test` passed. Vite warned about the main chunk size. Five contract files and 276 frontend tests passed. `node --test --test-isolation=none packages/contracts/src/*.test.ts` counted 47 passing cases.
- `cargo test --offline --locked --manifest-path backend/native/Cargo.toml --lib` passed 32 tests. `backend/api/.venv/bin/python -B packages/contracts/vectors/verify.py` verified 24 definitions, four vectors and negative cases.
- In `backend/api`, `.venv/bin/python -B -m pytest -q -p no:cacheprovider --tb=short --show-capture=no` failed collection at [test_voice.py:387](../backend/api/tests/test_voice.py#L387). Ruff check and format could not parse the file. Both `.venv/bin/ruff check --no-cache src tests --exclude test_voice.py` and `.venv/bin/ruff format --check --no-cache src tests --exclude test_voice.py` passed for the rest.
- After sandbox timeouts, `.venv/bin/python -B -m pytest -q -p no:cacheprovider --tb=no --show-capture=no --ignore=tests/test_voice.py` passed 87 tests with local loopback access and one Starlette deprecation warning. A separate temporary copy of the voice test retained both sides and removed only the three marker lines. All 27 simulated tests passed. The tracked test remains unchanged.
- Separated tested components from outstanding integration requirements. Checkboxes changed from 26 checked and 59 open to 39 checked and 62 open. The lists overlap across sprints and milestones, so counts cannot measure overall completion.
- QA and security reviews informed the scope of each check. The auditor passed the corrected Stop retry description and explicit Windows, M1 and M4 requirements. Verified 61 local references and both branch report paths. `git diff --check` passed in both roots. All 15 joint exit items remain open.

### Northwind simulation over loopback

Bundled the [TypeScript Client](../frontend/src/api.ts) in memory with the installed esbuild. Used Node, a synthetic session, FastAPI on an ephemeral loopback port, a temporary SQLite WAL database and the worker's `ready` and `advance` functions. Repeated each submission with the same request key. History contained four distinct jobs.

| Scenario | Replay from 0 | Result |
|---|---|---|
| Standard | 1–6 | Northwind, Friday corrected to Monday, one brief and one private draft |
| Ambiguous | 1–3 | Choice required before Gmail, zero artifacts |
| Revoked Gmail | 1–5 | Partial, calendar evidence only, missing context and no draft |
| Changed intent | 1–8 | Revision 2, Alpine, one brief and one private draft |

All four receipts reported 1. A fresh client replaying after 1 received exactly the suffix starting at 2. Replay after the final cursor was empty. No React, native hardware, live Google, microphone or external actions were involved in this check.

## Found
- [Milestone 3.5](../docs/TEAM_BUILD_PLAN.md#integration-milestone-35) remains open with four of ten groups checked. The default API lacks both a voice factory and a trusted UIA snapshot. Local audio packages are absent. Real offline recognition and the seven physical Windows checks remain unverified.
- The saved `origin/main` at `01fd9cc` has 13 commits absent here. Only local `main` has the Ubuntu launcher commit. The signed Phase 5 simulation and 23/23 loopback report belong to that saved reference. Both references include the voice test conflict. No release gate was signed off.
- The frontend README understates API support. [Workspace routes](../backend/api/src/workspace.py) include connections, memory and deletion. Google retrieval picks the earliest qualifying meeting and matches organizer metadata. The [desktop](../frontend/src/liveBrief.ts) derives allowed evidence IDs from the returned brief. Live ambiguity, independent verification and original source links remain open.

## Next
- @Developer-B should retain both sets of voice tests when resolving the conflict, rerun the full API suite and provision offline recognition. Both owners should agree on retention and verify the same setting on API and worker.
- @Developer-A should record physical Windows results. Both owners should verify watcher-to-recap, privacy, outage, reconnect, replay and microphone-to-queue behavior before closing 3.5. Keep live teaching and execution disabled.
