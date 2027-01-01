# Voice stabilization and GitHub integration review
Agent: @Codex with @qa-tester, @security-tester and @auditor · Date: 2027-01-01 21:00 PKT

## Done
- Started on clean nested `main` at `c1b1976`, two commits ahead of `origin/main` and 13 behind. Base `8cca8a3` had committed conflict markers. Git had no unmerged paths. No patch equivalents were found.
- Saved local refs under `backup/pebble-` for main, upstream, the old chore branch and its abandoned rebase tip. Used `git rebase --quit` to preserve the checked-out tree and history. Worked on `fix/track-b-voice-stabilization`.
- Preserved both local commits, Developer A's desktop changes in `2a9c82d` and the shared progress audit in `c1b1976`. Compared voice tests in `9955e02` and `f493d90` against `2fed9f3`. Kept all 18 original test functions.
- `c84ddea` restored test collection and rejected enables received before a later mute, disable or pause. All three delayed-start regressions failed before the fix. `9ee4836` fixed a reproduced race where a rapid resume could erase a pause before cancellation.
- `4af0ade` merged `origin/main` without rewriting history. Reconciled the team plan manually. Reviewed overlapping app, desktop and API edits. No changes to shared schemas, native permissions or dependency locks.
- Kept A's accessibility and evidence handling in #56 (`6f412de`, `09185c6`, `fc1c75f`, `9631e75`), simulation Stop recovery in #59 (`efb336c`, `03ab684`) and historical loopback results in #60 (`6a0c7dc`, `01fd9cc`).
- Kept B's simulation-only approval verification, single-use decisions, persisted Stop and replay in #57 (`5677d78`, `d0193d1`, `21872da`, `c8b40aa`, `e606d59`), including documentation and cleanup. No live execution was enabled.

## Found
Ubuntu 26.04.1, Python 3.14.4, Ruff 0.17.8, Node 26.15.1, npm 11.21.3 and Rust 1.93.1. Run the first four commands under `backend/api` and the rest from the nested root.

| Command | Result |
| --- | --- |
| `timeout 160s .venv/bin/python -B -m pytest -q -p no:cacheprovider --tb=no --show-capture=no tests/test_voice.py` | 35 passed with synthetic audio and adapter doubles |
| `timeout 160s .venv/bin/python -B -m pytest -q -p no:cacheprovider --tb=no --show-capture=no` | 176 passed including voice, one Starlette test client deprecation warning |
| `.venv/bin/ruff check --no-cache src tests` | Passed |
| `.venv/bin/ruff format --no-cache --check src tests` | 35 files passed |
| `npm run typecheck` and `npm run build` | Passed, Vite warned about the main chunk size |
| `node --test --test-isolation=none packages/contracts/src/*.test.ts` | 47 passed |
| `NODE_OPTIONS=--no-experimental-webstorage npm test` | All contracts and 324 frontend tests passed on an unchanged rerun. One simulation test failed on the first run. |
| `NODE_OPTIONS=--no-experimental-webstorage npm test -w @pikachu/frontend -- src/Simulation.test.tsx` | 27 passed |
| `backend/api/.venv/bin/python -B packages/contracts/vectors/verify.py` | 24 definitions, four approval vectors and rejection cases passed |
| `npm audit --registry=https://registry.npmjs.org --fetch-retries=0 --fetch-timeout=12000` | Zero reported vulnerabilities |
| `cargo check --offline --locked --manifest-path backend/native/Cargo.toml` and `cargo test --offline --locked --manifest-path backend/native/Cargo.toml` | Check passed and 32 tests passed |
| `cargo build --offline --locked --manifest-path backend/native/Cargo.toml --features tauri/custom-protocol` and `bash -n scripts/install-linux-desktop.sh` | Passed |
| `cargo fmt --manifest-path backend/native/Cargo.toml -- --check` | Existing formatting differences in build.rs, lib.rs, placement.rs, security.rs and watcher.rs |
| `cargo clippy --offline --locked --manifest-path backend/native/Cargo.toml --all-targets -- -D warnings` | 13 existing Linux dead-code diagnostics. Native tree identical to local starting commit `c1b1976`. |

- An in-memory TypeScript client against loopback FastAPI, a disposable ledger and synthetic worker passed all four Northwind scenarios, including receipt, deduplication, replay, revisions and artifacts. Framework JSON, synthetic hook and skill metadata checks passed. ShellCheck and the exact CI toolchain were unavailable.
- Stale enables are ordered by server receipt. Native tray Stop covers tracking and teaching. Voice and jobs use separate controls. Two clients using different Stop keys for one simulated preview can leave the second awaiting confirmation. No microphone, real models, Windows or macOS hardware or live providers were tested.

## Next
- @Developer-B — Await approval before pushing the review branch. Keep Milestone 3.5 open at 4/10. Coordinate native checks, retention, offline audio and joint recovery tests with Developer A before release.
