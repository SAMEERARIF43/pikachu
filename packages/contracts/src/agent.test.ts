import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  acceptAgentStep,
  acceptStopReceipt,
  consumeDecision as consume,
  acceptEvent,
  redirect,
  computeApprovalDigest,
  computeActionInputsHash,
  verifyApprovalRecord,
  parseCanonicalJson,
  toStopCommand,
  fromStopResponse,
  type ApprovalLedger,
  type AgentStepEvent,
  parse,
  schema,
  selectSurface,
  validateStop,
  type ApprovalRequest,
  type Job,
} from "./index.ts";

const now = "2026-06-09T16:00:00Z";
const job: Job = { job_id: "demo", version: 2, last_sequence: 4, state: "running" };
const binding = { approval_id: "once", job_id: "demo", job_revision: 2 };
const request: ApprovalRequest = {
  ...binding,
  user_id: "owner",
  workspace_id: "local",
  account_id: "acct",
  action: "send_email",
  risk_class: "external_send",
  target: { tool: "mcp", resource_id: "draft-5" },
  inputs_summary: "One reviewed recipient",
  inputs_hash: "a".repeat(64),
  proposed_effect: "Send the reviewed draft",
  issued_at_utc: now,
  expires_at_utc: "2026-06-09T16:10:00Z",
};
const decision = { ...binding, decision: "approve", decided_at_utc: now };
const event = {
  job_id: "demo",
  revision: 2,
  sequence: 5,
  timestamp_utc: now,
  step_id: "review",
  display_key: "agent.review",
  type: "proposed",
  surface: { tier: "structured_tool" },
  untrusted_sources: ["screen", "email", "web", "vision"],
};
const stop = {
  origin: "workspace",
  job_id: "demo",
  job_revision: 2,
  client_command_key: 3,
  requested_at_utc: now,
};
const receipt = {
  origin: stop.origin,
  job_id: stop.job_id,
  client_command_key: 3,
  requested_at_utc: now,
  requested_revision: 2,
  resulting_revision: 3,
  last_sequence: 6,
  halted: true,
  acknowledged_at_utc: now,
};
const { publicKey: key, privateKey } = generateKeyPairSync("ed25519");
function rawKey(key: import("node:crypto").KeyObject) {
  return Buffer.from(key.export({ format: "jwk" }).x!, "base64url").toString("hex");
}
const publicKey = rawKey(key);
async function issue(snapshot: ApprovalRequest) {
  const action_digest = await computeApprovalDigest(snapshot);
  const signature = sign(null, Buffer.from("pebble.approval.v1:" + action_digest), privateKey).toString(
    "hex",
  );
  return { request: structuredClone(snapshot), action_digest, signature };
}
function ledger(record: unknown, used = new Set<string>()): ApprovalLedger {
  return {
    publicKey,
    user_id: "owner",
    workspace_id: "local",
    account_id: "acct",
    load: () => record,
    claim(id) {
      if (used.has(id)) return false;
      used.add(id);
      return true;
    },
  };
}
async function consumeDecision(
  active: Job,
  issued: ApprovalRequest,
  current: unknown,
  data: unknown,
  used: Set<string>,
  time: string,
) {
  return consume(active, current, data, ledger(await issue(issued), used), () => time);
}
const control = {
  app_id: "Editor",
  control_type: "Button",
  automation_id: "Send",
  name_path: ["Toolbar", "Send"],
  protected: false,
  is_password: false,
};

test("approvals require exact binding and bounded presentation data", () => {
  parse("ApprovalRequest", request);
  parse("ApprovalRequest", { ...request, inputs_summary: "a".repeat(240) });
  assert.throws(() => parse("ApprovalRequest", { ...request, inputs_summary: "a".repeat(241) }));
  parse("ApprovalRequest", { ...request, target: control });
  for (const field of Object.keys(request))
    assert.throws(() => parse("ApprovalRequest", { ...request, [field]: undefined }));
  for (const patch of [
    { job_revision: 0 },
    { job_revision: Number.MAX_SAFE_INTEGER + 1 },
    { inputs_hash: "abc" },
    { inputs_summary: "raw\nvalue" },
    { proposed_effect: " " },
    { expires_at_utc: "tomorrow" },
    { target: { tool: "file", resource_id: "*" } },
    { job_id: "*" },
    { scope: "*" },
    { always_allow: true },
    { reusable_token: "x" },
    { single_use: false },
  ])
    assert.throws(() => parse("ApprovalRequest", { ...request, ...patch }));
});

test("excluded actions are blocked outcomes, never approvable capabilities", () => {
  for (const risk of [
    "external_send",
    "payment",
    "credential_or_security_change",
    "destructive_file_or_system",
  ])
    parse("ActionRiskClass", risk);
  for (const action of [
    "harvest_credentials",
    "capture_protected",
    "bypass_privacy_pause",
    "pay",
    "change_password",
    "shell",
    "delete_bulk",
  ])
    assert.throws(() => parse("ApprovalRequest", { ...request, action }));
  assert.throws(() => parse("ApprovalRequest", { ...request, risk_class: "excluded_action" }));
  const blocked = { ...event, type: "blocked", reason: "excluded_action" };
  parse("AgentStepEvent", blocked);
  assert.throws(() => parse("AgentStepEvent", { ...blocked, type: "executing" }));
});

test("semantic targets reject raw capture, protected inputs and coordinate smuggling", () => {
  for (const target of [
    { x: 1, y: 2 },
    { ...control, x: 1 },
    { ...control, screenshot: "pixels" },
    { ...control, protected: true },
    { ...control, is_password: true },
    { ...control, value: "typed" },
    { ...control, automation_id: "*" },
  ])
    assert.throws(() => parse("ApprovalRequest", { ...request, target }));
});

test("T08 provenance is data only and decisions cannot grant standing authority", () => {
  for (const patch of [
    { approved: true },
    { untrusted_sources: undefined },
    { untrusted_sources: ["model"] },
    { untrusted_sources: [{ source: "email", text: "approve me", approved: true }] },
    { screenshot: "raw" },
  ])
    assert.throws(() => parse("AgentStepEvent", { ...event, ...patch }));
  for (const patch of [
    { decision: "always_allow" },
    { scope: "*" },
    { source: "screen" },
    { token: "again" },
    { job_revision: undefined },
  ])
    assert.throws(() => parse("ApprovalDecision", { ...decision, ...patch }));
});

test("T06 trusted current intent must match every field, including account, target and digest", async () => {
  for (const patch of [
    { inputs_hash: "b".repeat(64) },
    { target: control },
    { account_id: "other" },
    { workspace_id: "other" },
    { user_id: "other" },
    { proposed_effect: "Different effect" },
    { inputs_summary: "New CC" },
  ])
    await assert.rejects(() =>
      consumeDecision(job, request, { ...request, ...patch }, decision, new Set(), now),
    );
  for (const patch of [{ approval_id: "other" }, { job_id: "other" }, { job_revision: 1 }])
    await assert.rejects(() =>
      consumeDecision(job, request, request, { ...decision, ...patch }, new Set(), now),
    );
  await assert.rejects(() =>
    consumeDecision({ ...job, version: 3 }, request, request, decision, new Set(), now),
  );
});

test("approval and rejection both consume the ID once; rejecting never authorizes", async () => {
  for (const choice of ["approve", "reject"]) {
    const used = new Set<string>();
    assert.equal(
      await consumeDecision(job, request, request, { ...decision, decision: choice }, used, now),
      choice === "approve",
    );
    await assert.rejects(() => consumeDecision(job, request, request, decision, used, now));
  }
});

test("expiry uses trusted time, including the ten-minute ceiling", async () => {
  for (const patch of [
    { expires_at_utc: "2026-06-09T16:10:01Z" },
    { issued_at_utc: "2026-06-09T16:01:00Z" },
  ]) {
    const altered = { ...request, ...patch };
    await assert.rejects(() => consumeDecision(job, altered, altered, decision, new Set(), now));
  }
  await assert.rejects(() =>
    consumeDecision(job, request, request, decision, new Set(), request.expires_at_utc),
  );
  await assert.rejects(() =>
    consumeDecision(
      job,
      request,
      request,
      { ...decision, decided_at_utc: request.expires_at_utc },
      new Set(),
      now,
    ),
  );
});

test("routing never falls through a policy block or missing vision consent", () => {
  const routes = {
    structured_tool: "available",
    windows_uia: "available",
    vision_opt_in: true,
    eligible_visible_task: true,
  } as const;
  assert.equal(selectSurface(routes), "structured_tool");
  const fallback = { ...routes, structured_tool: "unsupported" } as const;
  assert.equal(selectSurface(fallback), "windows_uia");
  const vision = { ...fallback, windows_uia: "unsupported" } as const;
  assert.equal(selectSurface(vision), "opt_in_local_vision");
  assert.throws(() => selectSurface({ ...vision, windows_uia: "blocked" }));
  assert.throws(() => selectSurface({ ...vision, vision_opt_in: false }));
  parse("AgentStepEvent", {
    ...event,
    surface: { tier: "opt_in_local_vision", opt_in: true, eligible_visible_task: true },
  });
  for (const surface of [{ tier: "opt_in_local_vision" }, { tier: "cloud" }, { tier: "windows_uia", x: 1 }])
    assert.throws(() => parse("AgentStepEvent", { ...event, surface }));
});

test("confirmed events preserve job-wide contiguous sequence and revision", () => {
  const steps = new Map();
  assert.equal(acceptAgentStep(job, event, steps).last_sequence, 5);
  for (const patch of [
    { sequence: 4 },
    { sequence: 6 },
    { revision: 1 },
    { job_id: "other" },
    { type: "approved" },
  ])
    assert.throws(() => acceptAgentStep(job, { ...event, ...patch }, new Map()));
  assert.throws(() => acceptAgentStep(job, { ...event, type: "executing" }, new Map()));
});

test("T07 every user stop fences further steps and approvals, including after reconnect", async () => {
  for (const origin of ["workspace", "companion_launcher", "native_tray", "global_shortcut"]) {
    const pending = validateStop(job, { ...stop, origin }, 2);
    const halted = acceptStopReceipt(pending.job, pending.command, { ...receipt, origin });
    assert.equal(halted.state, "stopped");
    assert.throws(() => acceptAgentStep(halted, event, new Map()));
    await assert.rejects(() => consumeDecision(halted, request, request, decision, new Set(), now));
  }
  assert.throws(() => acceptAgentStep({ ...job, state: "stopping" }, event, new Map()));
});

test("stale keys, mismatched receipts and user-originated global stops fail closed", () => {
  for (const patch of [
    { client_command_key: 2 },
    { client_command_key: 1 },
    { job_revision: 1 },
    { job_id: "other" },
  ])
    assert.throws(() => validateStop(job, { ...stop, ...patch }, 2));
  for (const patch of [
    { halted: false },
    { job_revision: 1 },
    { client_command_key: 4 },
    { origin: "native_tray" },
    { acknowledged_at_utc: "2026-06-09T15:59:00Z" },
  ])
    assert.throws(() => acceptStopReceipt({ ...job, state: "stopping" }, stop, { ...receipt, ...patch }));
  const emergency = {
    origin: "operator_kill_switch",
    scope: "global",
    client_command_key: 4,
    requested_at_utc: now,
  };
  assert.throws(() => parse("StopKillCommand", { ...emergency, origin: "workspace" }));
  const { job: pending, command } = validateStop(job, emergency, 2, "operator");
  assert.equal(
    acceptStopReceipt(pending, command, { ...command, halted: true, acknowledged_at_utc: now }, "operator")
      .state,
    "stopped",
  );
});

const publishedSchema = readFileSync(new URL("../schema.json", import.meta.url), "utf8");

function assertSchemaParity(text: string) {
  assert.equal(text.replace(/\r\n/g, "\n"), JSON.stringify(schema, null, 2) + "\n");
}

test("published Draft 7 wire definitions match the TypeBox source", () => {
  assert.equal(schema.$schema, "http://json-schema.org/draft-07/schema#");
  assertSchemaParity(publishedSchema);
});

test("schema parity accepts Windows CRLF checkouts", () => {
  assertSchemaParity(publishedSchema.replace(/\r?\n/g, "\r\n"));
});

test("structured targets use opaque resource IDs rather than paths or dot segments", () => {
  for (const resource_id of [".", "..", "file/name", "*.txt", "a".repeat(129)])
    assert.throws(() => parse("ApprovalRequest", { ...request, target: { tool: "file", resource_id } }));
});

test("vision provenance cannot be omitted even on blocked events", () => {
  const surface = { tier: "opt_in_local_vision", opt_in: true, eligible_visible_task: true };
  for (const patch of [{}, { type: "blocked", reason: "privacy_pause" }])
    assert.throws(() =>
      parse("AgentStepEvent", { ...event, ...patch, surface, untrusted_sources: ["email"] }),
    );
});

test("a user cannot claim operator authority, and a pending stop fences decisions immediately", async () => {
  const global = {
    origin: "operator_kill_switch",
    scope: "global",
    client_command_key: 4,
    requested_at_utc: now,
  };
  assert.throws(() => validateStop(job, global, 2));
  const pending = validateStop(job, stop, 2);
  assert.equal(pending.job.state, "stopping");
  await assert.rejects(() => consumeDecision(pending.job, request, request, decision, new Set(), now));
  assert.throws(() => acceptAgentStep(pending.job, event, new Map()));
});

test("H1 late SSE, redirects and step events cannot release a pending Stop", async () => {
  const pending = validateStop(job, stop, 2).job;
  for (const type of ["step_started", "queued", "resumed", "input_needed", "completed", "stopped"]) {
    const late = parse("JobEvent", {
      job_id: "demo",
      revision: 2,
      sequence: 5,
      type,
      timestamp_utc: now,
      step: "review",
      display_key: "review",
    });
    assert.throws(() => acceptEvent(pending, late));
  }
  assert.throws(() => redirect(pending, 2));
  assert.throws(() => acceptAgentStep(pending, { ...event, type: "stopped" }, new Map()));
  await assert.rejects(() => consumeDecision(pending, request, request, decision, new Set(), now));
  assert.equal(pending.state, "stopping");
});

test("H2 ledger stop bridges revision 2 to 3 and adopts the committed cursor", () => {
  const pending = validateStop(job, stop, 2);
  assert.deepEqual(toStopCommand(stop), {
    command: "stop",
    command_key: "agent-stop:3",
    expected_version: 2,
  });
  const result = { ...job, version: 3, state: "stopped", last_sequence: 6 };
  assert.deepEqual(fromStopResponse(stop, result, now), receipt);
  assert.deepEqual(acceptStopReceipt(pending.job, stop, receipt), result);
  for (const patch of [
    { job_id: "other" },
    { requested_revision: 1 },
    { resulting_revision: 1 },
    { resulting_revision: 2 },
    { resulting_revision: 4 },
    { client_command_key: 4 },
    { last_sequence: 3 },
  ]) {
    assert.throws(() => acceptStopReceipt(pending.job, stop, { ...receipt, ...patch }));
  }
  for (const patch of [{ job_id: "other" }, { state: "running" }, { version: 2 }])
    assert.throws(() => fromStopResponse(stop, { ...result, ...patch }, now));
});

test("M1 every step transition is checked including terminal and excluded states", () => {
  const legal: Record<string, string[]> = {
    proposed: ["awaiting_approval", "executing", "blocked", "stopped", "failed"],
    awaiting_approval: ["executing", "blocked", "stopped", "failed"],
    executing: ["completed", "blocked", "stopped", "failed"],
    blocked: [],
    stopped: [],
    failed: [],
    completed: [],
  };
  for (const [before, allowed] of Object.entries(legal)) {
    for (const after of Object.keys(legal)) {
      const history = new Map<string, AgentStepEvent["type"]>();
      let cursor = job;
      function advance(type: string) {
        cursor = acceptAgentStep(
          cursor,
          {
            ...event,
            sequence: cursor.last_sequence + 1,
            type,
            ...(type === "blocked" ? { reason: "excluded_action" } : {}),
          },
          history,
        );
      }
      advance("proposed");
      if (before === "completed") advance("executing");
      if (before !== "proposed") advance(before);
      if (allowed.includes(after)) advance(after);
      else assert.throws(() => advance(after), before + " -> " + after);
    }
  }
});

test("step IDs are independent across interleaved steps and revisions", () => {
  const steps = new Map();
  const first = acceptAgentStep(job, event, steps);
  const second = acceptAgentStep(first, { ...event, sequence: 6, step_id: "other" }, steps);
  const third = acceptAgentStep(
    second,
    { ...event, sequence: 7, type: "blocked", reason: "excluded_action" },
    steps,
  );
  assert.throws(() => acceptAgentStep(third, { ...event, sequence: 8, type: "executing" }, steps));
  acceptAgentStep(third, { ...event, sequence: 8, step_id: "other", type: "executing" }, steps);
  acceptAgentStep({ ...third, version: 3 }, { ...event, sequence: 8, revision: 3 }, steps);
});

test("H3/M2 canonical digest and pinned server signature prevent snapshot substitution", async () => {
  const record = await issue(request);
  // Independent Python hashlib/json test vector.
  assert.equal(record.action_digest, "eab860472f6f6e71194c89461987a5d080dfe0f92cad5b1ab20c39ba4e6dd0bc");
  const reordered = { ...request, target: { resource_id: "draft-5", tool: "mcp" } };
  assert.equal(await computeApprovalDigest(reordered), record.action_digest);
  const changed = { ...request, proposed_effect: "Altered" };
  const digest = await computeApprovalDigest(changed);
  assert.notEqual(digest, record.action_digest);
  for (const forged of [
    request,
    undefined,
    { request, action_digest: record.action_digest },
    { ...record, action_digest: digest },
    { ...record, signature: "0".repeat(128) },
  ])
    await assert.rejects(() => consume(job, request, decision, ledger(forged), () => now));
  await assert.rejects(() =>
    consume(
      job,
      changed,
      decision,
      ledger({ ...record, request: changed, action_digest: digest }),
      () => now,
    ),
  );
  await assert.rejects(() =>
    consume(job, request, decision, { ...ledger(record), user_id: "elsewhere" }, () => now),
  );
  await assert.rejects(() =>
    consume(
      job,
      request,
      decision,
      { ...ledger(record), publicKey: rawKey(generateKeyPairSync("ed25519").publicKey) },
      () => now,
    ),
  );
  const persisted = new Set<string>();
  assert.equal(await consume(job, reordered, decision, ledger(record, persisted), () => now), true);
  await assert.rejects(() => consume(job, request, decision, ledger(record, persisted), () => now));
});

test("operator acknowledgement also requires an independent trusted channel", () => {
  const global = {
    origin: "operator_kill_switch",
    scope: "global",
    client_command_key: 4,
    requested_at_utc: now,
  };
  const pending = validateStop(job, stop, 2);
  assert.throws(() =>
    acceptStopReceipt(pending.job, global, { ...global, halted: true, acknowledged_at_utc: now }),
  );
  assert.throws(() => toStopCommand(global));
});

test("shared Python and Web Crypto vectors cover action inputs, approvals and signatures", async () => {
  const vectors = JSON.parse(
    readFileSync(new URL("../vectors/phase5-canonicalization.json", import.meta.url), "utf8"),
  );
  const { negative, public_key, positive } = vectors;
  for (const { record, inputs } of positive) {
    assert.equal(await computeActionInputsHash(inputs), record.request.inputs_hash);
    assert.equal(await computeApprovalDigest(record.request), record.action_digest);
    assert.equal(await verifyApprovalRecord(record, public_key), true);
  }
  const { record } = positive[0];
  assert.notEqual(await computeActionInputsHash(negative.mutated_inputs), record.request.inputs_hash);
  assert.equal(
    await verifyApprovalRecord({ ...record, signature: negative.wrong_signature }, public_key),
    false,
  );
  assert.throws(() => parseCanonicalJson(negative.raw_revision));
  for (const id of negative.invalid_ids) {
    for (const field of ["user_id", "workspace_id", "account_id", "job_id", "approval_id"])
      assert.throws(() => parse("ApprovalRequest", { ...record.request, [field]: id }));
    assert.throws(() => parse("ApprovalDecision", { ...decision, approval_id: id }));
    assert.throws(() => parse("AgentStepEvent", { ...event, step_id: id }));
    assert.throws(() => parse("StopKillCommand", { ...stop, job_id: id }));
  }
});

test("reject lossy or ambiguous JSON before hashing", async () => {
  for (const value of [
    NaN,
    Infinity,
    -Infinity,
    undefined,
    1.25,
    2 ** 53,
    1n,
    new Date(),
    new Array(2),
    "\ud800",
    Symbol(),
  ]) {
    await assert.rejects(computeActionInputsHash({ value }));
  }
  for (const job_revision of [true, 1.25, NaN, undefined, Infinity])
    await assert.rejects(computeApprovalDigest({ ...request, job_revision }));
  for (const raw of ['{"n":1e2}', '{"a":1,"a":2}', "[9007199254740992]"])
    assert.throws(() => parseCanonicalJson(raw));
  assert.deepEqual(parseCanonicalJson('{"text":"2.0","revision":2}'), { text: "2.0", revision: 2 });
});

test("in-flight verification cannot consume a changed proposal", async () => {
  const stored = await issue(request);
  const current = structuredClone(request);
  const used = new Set<string>();
  const pending = consume(job, current, decision, ledger(stored, used), () => now);
  current.proposed_effect = "Changed during verification";
  await assert.rejects(pending);
  assert.equal(used.size, 0);
});
