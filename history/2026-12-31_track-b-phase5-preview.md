Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
# Developer B · Signed Northwind preview and recovery
Agent: @Codex  ·  Date: 2026-12-31 PKT

## Done

Reviewed the GitHub main archive at `9955e02`. The local nested main at `2fed9f3` predates the Phase 5 contracts and has separate plan edits. PR #54 merged as `6221ea4`. Despite its title, its three files cover line endings, startup test and CI only. The shared schema and vectors in #39 and #42 already specify signing, decision and Stop semantics. There is no backend Phase 5 executor or live-enable flag. The desktop AgentDemo and native acknowledgement remain local simulations and process state respectively.

[Developer B's existing #49 sign-off](https://github.com/SAMEERARIF43/pikachu/pull/49#issuecomment-8231016287) follows the [technical GO](https://github.com/SAMEERARIF43/pikachu/pull/49#issuecomment-8230537884) at merge `a996b65`. Verified `allow-stop-status` and `allow-acknowledge-stop` on main only, companion excluded, Rust label guard before the mutex, one acknowledgement per current generation without resuming capture. [#37](https://github.com/SAMEERARIF43/pikachu/pull/37#pullrequestreview-6533614904) covers `allow-teach-start`, `allow-teach-stop`, `allow-teach-capture` and `allow-resolve-semantic-target`. This is a native window boundary. Authenticated API ownership is checked separately.

## Found

### Implementation and verification map

| Scope | Backend paths under backend/api | Acceptance |
|---|---|---|
| Startup | tests/test_start.py, start.sh (already fixed) | Bash by argument list, missing session exit 1, configured stub exit 0 and both streams redacted |
| M1 | src/approvals.py, tests/test_approvals.py | Existing cryptography dependency, independently pinned public key, shared positive and negative vectors, changed intent and expiry rejected |
| M4 | src/db.py, src/ledger.py, src/agent.py, src/api.py, tests/test_agent.py | Additive WAL tables, one decision, no executable dispatch, Stop dominates later work, scoped ordered SSE on reconnect, rollback and restart |
| Evidence | docs/IMPLEMENTATION_PLAN.md, docs/TEAM_BUILD_PLAN.md, TEAM_CHECKLIST.md and this log | Keep release gates separate from automated preview results |

The closed approval schema has no extra proposal, version or key fields. Bind proposal identity in the exact inputs, use the existing v1 signature domain and keep the key fingerprint on the server. No shared format changes. Keep all real tools and provider calls unreachable.

### Verified evidence

Linux x86_64 7.0.0-48-generic, Python 3.14.4, SQLite 3.46.1, SQLAlchemy 2.0.59, cryptography 49.0.0, Ruff 0.17.8, Node 26.15.1, npm 11.21.3. Used an isolated source archive with the existing Python environment and a copy of the existing npm dependencies. No changes to the original dirty checkout. API tests use temporary databases, synthetic sessions and loopback Uvicorn. The initial socket-restricted attempt was interrupted (130) and repeated with loopback allowed.

| Command from backend/api unless marked root | Result |
|---|---|
| `python -m pytest -q -p no:cacheprovider --tb=no` before changes | 112 passed, exit 0 |
| `python -m pytest -q tests/test_start.py` | 1 passed, exit 0. Missing session returned 1. Configured stub returned 0 and neither stream exposed the marker. |
| `python -m pytest -q tests/test_agent.py tests/test_approvals.py --tb=short --show-capture=no` | 54 passed, exit 0 |
| `python -m pytest -q --tb=short --show-capture=no` | 166 passed, exit 0. Existing Starlette TestClient deprecation warning. |
| `ruff check src tests` and `ruff format --check src tests` | Both exit 0. 35 files formatted. No Python type checker configured. |
| Root `python -B packages/contracts/vectors/verify.py` | 24 definitions, four signed vectors and negative cases, exit 0 |
| Root `npm run typecheck` and `npm run build` | Both exit 0. Vite warns about the main chunk size. |
| Root `npm test` | Exit 1 on local Node 26. All 47 contracts passed. 273 frontend tests failed with missing web storage in workers. |
| Root `NODE_OPTIONS=--no-experimental-webstorage npm test` | Exit 0. Propagating the frontend script's existing option to workers restored jsdom storage. 47 contracts and 273 frontend tests passed, with jsdom canvas warnings. No frontend edits. |

Passing suites reported zero failed and zero skipped. [#54 Windows runner](https://github.com/SAMEERARIF43/pikachu/actions/runs/52815834420/job/163488886941) passed `uv run --locked --python 3.12 pytest -q tests/test_start.py` (exit 0) on `d5a8927`. The startup test, launcher and CI workflow match this base. That [workflow](https://github.com/SAMEERARIF43/pikachu/actions/runs/52815834420) failed overall with macOS jobs cancelled. This evidence is independent of new PR checks and hardware.

### Review and remaining risks

The auditor, security tester and QA reviewer identified legacy history contamination, malformed stored JSON, unsafe acceptance of fractional revisions, checks confined to HTTP ingress and loss of discoverability at the active limit. Added regression coverage and rechecked the fixes. The simulation keeps separate paginated discovery, validates the complete prefix on recovery and rechecks signed intent under the writer lock. Both projections share one durable job sequence. [API guide](../backend/api/src/README.md#phase-5-northwind-simulation) describes routes, configuration, database changes and failure behavior. No new dependency, shared schema, native or frontend change.

A fresh API instance and engine reopen the same WAL for second-client tests. Restart tests do not establish power-loss durability on Windows. The stored Stop acknowledgement is the backend command response. Native tray notices remain process-local. No provider write or in-flight cancellation was tested. Live dispatch would need durable operator fencing, fresh human and grant checks and downstream idempotency and reconciliation across crashes. The existing operator switch blocks new work independently of the Stop path.

## Next

Developer A retains independent sign-off, native checks and desktop transport integration. Keep live execution disabled.
