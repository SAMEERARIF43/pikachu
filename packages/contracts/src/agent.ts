import { createHash, verify, type KeyObject } from "node:crypto";
import {
  parse,
  type AgentStepEvent,
  type AgentSurfaceTier,
  type Job,
  type StopKillCommand,
} from "./index.ts";

type Availability = "available" | "unsupported" | "blocked";

// Trusted local policy inputs only. A denial must never select a weaker fallback.
export function selectSurface(policy: {
  structured_tool: Availability;
  windows_uia: Availability;
  vision_opt_in: boolean;
  eligible_visible_task: boolean;
}): AgentSurfaceTier {
  for (const tier of ["structured_tool", "windows_uia"] as const) {
    if (policy[tier] === "available") return tier;
    if (policy[tier] !== "unsupported") throw new Error("Surface blocked");
  }
  if (policy.vision_opt_in === true && policy.eligible_visible_task === true) return "opt_in_local_vision";
  throw new Error("No eligible surface");
}

function checkRevision(job: Job, id: string, revision: number) {
  if (job.job_id !== id || job.version !== revision) throw new Error("Wrong job or stale revision");
}

type Phase = AgentStepEvent["type"];
const transitions: Record<Phase, readonly Phase[]> = {
  proposed: ["awaiting_approval", "executing", "blocked", "stopped", "failed"],
  awaiting_approval: ["executing", "blocked", "stopped", "failed"],
  executing: ["completed", "blocked", "stopped", "failed"],
  completed: [],
  stopped: [],
  failed: [],
  blocked: [],
};

// Rehydrate this projection with the cursor. Step status never authorizes
// dispatch or reconciles a job-wide Stop.
export function acceptAgentStep(job: Job, data: unknown, steps: Map<string, Phase>): Job {
  const event = parse("AgentStepEvent", data);
  checkRevision(job, event.job_id, event.revision);
  if (job.state !== "running" && job.state !== "needs_input") throw new Error("Job inactive");
  if (event.sequence !== job.last_sequence + 1) throw new Error("Out of order event");
  const key = JSON.stringify([job.job_id, job.version, event.step_id]);
  const prior = steps.get(key);
  if (prior === undefined ? event.type !== "proposed" : !transitions[prior].includes(event.type))
    throw new Error("Invalid step transition");
  steps.set(key, event.type);
  return { ...job, last_sequence: event.sequence };
}

// ApprovalRequest contains only ASCII field names, safe integers, strings,
// booleans and ordered arrays. See README for the matching Python encoding.
export function computeApprovalDigest(data: unknown): string {
  const request = parse("ApprovalRequest", data);
  const canonical = JSON.stringify(request, (_, value: unknown) => {
    if (typeof value === "string" && /[\uD800-\uDFFF]/u.test(value)) throw new Error("Invalid Unicode");
    if (value && typeof value === "object" && !Array.isArray(value))
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return value;
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

// Trusted backend dependency, never deserialized from a client. load and
// claim run in the same transaction as permission checks and dispatch intent.
export interface ApprovalLedger {
  readonly publicKey: KeyObject;
  readonly user_id: string;
  readonly workspace_id: string;
  readonly account_id: string;
  load(approvalId: string): unknown;
  claim(approvalId: string, digest: string, decision: "approve" | "reject"): boolean;
}

export function consumeDecision(
  job: Job,
  current: unknown,
  data: unknown,
  ledger: ApprovalLedger,
  nowUtc: string,
): boolean {
  if (job.state !== "running" && job.state !== "needs_input") throw new Error("Approval unavailable");
  const decision = parse("ApprovalDecision", data);
  checkRevision(job, decision.job_id, decision.job_revision);
  const { request, action_digest, signature } = parse("ApprovalRecord", ledger.load(decision.approval_id));
  checkRevision(job, request.job_id, request.job_revision);
  if (
    request.approval_id !== decision.approval_id ||
    request.user_id !== ledger.user_id ||
    request.workspace_id !== ledger.workspace_id ||
    request.account_id !== ledger.account_id ||
    action_digest !== computeApprovalDigest(request) ||
    action_digest !== computeApprovalDigest(current) ||
    ledger.publicKey.type !== "public" ||
    ledger.publicKey.asymmetricKeyType !== "ed25519" ||
    !verify(
      null,
      Buffer.from("pebble.approval.v1:" + action_digest),
      ledger.publicKey,
      Buffer.from(signature, "hex"),
    )
  )
    throw new Error("Unverified approval or changed intent");

  const start = Date.parse(request.issued_at_utc);
  const expiry = Date.parse(request.expires_at_utc);
  const decided = Date.parse(decision.decided_at_utc);
  const now = Date.parse(nowUtc);
  if (!(start <= decided && decided <= now && now < expiry && expiry - start <= 600_000))
    throw new Error("Invalid or expired approval");
  if (ledger.claim(decision.approval_id, action_digest, decision.decision) !== true)
    throw new Error("Approval already consumed or revoked");
  return decision.decision === "approve";
}

// The operator channel must be authenticated independently of the origin
// string. Maintain the high-water mark per authenticated client across restarts.
export function validateStop(
  job: Job,
  data: unknown,
  lastKey: number,
  channel: "user" | "operator" = "user",
): { job: Job; command: StopKillCommand } {
  const command = parse("StopKillCommand", data);
  if (command.origin === "operator_kill_switch" && channel !== "operator")
    throw new Error("Operator channel required");
  if ("job_id" in command) checkRevision(job, command.job_id, command.job_revision);
  if (!Number.isSafeInteger(lastKey) || lastKey < 0 || command.client_command_key <= lastKey)
    throw new Error("Stale command");
  return { job: { ...job, state: job.state === "stopped" ? "stopped" : "stopping" }, command };
}

// The current backend accepts only the following three fields. Keep the
// local envelope with the request, including across idempotent retries.
function localStop(data: unknown) {
  const command = parse("StopKillCommand", data);
  if (!("job_id" in command)) throw new Error("Operator stop is not a job command");
  return command;
}
export function toStopCommand(data: unknown) {
  const command = localStop(data);
  return {
    command: "stop",
    command_key: "agent-stop:" + command.client_command_key,
    expected_version: command.job_revision,
  } as const;
}

export function fromStopResponse(pending: unknown, data: unknown, acknowledged_at_utc: string) {
  const { job_revision, ...command } = localStop(pending);
  const result = parse("Job", data);
  if (result.state !== "stopped" || result.job_id !== command.job_id || result.version !== job_revision + 1)
    throw new Error("Unexpected stop result");
  return parse("StopKillReceipt", {
    ...command,
    requested_revision: job_revision,
    resulting_revision: result.version,
    last_sequence: result.last_sequence,
    halted: true,
    acknowledged_at_utc,
  });
}

export function acceptStopReceipt(
  job: Job,
  pending: unknown,
  data: unknown,
  channel: "user" | "operator" = "user",
): Job {
  if (job.state !== "stopping") throw new Error("No pending stop");
  const command = parse("StopKillCommand", pending);
  if (command.origin === "operator_kill_switch" && channel !== "operator")
    throw new Error("Operator channel required");
  const receipt = parse("StopKillReceipt", data);
  if (
    command.origin !== receipt.origin ||
    command.client_command_key !== receipt.client_command_key ||
    command.requested_at_utc !== receipt.requested_at_utc ||
    !(Date.parse(receipt.acknowledged_at_utc) >= Date.parse(command.requested_at_utc))
  )
    throw new Error("Stop unconfirmed");
  if (command.origin === "operator_kill_switch") return { ...job, state: "stopped" };
  checkRevision(job, command.job_id, command.job_revision);
  if (
    !("job_id" in receipt) ||
    receipt.job_id !== job.job_id ||
    receipt.requested_revision !== job.version ||
    receipt.resulting_revision !== job.version + 1 ||
    receipt.last_sequence < job.last_sequence + 2
  )
    throw new Error("Stop revision or cursor mismatch");
  return {
    ...job,
    state: "stopped",
    version: receipt.resulting_revision,
    last_sequence: receipt.last_sequence,
  };
}
