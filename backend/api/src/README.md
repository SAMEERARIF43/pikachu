# Sprint 3 · synthetic meeting service

Run from `backend/api` in a full checkout with Python 3.12+ and uv. The API and worker read the shared schema and fixtures directly. Run only on loopback with fictional inputs. No desktop wiring, provider calls, email delivery or cloud services are involved.

## Move a pre-restructure SQLite ledger

1. Stop the desktop watcher, API, worker and any SQLite viewers before first
   startup in the new layout. Keep the original `services/api/pebble.sqlite3`
   together with its `-wal` and `-shm` files. Never copy or discard them separately.
   Use a trusted local filesystem with hard links and private directory permissions.
2. From `backend/api`, run `uv run --locked python -m src.migrate_ledger`.
   For another checkout, append `--source /path/to/services/api/pebble.sqlite3`.
   This offline command targets `backend/api/pebble.sqlite3` regardless of
   `PEBBLE_DATABASE_URL`. It refuses existing output files or sidecars and
   does not import unscoped `activity.db` records.
3. The helper locks the source, checks schema, integrity and foreign keys,
   then checkpoints the WAL through SQLite. It creates an independent backup named
   `pebble.sqlite3.pre-migration.bak` and verifies every table's row count and
   integrity in each copy before publishing it. On failure, keep the source
   offline and resolve locks or storage issues. If only the verified backup
   was published, move it to a private, unused recovery path before retrying
   from the original. Never overwrite an existing ledger to retry.
4. After success, point both processes at the canonical file (unset any old
   override). Check authenticated history and activity in the intended workspace
   before retiring the old path. The command leaves the original intact.
   Protect both retained copies as private data and apply the same deletion
   and retention requirements. Never restore a stale copy over newer writes.

## Start locally

With locked dependencies installed and `PEBBLE_SESSIONS` already supplied
privately, run `backend/api/start.sh` from the repository root. It starts
the loopback API only. The worker still runs separately.

In terminal one, install the locked dependencies, create a temporary bearer session and start the API in the background. Keep this shell for the example requests.

```sh
cd backend/api
uv sync --locked --python 3.12
source .venv/bin/activate
export PEBBLE_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
export PEBBLE_SESSIONS="$(python -c 'import json,os; print(json.dumps({os.environ["PEBBLE_TOKEN"]: ["local-user","local-workspace"]}))')"
python -m uvicorn src.api:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log &
api_pid=$!
```

In terminal two, start the independent worker.

```sh
cd backend/api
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

The first successful job receipt has `last_sequence: 1` because the queued
event commits with the job. A client with no applied events starts replay
at `Last-Event-ID: 0`. After applying event 1, resume at 1 to receive event 2.

- Each token maps to one server-configured pair of user and workspace IDs. Use a JSON object mapping random tokens of at least 32 characters to two-element string arrays in `PEBBLE_SESSIONS`. Restart the API to rotate or remove entries. This local allowlist has no automatic expiry. The worker needs no bearer. Never commit tokens.
- Every request uses `Authorization: Bearer <token>`. The API rejects extra body fields including workspace IDs. Credential-free CORS preflights are allowed for the localhost and 127.0.0.1 Vite origins on port 1420 and the local Tauri origins in `src/api.py`. Use streaming fetch so the desktop can set Authorization and Last-Event-ID.
- Both processes default to `backend/api/pebble.sqlite3` with WAL and foreign keys. Set the same `PEBBLE_DATABASE_URL` in both processes to override it, for example `sqlite:////tmp/pebble-demo.sqlite3`. Use a file shared by both processes. The service bootstraps tables on an empty database. The non-SQLite lock path is for future integration and has not been tested with PostgreSQL.
- Each worker tick reads due tickets and rechecks state, version, step and available capacity inside the write transaction. Only a small synthetic step runs under the write lock. A committed job has either a pending checkpoint or a final outcome. Crashes before commit roll back the entire step. Transient step timeouts or connection failures allow two persisted retries with backoff and jitter. Database interruptions back off between polls. External I/O would require a separate claim and lease design.
- Two jobs per user may be running across all their workspaces. More jobs stay queued. The factory defaults to 20 unfinished jobs per user, including paused or waiting jobs. Clarifications expire after 24 hours. Artifact reads expire after 30 days. Physical retention purges are future work. Set `PEBBLE_STEP_SECONDS` on the worker to adjust the 0.25 s checkpoint interval (0–10 seconds).

## Local HTTP contract

The shared JSON Schema defines the receipt, events and artifact payloads. The following request bodies, wrappers and control conventions are local to this implementation pending shared review.

A new job commits the queued event and dispatch in the submission transaction.
The 202 receipt reports the server's committed cursor, `last_sequence: 1`.
A fresh client's applied cursor is `0`. Request `Last-Event-ID: 0` to receive
`id: 1` (queued), then resume from the last event actually applied. Sending
`Last-Event-ID: 1` skips that first event. A duplicate submission returns the
current receipt, which may have advanced.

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

## Google Workspace

Use disposable Google Testing accounts and a dedicated SQLite database. Stop
the API and worker before updating dependencies. Startup creates the additional
consent, grant, memory, live checkpoint and draft-edit tables alongside the
existing schema. Both processes must use the same database and token key.

| Backend variable | Value |
| --- | --- |
| PEBBLE_SESSIONS | Existing JSON map of disposable bearers to user and workspace pairs. Required by the API. |
| PEBBLE_DATABASE_URL | Optional database URL. Defaults to the existing local pebble.sqlite3. |
| PEBBLE_STEP_SECONDS | Optional worker checkpoint delay, default 0.25 seconds. |
| GOOGLE_CLIENT_ID | Public Google web client ID. Export the same public ID as VITE_GOOGLE_CLIENT_ID before building the desktop. |
| GOOGLE_CLIENT_SECRET | Google client secret, stored and loaded only in the backend environment. |
| GOOGLE_REDIRECT_URI | Exactly http://127.0.0.1:8000/v1/connections/callback. |
| PEBBLE_GOOGLE_TOKEN_KEY | Backend-only Fernet key, 32 random bytes encoded as URL-safe base64. Generate with Fernet.generate_key() and provision through a local secret manager. |

Set all four Google variables to use live mode. Missing or invalid Google
settings close the live submission and consent routes with 503. The API does
not source env files. Keep the Fernet key outside the SQLite file and its
backups. Reconnect Google grants when replacing the key. Run the following
from backend/api in separate configured backend terminals.

~~~sh
uv sync --locked --python 3.12
uv run --locked uvicorn src.api:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
~~~

~~~sh
uv run --locked python -m src.worker
~~~

Keep access logs disabled on the callback listener because the browser sends
the code and state in its query. The provider HTTP client suppresses Google
request URL summaries. Calendar consent uses only
https://www.googleapis.com/auth/calendar.events.readonly, and Gmail consent
uses only https://www.googleapis.com/auth/gmail.readonly.

Calendar account verification requires at least one self-organized event among
the first 250 events on the owned primary calendar. Seed a fictional meeting
organized by the test account before consent. An empty calendar or absent
identity evidence fails closed. Gmail verifies the account via its profile.
A mismatch leaves existing grants unchanged. In Google Console, register the
exact callback on the web client and list the Google account as a test user.

### Routes

The application routes require a bearer from PEBBLE_SESSIONS and scope data
to the user and workspace. The browser callback uses the state issued to the
initiating bearer, expires after ten minutes and consumes the state once.
Approved desktop origins may preflight GET, POST, PATCH, DELETE and OPTIONS
with Authorization, Content-Type and Last-Event-ID.

| Route | Payload and result |
| --- | --- |
| GET /v1/connections | Returns items with id, service, account, authorization_id and status. A worker detecting grant revocation marks the grant revoked. |
| POST /v1/connections | Accepts service, account, exact scope and optional job_id for Gmail reconnect. Returns authorization_id and authorization_url. |
| GET /v1/connections/callback | Accepts state and code or error from Google. Returns a plain-text result and stores encrypted refresh credentials on success. Decline preserves existing access. |
| GET /v1/connections/authorizations/{id} | Returns status for the initiating session. Handles pending, exchanging, connected, declined, failed, expired and superseded. |
| DELETE /v1/connections/{id} | Removes the local grant and invalidates its pending attempts. Returns 204. To revoke upstream, remove the app's access in the Google account. Google can revoke multiple scopes together. |
| POST /v1/jobs | Supply request_key and connection set to google for live work. A Calendar grant is required. Live jobs use scenario standard. The omitted connection and northwind remain synthetic. |
| POST /v1/jobs/{id}/commands | Uses the existing command payload. For a live partial job the API also accepts command calendar_only with command_key and expected_version. This keeps Calendar evidence and a partial status in a new revision. For Gmail retry after revocation, consent again as the original account. |
| GET /v1/jobs/{id}/events | Streams ordered numeric IDs. Last-Event-ID replays only newer events. Worker results are fenced by revision, lease and grant. |
| PATCH /v1/artifacts/{draft_id} | Edits subject and body only. Returns the private draft. GET overlays edits on the verified original in both the draft and its brief. No message_id or provider write. |
| GET /v1/memory | Returns items with id, kind and value. |
| POST /v1/memory | Accepts kind (preference or fact) and value. Returns the created item. |
| PATCH /v1/memory/{id} | Accepts kind and value. Returns the edited item or 404 for an absent ID. |
| DELETE /v1/memory/{id} | Hard-deletes the row and returns 204. Other sessions see the deletion. Memory never enters job replay. Old backups and WAL snapshots have separate retention. |
| DELETE /v1/jobs/{id} | Hard-deletes a finished job and related records. Returns 204. Job, event and artifact reads then return 404. Stop active jobs before deleting. Google sources are untouched. |

The worker uses a bounded seven-day Calendar lookup and Gmail metadata from
up to five threads for the organizer in the prior 30 days. Artifacts use fixed
text, validated addresses and structured timestamps. Event titles,
descriptions, email bodies and snippets stay out of artifacts. The worker
does not infer decisions or commitments from untrusted prose. Source locators
lead to the Google Calendar and Gmail home pages. Missing or revoked Gmail
access leaves the Calendar evidence in a partial brief. The worker rechecks
grants before requests and discards invalidated results. It cannot recall a
request already sent.

### Differences from the integration runbook

The env template predates PEBBLE_GOOGLE_TOKEN_KEY. The frozen desktop still
submits synthetic jobs, verifies sources against fixtures, edits drafts
locally and accepts Calendar-only locally. Use an authenticated API client
to verify live job submission, calendar_only and PATCH. Live Gmail recovery
has to use the actual account, rather than the frozen runner's fixture
account. Use the authorization-status route to distinguish decline and
expiry. No live Google credentials are needed by the offline test suite.

## Sprint 5 pilot controls

Set the same limits in the API and worker environments. Startup rejects
values outside the ranges below. The database bootstraps the daily usage
and verification receipt tables on startup using the existing migration-free
SQLite setup.

| Backend variable | Default | Accepted range or behavior |
| --- | --- | --- |
| `PEBBLE_RUNNING_LIMIT` | 2 | 1–20 running jobs per user across workspaces |
| `PEBBLE_UNFINISHED_LIMIT` | 20 | 1–500 unfinished jobs per user across workspaces |
| `PEBBLE_DAILY_JOB_LIMIT` | 100 | 1–5,000 new jobs per user and workspace per UTC day |
| `PEBBLE_DAILY_PROVIDER_LIMIT` | 500 | 1–50,000 Google HTTP attempts per user and workspace per UTC day |
| `PEBBLE_PROVIDER_CONCURRENCY` | 3 | 1–100 concurrent Google HTTP requests shared by API and workers on one ledger |
| `PEBBLE_PROVIDER_COST_MICROS` | unset | 1–10¹² millionths of the accounting currency per Google HTTP attempt |
| `PEBBLE_JOB_SPEND_LIMIT_MICROS` | unset | 0–10¹² millionths for a job across all revisions and retries |
| `PEBBLE_DAILY_USER_SPEND_LIMIT_MICROS` | unset | 0–10¹² millionths per user across workspaces per UTC day |
| `PEBBLE_API_TIMEOUT_SECONDS` | 20 | 1–120 seconds to begin a response |
| `PEBBLE_PROVIDER_TIMEOUT_SECONDS` | 5 | 1–30 seconds per Google HTTP request |
| `PEBBLE_JOB_TIMEOUT_SECONDS` | 86400 | 1–604,800 seconds from original admission, including time queued or paused |
| `PEBBLE_STEP_TIMEOUT_SECONDS` | 45 | 1–300 seconds per worker step or live fetch lease, bounded by the job deadline |
| `PEBBLE_STEP_RETRIES` | 2 | 0–8 persisted automatic retries after the initial synthetic step attempt |
| `PEBBLE_RETRY_BACKOFF_SECONDS` | 5 | 1–60 seconds of maximum delay for persisted exponential retry backoff |
| `PEBBLE_KILL_SWITCH` | off | Blocks new jobs, job commands that initiate work, consent, and provider calls |
| `PEBBLE_LIVE_GOOGLE_DISABLED` | off | Applies the same block to live Google operations only |

Daily counters reset by UTC date. Idempotent submit replay and reads do not
consume job budget. A deleted job does not refund its admission. Provider
counts include token, account verification, and data requests, including
failed attempts. Limit failures at admission and OAuth return HTTP 429
with `message`, `recovery`, `request_id`, and the matching `X-Request-ID`.
A running job that loses Gmail availability because of a timeout or budget
limit can return a partial brief with verified Calendar evidence. A timed
out Calendar step fails the job and releases its running slot. SSE can
continue after its response headers are sent.

Before any priced use, set all three monetary variables identically on the
API and every worker. Choose a conservative fixed upper bound per attempt
in one currency. Startup rejects incomplete pricing. With all three unset,
only request counts and concurrency apply. A zero cap blocks chargeable work.
This model has no provider invoice or variable usage reconciliation.
It cannot protect against an understated price or inconsistent process settings.

An admission check rejects unaffordable starts and retries. The provider
deadline covers client setup, the request and client shutdown. After setup,
one serialized transaction rechecks authorization and time, acquires a slot
and reserves the full attempt cost against the applicable counters.
Job-linked reconnects use the job's spending limit and original deadline.
Standalone OAuth uses the user's allowance. The audit event `budget.warning`
marks the first crossing of 80% of each cap. Failed or interrupted attempts
retain their reservations. Job deletion preserves the daily total. Offline
Northwind uses no provider budget.

The client releases its slot when the HTTP stream ends, even after the API
request times out. Only the slot cleanup can outlive the API write deadline.
Abandoned slots can be reclaimed on the next reservation five seconds after
the request deadline.
The grace period allows cancellation to finish and grants no extra time to
publish results. A hung transport that outlives the grace period may still
be winding down when another process reclaims its slot. Stop cannot retract
a request already sent. It invalidates the job's lease and pending consent.
No later response can publish work or change a grant for that stopped revision.

To stop new work during a pilot incident, stop the worker, set the
appropriate switch to `1` in both process environments, and restart the API
and worker. A process receives environment changes at restart. Empty,
`0`, `false`, `off` and `no` disable a switch, ignoring case. Any other
value activates it. Blocked operations return HTTP 503 and affected worker
dispatch is fenced. A request transmitted before the switch takes effect
can still reach Google. Health, reads, pause, stop, disconnect, and deletion
stay available for inspection and cleanup. Clear both switches as appropriate
and restart both processes to restore normal dispatch.

The `pebble.audit` logger emits one JSON object per record to stderr. Every
record contains `timestamp_utc`, `event`, and `outcome`. Depending on the
event it can include a server-generated `request_id`, a `reason` code, a
numeric `count`, and SHA-256 digests under `user_id`, `workspace_id`,
`job_id`, `artifact_id`, or `grant_id`. Audit covers auth, consent,
revocation, jobs, draft edits, memory, caps, verification, and kill-switch
blocks. Keep access logs disabled on reverse proxies and the callback
listener. Keep SQL statement and HTTP debug logging disabled in the pilot.

T11 tests cover capacity, daily admission and provider budgets, expiry,
provider deadlines, and persisted retry limits. T12 checks generated
artifacts against the scoped fixture or Google metadata, verifies stored
artifacts again on read, and rejects unsupported evidence or claims,
unexpected fields, and provider message IDs. New briefs store their
retrieval timestamps in independent receipts. Older briefs without a receipt
retain their original retrieval timestamp and still undergo source and
payload verification. User edits to a private draft remain separate from the
generated artifact. Run the offline gates from `backend/api/`.

~~~sh
uv run --locked pytest -q
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
~~~

## Phase 2 local activity and coaching

Run the existing API and worker against the same local SQLite WAL file and host
time zone. Startup creates the three activity tables. Bind to 127.0.0.1, without
a reverse proxy or network-mounted database. The activity routes require the
existing bearer session and a loopback peer. Each user and workspace has separate
settings, intervals and recaps. No provider credentials or model calls are needed.

### Controls

- `GET /api/activity/12h-summary` and `GET /api/activity/24h-summary` aggregate
  completed minutes for the authenticated user and workspace. The endpoints
  return `category_usage` as a JSON array, for example
  `[{"category":"browser","seconds":120}]`, replacing the encoded `app_usage`
  string. Categories are browser, editor and terminal. No app names, domains
  or project labels are exposed. Idle minutes contribute only to idle totals.
  Empty windows return `[]`. Meeting count and focus time
  are null because the interval collector does not measure those signals.
  Startup never seeds data.
- `GET /api/activity/consent` returns the same settings as `GET /v1/activity`.
  Use `src.main:app` or the factory above with the same session configuration.
  The API never imports unscoped observations from the old local activity.db.
- `GET /v1/activity` returns `enabled`, `paused`, `labels` and an opaque
  `generation`. The three preferences start false and the initial generation is null.
  The read-only `kill_switch` reflects current operator policy independently
  of consent. Local sampling requires an explicit false value.
  `preserves_pause_on_delete: true` identifies servers supporting safe deletion.
- `PATCH /v1/activity` accepts any subset of the three preferences. Send the latest
  generation to enable tracking, resume or enable labels. A stale opt-in returns
  409. Reload and request fresh confirmation. Each change rotates the generation.
  For instant Privacy Pause send only `{"paused":true}`. Stop observation locally
  immediately and discard any in-progress minute. Disable with `{"enabled":false}`.
  Label changes apply only to future minutes.
- `GET /v1/activity/intervals` returns minute starts, local days, kinds and
  nullable labels. `GET /v1/activity/recaps` returns daily active and AFK minute
  counts and a local suggestion.
- `DELETE /v1/activity` returns 204 after atomically deleting that user's
  workspace intervals and recaps, disabling tracking and labels, preserving
  Privacy Pause and rotating the generation. SQLite secure_delete is enabled.
  External backups require separate cleanup.
- Set `PEBBLE_ACTIVITY_RETENTION_DAYS` identically on the API and worker.
  Unset or explicit 0 disables automatic expiry. Positive values are 1–3650.
  With expiry enabled, each workspace retains today and that many preceding
  local calendar days. Reads hide older activity immediately. The worker
  purges old minutes and recaps on its next maintenance pass (at startup
  and every minute), including while paused or under the operator switch.
  Back up and review this setting before starting an upgraded worker. Longer
  retention cannot restore purged records.
- The global kill switch blocks capture, coaching and new opt-ins. Inspection,
  pause, disable and deletion remain available.

### Trusted local watcher input

This backend does not inspect the OS. The desktop watcher must establish all
privacy signals for the entire minute, including AFK time. Skip mixed, unknown,
sensitive or partially observed minutes. Treat missing signals as unknown.
Never extract window titles, URLs, paths, query strings, document contents,
screenshots or keystrokes. Do not derive or send labels while opted out.
The API cannot independently verify a false assertion about an OS window.

Send `POST /v1/activity/intervals` once per fully observed minute. Replace the
illustrative start with the preceding whole Unix minute in seconds and use the
generation held throughout that minute.

```json
{
  "generation": "CURRENT_GENERATION",
  "start": 1800000000,
  "context": "browser",
  "afk": false,
  "private": false,
  "banking": false,
  "password_manager": false,
  "drm": false,
  "domain": "github.com"
}
```

Only browser, editor and terminal contexts with all four risk flags explicitly
false qualify. Private includes incognito browsing. Unknown flags, blocked
contexts, stale generations and duplicate minutes return `{"recorded":false}`.
Malformed fields return 422. After those checks, opted-in browser domains map
only to github.com or youtube.com, including their subdomains. The optional
editor `project` must match Pebble or Northwind exactly. Other labels and all
AFK labels are null. No unfiltered metadata is persisted or sent to audit logs.

The worker checks at startup and every 60 seconds. It closes each host-local day
after a one-minute grace period at midnight, catches up after downtime or pause,
and skips disabled accounts and empty days. A composite primary key and serialized
writes prevent duplicate recaps. Coaching compares only recorded minutes. Gaps
never count as AFK. Run `uv run --locked pytest -q tests/test_activity.py` for
offline coverage.

## Phase 3 · offline voice

**V1 review candidate.** The default API has no configured audio devices or
models. Voice tests inject synthetic adapters. See the [acceptance record](../VOICE_ACCEPTANCE.md)
for current evidence, required approvals and the separate hardware checks.

Voice is off on every API start. Use one API process bound to loopback, one
SQLite WAL ledger and the existing separate worker. Do not proxy these routes.
The worker only receives a normal validated Northwind meeting-brief job.
Microphone access, inference and playback stay in the local API process.

### Planned provisioning after approval

Prepare a trusted local environment **before** launch. The base locked API
environment runs all fake-adapter tests without audio packages. For hardware,
install compatible local wheels for sounddevice and NumPy, a working PortAudio
driver with microphone permission, OpenWakeWord with ONNX Runtime, PyTorch for
Silero, the selected offline STT binding, and optionally Piper and an output
device. Keep assets outside Git in a private, read-only directory, for example:

```text
voice-assets/
  wake/hey_pebble.onnx
  wake/melspectrogram.onnx
  wake/embedding_model.onnx
  vad/silero_vad.jit
  stt/<chosen-engine>/    # local weights, config and tokenizer as required
  piper/voice.onnx        # optional
  piper/voice.onnx.json
```

Supply your own trained Hey Pebble wake model with prediction key
`hey_pebble`. Verify model provenance, hashes and licenses offline. No asset
discovery, download, hub lookup or fallback to hosted inference is provided.
Disable network access and telemetry for the runtime. Use explicit local paths
for **all** model components. Keep model caches, dumps and temporary audio files
disabled. Benchmark whisper.cpp, Parakeet or Moonshine locally for latency,
false accepts and transcript accuracy before selecting the recognizer.

### Adapter integration

The default `src.api:create_app` has no voice factory and returns 503 on enable.
Supply a trusted local Python composition root to uvicorn instead. This example
shows the integration boundary with preloaded dependencies supplied by the host.

```python
from src.api import create_app
from src.voice import Adapters
from src.voice_models import LocalMic, OpenWakeWord, Piper, SileroVAD


def build_api(new_wake, new_vad, recognize, piper=None, play_chunk=None):
    def make_voice():
        wake = OpenWakeWord(new_wake())
        speech = SileroVAD(new_vad())
        reply = Piper(piper, play_chunk) if piper is not None else None
        return Adapters(LocalMic(), wake, speech, recognize, reply)

    return create_app(voice_factory=make_voice)
```

Use fresh or fully reset model state on each enable. Load the Silero model
locally in evaluation mode. The microphone reads 160 ms blocks of mono signed
16-bit PCM at 16 kHz. The VAD consumes five 512-sample windows per block.
The injected `LocalSTT` callable receives a borrowed mutable PCM bytearray
and a cancellation event. Return `(text, calibrated_confidence)` in [0, 1].
Interrupt decoding when signalled, wipe private copies and discard all references.
Never print transcripts or write WAV files. A late return is fenced even if
the engine ignores cancellation. The optional Piper sink must play each chunk
locally without file output. Only the fixed queue acknowledgment is spoken.

### Authenticated loopback controls

- `GET /v1/voice` returns `available` (factory configured and API running) and `state`.
  States are `off`, `starting`, `waiting` for wake, `listening` for speech,
  `processing`, `muted` and `stop_unconfirmed`. No audio upload route exists.
- `POST /v1/voice/enable` explicitly enables or re-arms capture. Only one
  authenticated owner can hold the microphone. Privacy Pause blocks enable.
- `POST /v1/voice/mute` and `POST /v1/voice/disable` discard pending audio,
  signal cancellation and close capture. Retry a stop if shutdown is unconfirmed.
  Already submitted jobs retain their usual stop controls.
- `PATCH /v1/activity` with `{"paused":true}` cancels that owner's voice session
  before waiting for the database writer. If the write fails, retry Privacy
  Pause to persist it. Voice stays cancelled. An enable received before or
  during the pause cannot restart capture. Resume requires a fresh enable.
- The operator switch blocks enable and queue submission. An active session
  also checks the in-process switch every 100 ms during initialization,
  capture, inference and playback. Changing a parent shell's environment
  cannot update an existing process. Mute and disable remain available.

### Lifecycle and privacy limits

The worker accepts owned, mutable 5,120-byte frames. Capture keeps at most
62 frames of speech and trailing silence (317,440 bytes) in the utterance
buffer, plus the current frame. Block 63 discards the utterance. Mute clears
the current frame and utterance even during inference. Recognition must
observe cancellation. The API checks cancellation again under the same
lock used by Stop at the SQLite commit boundary. A committed job must be
stopped separately through its authenticated job command.

The adapter must open an inactive device, close resources on construction
failure, unblock reads on close and discard any private copies. Application
buffers are wiped on a best-effort basis. Python allocation history, native
libraries, driver buffers, swap and system crash dumps are outside that
guarantee. Never persist or transmit microphone audio.

One close attempt runs at a time. A failed close or one taking longer than
500 ms leaves `stop_unconfirmed` visible and keeps the microphone reserved.
Poll status and retry mute after a failure. Without a spare cleanup thread,
the caller closes the device itself while other status requests remain usable.
That caller can block in the driver. Shutdown rejects future enables, cancels
the current session and allows two seconds for startup and worker cleanup
after the stop attempt. A timeout records a redacted `voice.shutdown` event.
An uncooperative native call cannot be forcibly interrupted by Python.

The initial wake threshold is 0.85. No speech within about three seconds,
fewer than two voiced blocks, or a segment lasting about ten seconds is
discarded. Four silent blocks end an utterance. Recognition requires at least
0.90 confidence and an exact supported phrase such as “Prepare my meeting
brief”. Tune against real hardware before pilot use. Voice uses the typed
`Submit` and ledger admission checks. It cannot grant approval, choose Google,
invoke commands or authorize sends. Unsupported speech is discarded. Audit
events contain codes and opaque owner identifiers only.

Run `uv run --locked pytest -q tests/test_voice.py` to exercise the pipeline
with synthetic PCM, local adapter doubles and outbound socket guards.

## Phase 4 · Teach Pebble and preview

Run one loopback API process against the existing SQLite WAL ledger. Startup
creates the playbooks table. No background watcher starts. Recording buffers
are in process memory, scoped to the authenticated session and limited to 100
steps. Cancel or restart discards unfinished recordings. Compiled playbooks
belong to the authenticated user and workspace.

### Record a playbook

1. Read `GET /v1/playbooks/recordings` for idle or recording status. On explicit
   Teach Pebble consent, call `POST /v1/playbooks/recordings` and keep its
   `recording_id`. A second start during a recording returns 409.
2. For each action in order, send one
   `POST /v1/playbooks/recordings/{recording_id}/steps` with a fresh privacy
   assessment and a semantic step. Wait for the count before continuing.
   Do not retry an uncertain append blindly. Check the count first.
3. Compile with `POST /v1/playbooks/recordings/{recording_id}/stop` and
   `{"name":"Search documents"}`, or discard with
   `DELETE /v1/playbooks/recordings/{recording_id}`.

Example input step

```json
{
  "privacy": {
    "context": "editor", "private": false, "banking": false,
    "password_manager": false, "drm": false
  },
  "step": {
    "target": {
      "app_id": "Example.Editor", "control_type": "Edit",
      "automation_id": "queryBox", "name_path": ["Toolbar", "Search"],
      "is_password": false, "protected": false
    },
    "action": "set_value", "slot": {"name": "query", "type": "string"}
  }
}
```

The trusted native collector must omit sensitive or unclassifiable contexts
before reading controls. Use only stable, reviewed UIA labels. Never copy a
document title, entered text, credential, screenshot, coordinate or other
dynamic content into metadata. The API enforces the Phase 2 signals and schema
but cannot independently authenticate OS metadata. Privacy Pause blocks capture,
compilation and preview. Changing activity settings invalidates the recording.
The operator kill switch blocks teaching, edits and previews. Inspection,
cancellation and hard deletion remain available.

### Edit and inspect

- `GET /v1/playbooks` lists saved records. `GET /v1/playbooks/{id}` opens one.
- `PATCH /v1/playbooks/{id}` accepts `expected_version`, `name` and the full
  ordered `steps` array. Versions start at 1. Each successful edit increments
  the version. A stale version returns 409.
- `DELETE /v1/playbooks/{id}/versions/{expected_version}` hard deletes the
  Playbook only when that revision is current. On 409 reload and confirm
  again. A missing or inaccessible book returns 404. The old unversioned
  deletion route is disabled. Never retry it against older APIs as they
  ignore revision checks. Upgrade Studio and the API together.
- Each `set_value` declares a string, integer or boolean slot inline. Repeated
  names must use one type. Store placeholders only. Other intents are
  `focus`, `invoke`, `toggle` and `select`.
- `POST /v1/playbooks/{id}/dry-run` accepts `{"expected_version":1}` for
  slotless books. For typed steps send synthetic examples, for example
  `{"expected_version":1,"bindings":{"query":"Sample","count":2,"active":false}}`.
  Supply exactly one binding per distinct slot. Use strings up to 2000
  characters, JavaScript-safe integers and JSON booleans. Missing, extra
  or mistyped inputs return 422 before native inspection. The API validates
  values in memory and never saves, echoes or forwards them to UIA. Studio
  displays the checked examples alongside the returned placeholders.
  The shared preview schema stays unchanged. It shows
  the target, proposed action, typed placeholder where applicable and resolution
  for every step. A missing, protected or ambiguous target yields
  `needs_review`. All proposed UIA actions require fresh human approval because
  their effects cannot be established from labels alone. Even a `ready` preview
  grants no approval. There is no execution route.

Pass a trusted read-only `uia_snapshot(owner)` callable to `create_app`. Supply
a complete iterable of semantic UIATarget dictionaries for the authorized
local context, with the same privacy checks as recording. Abort the whole
snapshot on unknown context or incomplete enumeration. Never invoke a control.
The resolver matches exact app identity, control type, automation ID and name
path, including duplicate candidates before checking protection. No adapter,
an adapter error or more than 4,096 candidates yields an unresolved preview.
Snapshots and privacy signals are never saved with the playbook.

## Phase 5 Northwind simulation

This backend preview exercises the [shared approval and Stop contract](../../../packages/contracts/README.md) with a fixed fictional message. It has no executor or live-enable setting. The existing desktop sample remains independent. No session, agent, event, key or decision can send a message.

The existing API session identifies both user and workspace. Use loopback only. Provision the server's Ed25519 seed and independently pinned public key through the backend secret manager as `PEBBLE_APPROVAL_PRIVATE_KEY` and `PEBBLE_APPROVAL_PUBLIC_KEY` (32 raw bytes each, hex encoded). Never pass them on the command line or in client configuration. Use a dedicated simulation key. The server never stores the seed in SQLite or generates a replacement on startup. Missing or mismatched configuration disables issuance and pending decisions. Rotation invalidates outstanding proposals. Stop, discovery, replay and deletion remain available.

| Authenticated route | Behavior |
|---|---|
| POST /v1/agent/previews | Supply only a scoped `request_key`. Returns 201 with a Job at revision 1 and cursor 2. Identical retries return the current Job. The simulation uses the existing job caps. |
| GET /v1/agent/previews | Discover owned previews as Job receipts, newest first. Use `limit` (1–100, default 25) and `offset`. Meeting history excludes these entries. Stop abandoned jobs to free active capacity. |
| GET /v1/jobs/{id}/approval | Retrieve the verified pending ApprovalRecord. The signed inputs include the server proposal identifier, privacy generation, sender, recipients, content, attachments and fixture version. |
| POST /v1/approvals/{id}/decision | Send only the named ApprovalDecision as JSON (8 KiB maximum). Returns 200 with the completed simulation Job. Approval ends with a blocked step. Rejection ends with a stopped step. Neither grants execution. Malformed input returns 422. Reuse, expiry or changed intent returns 409. Missing session returns 401 and another owner returns 403. |
| GET /v1/jobs/{id}/steps | Read AgentStepEvent SSE after `Last-Event-ID` (default 0). The bounded feed ends at input or terminal state. Reconnect after a command. Persist the step map and cursor together or replay from zero. Reject gaps, discard stale revisions and reconcile revision changes against the Job. The legacy /events feed remains JobEvent only. Use one projection per cursor. |
| POST /v1/jobs/{id}/commands | Stop using the existing three-field command with the expected version and `agent-stop:<positive safe integer>` key. The first Stop is terminal. Retry the identical request after a lost response to obtain the persisted Job receipt. Never infer acknowledgement from a step or snapshot. |
| DELETE /v1/jobs/{id} | Delete a finished preview and associated approvals and steps through existing owned history deletion. |

The existing database bootstrap adds `agent_approvals` and `agent_steps` without rebuilding existing tables. SQLite connections verify WAL and request FULL synchronization. Each write acquires the existing immediate transaction. A Stop increments the job version and records the revocation, two control events and deduplicated response before acknowledgement. A decision that wins the lock first can only record an inert result. A later Stop still fences the job. A failed commit has no successful receipt. If a reply is lost, inspect authenticated status and steps before taking any further action. Never retry an external write on that basis.

`PEBBLE_KILL_SWITCH` independently blocks issuance and decisions. A changed privacy generation invalidates pending intent. A valid owner session authenticates a simulation decision. It does not attest a physical click. A live release would require reviewed desktop consent, durable offline command correlation, an independent operator fence, grant rechecks, cancellation of in-flight work and provider-specific reconciliation of uncertain outcomes. No exactly-once external delivery is claimed.
