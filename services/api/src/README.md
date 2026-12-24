# Sprint 3 · synthetic meeting service

Run from `services/api` in a full checkout with Python 3.12+ and uv. The API and worker read the shared schema and fixtures directly. Run only on loopback with fictional inputs. No desktop wiring, provider calls, email delivery or cloud services are involved.

## Start locally

In terminal one, install the locked dependencies, create a temporary bearer session and start the API in the background. Keep this shell for the example requests.

```sh
cd services/api
uv sync --locked --python 3.12
source .venv/bin/activate
export PEBBLE_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
export PEBBLE_SESSIONS="$(python -c 'import json,os; print(json.dumps({os.environ["PEBBLE_TOKEN"]: ["local-user","local-workspace"]}))')"
python -m uvicorn src.api:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log &
api_pid=$!
```

In terminal two, start the independent worker.

```sh
cd services/api
.venv/bin/python -m src.worker
```

Back in the first shell, submit a request and follow its event stream. The example passes the header through stdin to keep the bearer out of the process arguments.

```sh
api() {
  printf 'Authorization: Bearer %s\n' "$PEBBLE_TOKEN" | curl -sS -H @- "$@"
}
url=http://127.0.0.1:8000/v1
job=$(api "$url/jobs" --json '{"request_key":"example-1","scenario":"standard"}' | python -c 'import json,sys; print(json.load(sys.stdin)["job_id"])')
api -N "$url/jobs/$job/events"
api "$url/jobs/$job"
api -N -H 'Last-Event-ID: 2' "$url/jobs/$job/events"
```

Use a new request key to create another job. Stop the worker with Ctrl+C and run `kill "$api_pid"` and `unset PEBBLE_TOKEN PEBBLE_SESSIONS` in terminal one when finished.

## Integration notes

- Each token maps to one server-configured pair of user and workspace IDs. Use a JSON object mapping random tokens of at least 32 characters to two-element string arrays in `PEBBLE_SESSIONS`. Restart the API to rotate or remove entries. This local allowlist has no automatic expiry. The worker needs no bearer. Never commit tokens.
- Every request uses `Authorization: Bearer <token>`. The API rejects extra body fields including workspace IDs. Credential-free CORS preflights are allowed for the localhost and 127.0.0.1 Vite origins on port 1420 and the local Tauri origins in `src/api.py`. Use streaming fetch so the desktop can set Authorization and Last-Event-ID.
- Both processes default to `services/api/pebble.sqlite3` with WAL and foreign keys. Set the same `PEBBLE_DATABASE_URL` in both processes to override it, for example `sqlite:////tmp/pebble-demo.sqlite3`. Use a file shared by both processes. The service bootstraps tables on an empty database. The non-SQLite lock path is for future integration and has not been tested with PostgreSQL.
- Each worker tick reads due tickets and rechecks state, version, step and available capacity inside the write transaction. Only a small synthetic step runs under the write lock. A committed job has either a pending checkpoint or a final outcome. Crashes before commit roll back the entire step. Transient step timeouts or connection failures allow two persisted retries with backoff and jitter. Database interruptions back off between polls. External I/O would require a separate claim and lease design.
- Two jobs per user may be running across all their workspaces. More jobs stay queued. The factory defaults to 20 unfinished jobs per user, including paused or waiting jobs. Clarifications expire after 24 hours. Artifact reads expire after 30 days. Physical retention purges are future work. Set `PEBBLE_STEP_SECONDS` on the worker to adjust the 0.25 s checkpoint interval (0–10 seconds).

## Local HTTP contract

The shared JSON Schema defines the receipt, events and artifact payloads. The following request bodies, wrappers and control conventions are local to this implementation pending shared review.

| Endpoint | Behavior |
| --- | --- |
| POST /v1/jobs | Required `request_key`. Set `scenario` directly or under `options`. It defaults to `standard`. Optional `intent` is `meeting_brief`, `connection` is `northwind`, and `text` contributes only to the request digest. Returns 202 with the current Job receipt after commit. A conflicting reuse of the scoped key returns 409. |
| GET /v1/jobs | Newest first. `limit` defaults to 25, maximum 100. Pass `offset` from the previous `next_offset` until null. Response has `items` and `next_offset`. |
| GET /v1/jobs/{id} | Receipt fields plus `scenario`, `meeting_id`, `allowed_controls`, candidate `choices` and current `artifacts` references with kind, revision, artifact_id and expiry. |
| GET /v1/jobs/{id}/events | SSE id is the decimal job-wide sequence. Data is one JobEvent. Replay starts strictly after Last-Event-ID (default 0). The stream ends on pause, input, partial or terminal outcomes. Reconnect after a command. An unavailable cursor or missing sequence returns 409. Reload a snapshot on gaps or a newer revision and discard stale content. |
| POST /v1/jobs/{id}/commands | JSON contains `command`, `command_key`, `expected_version` and, only for clarify/change, `meeting_id`. A successful command increments version and returns a Job receipt. Repeating the same command key and body returns its original receipt even after further progress. |
| GET /v1/artifacts/{id} | Returns a verified MeetingBrief or PrivateDraft directly. Use snapshot artifact IDs. Intermediate evidence event IDs identify fixture sources, not independent brief endpoints. |

For example, send `{"command":"change","command_key":"redirect-1","expected_version":1,"meeting_id":"alpine"}`. Keys allow 1–128 ASCII letters, digits, dots, underscores, colons and hyphens.

- `pause` and `resume` preserve the checkpoint. Resume emits `queued` with display key `job.resumed` until the worker rechecks capacity. `stop` deletes the dispatch and records stopping and stopped atomically.
- `ambiguous-meeting` requires `clarify` with `northwind` or `alpine-tuesday` before mail. Tuesday's kickoff lacks relevant mail and yields partial.
- `changed-intent` automatically redirects after the first match. A manual `change` can target `northwind` or `alpine`. Old artifact IDs are inaccessible after a version change. Ordinary worker progress only advances the event cursor.
- `revoked-gmail` preserves calendar evidence and publishes no draft. `retry` starts a fresh version for partial or failed jobs. A retry cannot restore a revoked grant. The same fixture remains partial.
- Synthetic briefs use fixed fixture answers checked against the selected meeting and participant-scoped message IDs, timestamps and excerpts. The brief embeds its draft, and the separate draft reference resolves to the same content. The provider ID column must be null. Both message ID fields are forbidden on the wire.
- Errors carry `message`, `recovery` and `request_id`, also exposed as X-Request-ID. Expect 401 for session errors, 403 for ownership, 404 for unavailable artifacts or jobs, 409 for conflicts, 422 for malformed input, 429 for capacity and 503 for temporary ledger errors.

## Verify

```sh
uv run --locked pytest -q
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
```

The tests use disposable SQLite files, actual loopback HTTP connections and worker subprocesses. T05 force-kills a worker after observing a live event, restarts both service components, and compares resumed and complete event streams.
