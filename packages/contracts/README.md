# Phase 5 integration contract

These definitions do not enable execution. Keep dispatch disabled until the authenticated backend implements the transactional checks below. Validate each payload against its named Draft 7 definition with format checks. A match against the root union does not establish message type or authority.

## Stop and replay

1. Authenticate the owner and allocate a positive safe integer `client_command_key` monotonically across all clients of this job. Persist the high-water mark, exact pending command, original job revision and cursor, and the `stopping` fence before transport. Preserve them across offline retries and restart. Do not overwrite the pending job with ordinary SSE or stale snapshots. Keep Stop pending on timeout, failure or conflict.
2. POST `toStopCommand(pending.command)` to `/v1/jobs/{job_id}/commands`. For key 3 at revision 2 the entire body is `{"command":"stop","command_key":"agent-stop:3","expected_version":2}`. Reserve this key namespace. Retry the identical body and key. Do not allocate another command on lost acknowledgement. The ledger deduplicates by job and key and conflicts on different payloads. Persist the fingerprint and result with the stop in one SQLite WAL transaction.
3. The authenticated response is a `Job`. It does not echo the key. Only the transport that sent the command may correlate this response with its original pending envelope. Use `fromStopResponse(command, response, receivedUtc)`, then `acceptStopReceipt(pending.job, command, receipt)`. The receipt is a local projection. Validate requested revision N, resulting revision N+1, state stopped and at least two additional cursor positions for stopping and stopped. Attach the receipt to the pre-Stop job and adopt the returned revision and cursor together. Never use an unrelated snapshot as proof. Resolve conflicts against authoritative command history or keep the fence pending.
4. Operator kill is a separate trusted channel for both request and acknowledgement. Never expose an operator command through the job endpoint. The system-wide fence must block new dispatch and cover every active job. An operator receipt asserts no per-job revision bump. Persist the operator fence independently of individual job receipts.

## Step stream

The existing `GET /v1/jobs/{job_id}/events` returns only `JobEvent` rows with numeric SSE IDs. Continue decoding those rows unchanged. Never post an `AgentStepEvent` as a legacy event or infer provenance or approval from a display key.

A future agent stream must supply the full named envelope. Map job_id, revision, timestamp_utc, display_key and sequence directly, and step_id to the stable step identifier (legacy field step). The agent type describes one step. For example, executing corresponds to step_started for display, but completed does not imply job completion. There is no lossless legacy representation of surface, provenance or blocked reason. Use one authoritative ordering per job and consume each sequence once, never both projections. Resume from the last committed sequence with Last-Event-ID.

Persist the step state map from `acceptAgentStep` with that cursor, keyed by the JSON tuple of job ID, revision and step ID. Restore or rebuild it from complete trusted history before resuming. Reject incomplete history. A step must start at proposed. All terminal outcomes are final for that tuple. A stopped step cannot acknowledge a job Stop. Events are observational and never issue tool permissions.

## Immutable approval records

The server issues a new immutable ApprovalRecord for each proposal. The user sends only ApprovalDecision over an authenticated human interaction channel. Never accept signed records, trusted keys, account bindings, time or policy decisions supplied by that client as the source of authority.

### Browser and Node consumers

Import helpers from `@pikachu/contracts`. The browser condition resolves `#validation` to the desktop's precompiled `virtual:contract-validators` module. Other browser bundles must supply that same build-time module. Only the Node condition loads runtime AJV. Keep the WebView CSP unchanged. No Node crypto, Buffer or runtime code generation is needed in the browser graph.

Await `computeActionInputsHash(inputs)`, `computeApprovalDigest(request)`, `verifyApprovalRecord(record, pinnedKeyHex)` and `consumeDecision(job, current, decision, ledger, nowUtc)`. The last argument is a trusted clock **function** returning UTC after verification. The ledger pins the 32-byte raw Ed25519 public key as 64 lowercase hex digits. A missing secure context, unavailable Web Crypto algorithm, rejected promise or false result must deny dispatch. Only the trusted server consumes decisions. Browser verification never confers authority.

### Canonical bytes and wire parsing

Compute `inputs_hash` from the entire structured action-input object, including recipients, attachments, exact content and provider version. Use the same operation-specific field set on issuer and verifier. Compute `action_digest` over every validated ApprovalRequest field including `inputs_hash`, target, risk, effect, user, account, workspace, revision, issuance and expiry. The signature and digest fields belong to the enclosing record and are excluded from these bytes.

Both hashes use lowercase SHA-256 over UTF-8 without BOM. Recursively order keys by Unicode scalar value, including numeric-looking keys. Keep array order and exact Unicode spelling without normalization. Use compact JSON, literal Unicode, standard JSON quote, backslash and control escapes, and no whitespace outside strings. Permit null, booleans, strings, dense arrays, string-keyed objects and signed safe integers only. Encode negative zero as zero. Reject duplicate keys, lone surrogates, decimals, exponents, unsafe integers, missing values and non-finite numbers.

Use `parseCanonicalJson(raw)` on raw JSON before schema validation. JS loses the distinction between 2 and 2.0 after ordinary JSON.parse. Python Draft 7 also considers 2.0 integral. Enforce integer types separately, even on schema-valid input. Use a duplicate-rejecting object_pairs_hook when loading untrusted Python JSON. Recursively check every number as in [the Python verifier](vectors/verify.py). JSON booleans are allowed in inputs but never in integer fields.

```python
def require_integer(v):
    if isinstance(v, bool) or not isinstance(v, int) or abs(v) > 2**53 - 1:
        raise ValueError("Expected safe integer")

require_integer(request["job_revision"])
encoded = json.dumps(request, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
action_digest = hashlib.sha256(encoded.encode("utf-8")).hexdigest()
```

Run `python -B packages/contracts/vectors/verify.py` with the API dependencies to check the [shared vectors](vectors/phase5-canonicalization.json). The fixture contains a public verification key only.

- Sign the UTF-8 bytes of `pebble.approval.v1:` followed by the lowercase hex digest with the server's Ed25519 private key. Store the signature as lowercase hex. Keep the private key outside clients and logs. Pin the trusted public key independently. Reject missing, modified or unverified records. A signature authenticates issuance only.

## Required SQLite WAL enforcement before dispatch

Implement ApprovalLedger on the authenticated server. A process-local set or cached copy cannot enforce single use.

- In a single write transaction, load by unique approval_id and authenticated owner, workspace and account. Recheck the current job revision, pending stops, kill switch, provider permissions, privacy exclusions and budget. Reconstruct current intent independently, retaining immutable issuance metadata. Enforce trusted expiry of at most ten minutes. Revoke on edit, revocation or redirect.
- Verify the record and decision, then conditionally claim exactly one unconsumed, unrevoked row matching ID, owner, digest and revision. Store the decision and consumed time for rejection as well as approval. At claim time atomically recheck the current authoritative revision, intent digest, owner, grants, expiry and Stop/Kill fences, including changes during Web Crypto awaits. A zero-row update, concurrent replay or storage failure must fail closed. Never reissue an ID.
- Commit the claim and a unique dispatch intent together only for approval. Recheck fences before effects. Reconcile unknown provider outcomes under the same idempotency key. Never blindly repeat a write.
- Test concurrent decisions, lost replies, command replay, crash recovery and restart against the real ledger. No contract helper provides a database, authenticates network clients or executes actions.
