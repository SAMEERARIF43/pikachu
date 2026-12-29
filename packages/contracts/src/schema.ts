import { Type as T, type Static, type TProperties, type TSchema } from "@sinclair/typebox";

const record = <P extends TProperties>(properties: P) =>
  T.Object(properties, { additionalProperties: false });
const choices = <const V extends string[]>(...values: V) =>
  T.Unsafe<V[number]>({ type: "string", enum: values });
const ref = <S extends TSchema>(name: string, _target: S) =>
  T.Unsafe<Static<S>>({ $ref: "#/definitions/" + name });

const id = T.String({ pattern: "^[a-zA-Z0-9._-]+$" });
const text = T.String({ pattern: "\\S" });
const positive = T.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const utc = T.String({ format: "date-time", pattern: "Z$" });
const email = T.String({ format: "email" });
const ids = T.Array(id, { minItems: 1, uniqueItems: true });
const nullable = <S extends TSchema>(value: S) => T.Union([value, T.Null()]);
const scoped = { job_id: id, revision: positive };

const JobState = choices(
  "sending", "offline", "queued", "running", "needs_input", "pausing",
  "paused", "stopping", "stopped", "partial", "failed", "completed",
);
const Job = record({
  job_id: id, version: positive, state: ref("JobState", JobState),
  last_sequence: T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
});
const JobEvent = record({
  ...scoped, sequence: positive, timestamp_utc: utc,
  type: choices(
    "queued", "step_started", "evidence_ready", "input_needed", "delayed",
    "pausing", "paused", "resumed", "stopping", "stopped", "partial", "failed", "completed",
  ),
  step: id, display_key: id, artifact_id: T.Optional(id),
});
const TimingEvent = record({
  ...scoped,
  type: choices("local_reaction", "receipt", "first_evidence", "verified_completion"),
  elapsed_ms: T.Number({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
});

const Evidence = record({
  source_id: id, kind: choices("calendar", "gmail"), account: email,
  timestamp_utc: utc, locator: T.String({ format: "uri" }), excerpt: text,
});
const Meeting = record({
  event_id: id, title: text, starts_at_utc: utc, time_zone: text,
  organizer: email, participants: T.Array(email, { minItems: 1, uniqueItems: true }),
});
const PrivateDraft = record({
  ...scoped, kind: T.Literal("private"), recipient: email,
  subject: text, body: text, source_ids: ids, message_id: T.Optional(T.Never()),
});
const MeetingBrief = record({
  ...scoped, artifact_id: id, retrieved_at_utc: utc,
  meeting: ref("Meeting", Meeting),
  last_decision: nullable(record({ statement: text, source_ids: ids })),
  commitments: T.Array(record({
    owner: nullable(text), deliverable: text,
    due_date: nullable(T.String({ format: "date" })), source_ids: ids,
  })),
  suggested_agenda: T.Array(text, { maxItems: 3 }),
  missing_context: T.Array(text),
  evidence: T.Array(ref("Evidence", Evidence), { minItems: 1 }),
  draft: nullable(ref("PrivateDraft", PrivateDraft)),
});

// Test data shares the wire definitions. No real provider account is needed.
const Scenario = record({
  now_utc: utc, time_zone: text, account: email, request: text,
  calendar: T.Array(ref("Meeting", Meeting), { minItems: 1 }),
  messages: T.Array(record({
    source_id: id, sender: email, sent_at_utc: utc, body: text,
  })),
  gmail: choices("granted", "revoked_during_fetch"),
  redirect: T.Optional(record({
    request: text, after_sequence: positive, expected_version: positive,
    late_event: ref("JobEvent", JobEvent),
  })),
  expected: record({
    job: ref("Job", Job),
    choices: T.Array(id, { uniqueItems: true }),
    actions: T.Array(id, { uniqueItems: true }),
    brief: nullable(ref("MeetingBrief", MeetingBrief)),
    events: T.Array(ref("JobEvent", JobEvent), { minItems: 1 }),
    timings: T.Array(ref("TimingEvent", TimingEvent), { minItems: 1 }),
  }),
});

// Stable UIA metadata only. Entry values are represented by typed placeholders.
const identifier = T.String({
  pattern: "^(?!.*(?:[Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]|[Pp][Aa][Ss][Ss][Cc][Oo][Dd][Ee]|[Ss][Ee][Cc][Rr][Ee][Tt]))[A-Za-z0-9_][A-Za-z0-9_. -]{0,79}(?![\\s\\S])",
});
const UIATarget = record({
  app_id: identifier, control_type: choices("Button", "Edit", "MenuItem", "CheckBox", "ComboBox", "ListItem", "TabItem"),
  automation_id: identifier, name_path: T.Array(identifier, { minItems: 1, maxItems: 12 }),
  is_password: T.Literal(false), protected: T.Literal(false),
});
const VariableSlot = record({
  name: T.String({ pattern: "^[a-zA-Z][a-zA-Z0-9_]{0,39}(?![\\s\\S])" }),
  type: choices("string", "integer", "boolean"),
});
const target = ref("UIATarget", UIATarget);
const controls = <const C extends Static<typeof UIATarget>["control_type"][]>(...types: C) =>
  T.Intersect([target, T.Object({ control_type: choices(...types) })]);
const UIAStep = T.Union([
  record({ target, action: T.Literal("focus") }),
  record({ target: controls("Button", "MenuItem"), action: T.Literal("invoke") }),
  record({ target: controls("CheckBox"), action: T.Literal("toggle") }),
  record({ target: controls("ListItem", "TabItem", "ComboBox"), action: T.Literal("select") }),
  record({
    target: controls("Edit", "ComboBox"), action: T.Literal("set_value"),
    slot: ref("VariableSlot", VariableSlot),
  }),
]);
const identity = { playbook_id: id, version: positive };
const bounds = { minItems: 1, maxItems: 100 };
const Playbook = record({
  ...identity, name: T.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9_. -]{0,79}(?![\\s\\S])" }),
  steps: T.Array(ref("UIAStep", UIAStep), bounds),
});
// A generic UIA control can trigger an external effect even when its name looks safe.
const proposal = { step: ref("UIAStep", UIAStep), requires_approval: T.Literal(true) };
const resolved = record({ ...proposal, resolution: T.Literal("resolved") });
const unresolved = record({ ...proposal, resolution: choices("missing", "ambiguous") });
const DryRunPreview = T.Union([
  record({ ...identity, state: T.Literal("ready"), steps: T.Array(resolved, bounds) }),
  record({ ...identity, state: T.Literal("needs_review"),
    steps: T.Array(T.Union([resolved, unresolved]), { ...bounds, contains: unresolved }) }),
]);

export type UIATarget = Static<typeof UIATarget>;
export type VariableSlot = Static<typeof VariableSlot>;
export type UIAStep = Static<typeof UIAStep>;
export type Playbook = Static<typeof Playbook>;
export type DryRunPreview = Static<typeof DryRunPreview>;
// Phase 5 events are observations, never dispatch instructions. Provenance
// lists contain source classes only, never source text or executable payloads.
const AgentSurfaceTier = choices("structured_tool", "windows_uia", "opt_in_local_vision");
const AgentSurface = T.Union([
  record({ tier: choices("structured_tool", "windows_uia") }),
  record({
    tier: T.Literal("opt_in_local_vision"), opt_in: T.Literal(true),
    eligible_visible_task: T.Literal(true),
  }),
]);
// End of input, including in Python re where $ also matches before a final LF.
const agentId = T.String({ pattern: "^[a-zA-Z0-9._-]+(?![\\s\\S])" });
const envelope = {
  job_id: agentId, revision: positive, sequence: positive, timestamp_utc: utc, step_id: agentId, display_key: agentId,
  surface: ref("AgentSurface", AgentSurface),
  untrusted_sources: T.Array(choices("screen", "email", "web", "vision"), { uniqueItems: true, maxItems: 4 }),
};
const AgentStepEvent = T.Union([
  record({ ...envelope, type: choices("proposed", "awaiting_approval", "executing", "completed", "stopped", "failed") }),
  record({
    ...envelope, type: T.Literal("blocked"),
    reason: choices("excluded_action", "privacy_pause", "ineligible_surface", "ambiguous_target",
      "permission_denied", "approval_required", "budget_exhausted", "timeout", "verification_failed", "kill_switch"),
  }),
], {
  if: T.Object({ surface: T.Object({ tier: T.Literal("opt_in_local_vision") }) }),
  then: T.Object({ untrusted_sources: T.Array(T.String(), { contains: T.Literal("vision") }) }),
});

// Risk classification does not grant permission. PRD §11 exclusions remain
// outside the operation allowlist even if the user clicks Approve.
const ActionRiskClass = choices(
  "external_send", "payment", "credential_or_security_change", "destructive_file_or_system",
);
const ApprovalTarget = T.Union([
  record({ tool: choices("cli", "file", "mcp"), resource_id: T.String({ pattern: "^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}(?![\\s\\S])" }) }),
  target,
]);
const binding = { approval_id: agentId, job_id: agentId, job_revision: positive };
// Redacted, single-line display copy only. Never interpolate these into a command.
// The authenticated issuer must redact secrets and bind the full normalized
// action (including recipients, attachments and provider version) by SHA-256.
// Use a bounded pattern so standalone webview validators need no CommonJS length helper.
const summary = T.String({ pattern: "^(?=.*\\S)[^\\x00-\\x1f\\x7f-\\x9f\\u200b-\\u200f\\u2028-\\u202e\\u2066-\\u2069]{1,240}(?![\\s\\S])" });
const intent = {
  ...binding, user_id: agentId, workspace_id: agentId, account_id: agentId,
  target: ref("ApprovalTarget", ApprovalTarget),
  inputs_summary: summary, inputs_hash: T.String({ pattern: "^[a-f0-9]{64}(?![\\s\\S])" }),
  proposed_effect: summary, issued_at_utc: utc, expires_at_utc: utc,
};
const ApprovalRequest = T.Union([
  record({ ...intent, risk_class: T.Literal("external_send"), action: choices("send_email", "send_invite", "share_resource") }),
  record({ ...intent, risk_class: T.Literal("destructive_file_or_system"), action: T.Literal("delete_single_file") }),
]);
const ApprovalRecord = record({
  request: ref("ApprovalRequest", ApprovalRequest),
  action_digest: intent.inputs_hash,
  signature: T.String({ pattern: "^[a-f0-9]{128}(?![\\s\\S])" }),
});
const ApprovalDecision = record({
  ...binding, decision: choices("approve", "reject"), decided_at_utc: utc,
});

const command = { client_command_key: positive, requested_at_utc: utc };
const jobCommand = {
  ...command, origin: choices("workspace", "companion_launcher", "native_tray", "global_shortcut"),
  job_id: agentId,
};
const jobStop = { ...jobCommand, job_revision: positive };
const operatorStop = {
  ...command, origin: T.Literal("operator_kill_switch"), scope: T.Literal("global"),
};
const halt = { halted: T.Literal(true), acknowledged_at_utc: utc };
const StopKillCommand = T.Union([record(jobStop), record(operatorStop)]);
const StopKillReceipt = T.Union([record({
  ...jobCommand, ...halt, requested_revision: positive, resulting_revision: positive,
  last_sequence: positive,
}), record({ ...operatorStop, ...halt })]);

export type AgentSurfaceTier = Static<typeof AgentSurfaceTier>;
export type AgentSurface = Static<typeof AgentSurface>;
export type AgentStepEvent = Static<typeof AgentStepEvent>;
export type ActionRiskClass = Static<typeof ActionRiskClass>;
export type ApprovalTarget = Static<typeof ApprovalTarget>;
export type ApprovalRequest = Static<typeof ApprovalRequest>;
export type ApprovalRecord = Static<typeof ApprovalRecord>;
export type ApprovalDecision = Static<typeof ApprovalDecision>;
export type StopKillCommand = Static<typeof StopKillCommand>;
export type StopKillReceipt = Static<typeof StopKillReceipt>;


export const definitions = {
  UIATarget, VariableSlot, UIAStep, Playbook, DryRunPreview,
  JobState, Job, JobEvent, TimingEvent, Evidence, Meeting, PrivateDraft, MeetingBrief, Scenario,
  AgentSurfaceTier, AgentSurface, AgentStepEvent, ActionRiskClass, ApprovalTarget,
  ApprovalRequest, ApprovalRecord, ApprovalDecision, StopKillCommand, StopKillReceipt,
};
export type JobState = Static<typeof JobState>;
export type Job = Static<typeof Job>;
export type JobEvent = Static<typeof JobEvent>;
export type TimingEvent = Static<typeof TimingEvent>;
export type Evidence = Static<typeof Evidence>;
export type Meeting = Static<typeof Meeting>;
export type PrivateDraft = Static<typeof PrivateDraft>;
export type MeetingBrief = Static<typeof MeetingBrief>;
export type Scenario = Static<typeof Scenario>;

export const schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "urn:pikachu:contracts:v1",
  definitions,
  anyOf: Object.keys(definitions).map(name => ({ $ref: "#/definitions/" + name })),
};
