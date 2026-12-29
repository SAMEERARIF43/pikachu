import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  acceptAgentStep,
  acceptStopReceipt,
  consumeDecision,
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
  step: "review",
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
const receipt = { ...stop, halted: true, acknowledged_at_utc: now };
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

test("T06 trusted current intent must match every field, including account, target and digest", () => {
  for (const patch of [
    { inputs_hash: "b".repeat(64) },
    { target: control },
    { account_id: "other" },
    { workspace_id: "other" },
    { user_id: "other" },
    { proposed_effect: "Different effect" },
    { inputs_summary: "New CC" },
  ])
    assert.throws(() => consumeDecision(job, request, { ...request, ...patch }, decision, new Set(), now));
  for (const patch of [{ approval_id: "other" }, { job_id: "other" }, { job_revision: 1 }])
    assert.throws(() => consumeDecision(job, request, request, { ...decision, ...patch }, new Set(), now));
  assert.throws(() => consumeDecision({ ...job, version: 3 }, request, request, decision, new Set(), now));
});

test("approval and rejection both consume the ID once; rejecting never authorizes", () => {
  for (const choice of ["approve", "reject"]) {
    const used = new Set<string>();
    assert.equal(
      consumeDecision(job, request, request, { ...decision, decision: choice }, used, now),
      choice === "approve",
    );
    assert.throws(() => consumeDecision(job, request, request, decision, used, now));
  }
});

test("expiry uses trusted time, including the ten-minute ceiling", () => {
  for (const patch of [
    { expires_at_utc: "2026-06-09T16:10:01Z" },
    { issued_at_utc: "2026-06-09T16:01:00Z" },
  ]) {
    const altered = { ...request, ...patch };
    assert.throws(() => consumeDecision(job, altered, altered, decision, new Set(), now));
  }
  assert.throws(() => consumeDecision(job, request, request, decision, new Set(), request.expires_at_utc));
  assert.throws(() =>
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
  for (const type of ["proposed", "awaiting_approval", "executing", "completed", "stopped", "failed"])
    assert.equal(acceptAgentStep(job, { ...event, type }).last_sequence, 5);
  for (const patch of [
    { sequence: 4 },
    { sequence: 6 },
    { revision: 1 },
    { job_id: "other" },
    { type: "approved" },
  ])
    assert.throws(() => acceptAgentStep(job, { ...event, ...patch }));
  assert.equal(acceptAgentStep(job, { ...event, type: "stopped" }).state, "stopped");
});

test("T07 every user stop fences further steps and approvals, including after reconnect", () => {
  for (const origin of ["workspace", "companion_launcher", "native_tray", "global_shortcut"]) {
    const pending = validateStop(job, { ...stop, origin }, 2);
    const halted = acceptStopReceipt(pending.job, pending.command, { ...receipt, origin });
    assert.equal(halted.state, "stopped");
    assert.throws(() => acceptAgentStep(halted, event));
    assert.throws(() => consumeDecision(halted, request, request, decision, new Set(), now));
  }
  assert.throws(() => acceptAgentStep({ ...job, state: "stopping" }, event));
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
    acceptStopReceipt(pending, command, { ...command, halted: true, acknowledged_at_utc: now }).state,
    "stopped",
  );
});

test("published Draft 7 wire definitions match the TypeBox source byte for byte", () => {
  assert.equal(schema.$schema, "http://json-schema.org/draft-07/schema#");
  assert.equal(
    readFileSync(new URL("../schema.json", import.meta.url), "utf8"),
    JSON.stringify(schema, null, 2) + "\n",
  );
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

test("a user cannot claim operator authority, and a pending stop fences decisions immediately", () => {
  const global = {
    origin: "operator_kill_switch",
    scope: "global",
    client_command_key: 4,
    requested_at_utc: now,
  };
  assert.throws(() => validateStop(job, global, 2));
  const pending = validateStop(job, stop, 2);
  assert.equal(pending.job.state, "stopping");
  assert.throws(() => consumeDecision(pending.job, request, request, decision, new Set(), now));
  assert.throws(() => acceptAgentStep(pending.job, event));
});
