import { isDeepStrictEqual } from "node:util";
import { parse, type AgentSurfaceTier, type Job, type StopKillCommand } from "./index.ts";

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

// Only advance the SSE cursor. A completed step does not verify the whole job.
export function acceptAgentStep(job: Job, data: unknown): Job {
  const event = parse("AgentStepEvent", data);
  checkRevision(job, event.job_id, event.revision);
  if (job.state === "stopped" || (job.state === "stopping" && event.type !== "stopped"))
    throw new Error("Job stopped");
  if (event.sequence !== job.last_sequence + 1) throw new Error("Out of order event");
  return { ...job, last_sequence: event.sequence, state: event.type === "stopped" ? "stopped" : job.state };
}

// Caller supplies an immutable issued snapshot and independently reconstructs
// current intent under the authenticated user, workspace, grants and policy.
// Only accept decisions from the human review channel. Persist consumption and
// dispatch intent atomically in the trusted ledger. No wire message is authority.
export function consumeDecision(
  job: Job,
  issued: unknown,
  current: unknown,
  data: unknown,
  consumed: Set<string>,
  nowUtc: string,
): boolean {
  if (job.state !== "running" && job.state !== "needs_input") throw new Error("Approval unavailable");
  const request = parse("ApprovalRequest", issued);
  const decision = parse("ApprovalDecision", data);
  checkRevision(job, request.job_id, request.job_revision);
  checkRevision(job, decision.job_id, decision.job_revision);
  if (
    request.approval_id !== decision.approval_id ||
    consumed.has(decision.approval_id) ||
    !isDeepStrictEqual(request, parse("ApprovalRequest", current))
  ) {
    throw new Error("Approval replay or changed intent");
  }

  const start = Date.parse(request.issued_at_utc);
  const expiry = Date.parse(request.expires_at_utc);
  const decided = Date.parse(decision.decided_at_utc);
  const now = Date.parse(nowUtc);
  if (!(start <= decided && decided <= now && now < expiry && expiry - start <= 600_000))
    throw new Error("Invalid or expired approval");
  consumed.add(decision.approval_id);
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

// Apply a confirmed operator receipt to every affected job. Keep the caller's
// pending stop fence in place until a matching acknowledgement is received.
export function acceptStopReceipt(job: Job, pending: unknown, data: unknown): Job {
  if (job.state !== "stopping") throw new Error("No pending stop");
  const command = parse("StopKillCommand", pending);
  const { halted, acknowledged_at_utc, ...echo } = parse("StopKillReceipt", data);
  if ("job_id" in command) checkRevision(job, command.job_id, command.job_revision);
  if (
    !halted ||
    !isDeepStrictEqual(command, echo) ||
    !(Date.parse(acknowledged_at_utc) >= Date.parse(command.requested_at_utc))
  )
    throw new Error("Stop unconfirmed");
  return { ...job, state: "stopped" };
}
