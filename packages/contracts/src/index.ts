import { Ajv } from "ajv";
import formats from "ajv-formats";
import type { Static } from "@sinclair/typebox";
import { schema, type definitions, type Job, type JobEvent, type MeetingBrief,
  type TimingEvent } from "./schema.ts";

export * from "./schema.ts";

const ajv = new Ajv({ strict: true, ownProperties: true });
formats.default(ajv);
ajv.addSchema(schema);

type Contracts = typeof definitions;
export function parse<K extends keyof Contracts>(name: K, data: unknown): Static<Contracts[K]> {
  const validate = ajv.getSchema<Static<Contracts[K]>>(schema.$id + "#/definitions/" + name);
  if (!validate || !validate(data)) {
    throw new Error(name + ": " + ajv.errorsText(validate?.errors));
  }
  return data as Static<Contracts[K]>;
}

// Revisions track changes of intent. Ordinary progress advances only the job-wide cursor.
export function redirect(job: Job, expectedVersion: number): Job {
  if (job.state === "stopped" || job.state === "stopping") throw new Error("Job stopped");
  if (job.version !== expectedVersion) throw new Error("Version conflict");
  return parse("Job", { ...job, version: job.version + 1, state: "queued" });
}

function checkScope(job: Job, item: Pick<JobEvent, "job_id" | "revision">) {
  if (item.job_id !== job.job_id || item.revision !== job.version) {
    throw new Error("Wrong job or stale revision");
  }
}

export function acceptEvent(job: Job, data: unknown): Job {
  if (job.state === "stopped" || job.state === "stopping") throw new Error("Job stopped");
  const event = parse("JobEvent", data);
  checkScope(job, event);
  if (event.sequence !== job.last_sequence + 1) throw new Error("Out of order event");
  const states: Record<JobEvent["type"], Job["state"]> = {
    queued: "queued", step_started: "running", evidence_ready: "running",
    input_needed: "needs_input", delayed: job.state, pausing: "pausing", paused: "paused",
    resumed: "running", stopping: "stopping", stopped: "stopped", partial: "partial",
    failed: "failed", completed: "completed",
  };
  const state = states[event.type];
  return parse("Job", { ...job, last_sequence: event.sequence, state });
}

// Pass IDs retrieved for this specific revision, never the brief's own list of IDs.
export function verifyBrief(job: Job, data: unknown, retrieved: ReadonlySet<string>): MeetingBrief {
  if (job.state === "stopped" || job.state === "stopping") throw new Error("Job stopped");
  const brief = parse("MeetingBrief", data);
  checkScope(job, brief);
  if (brief.draft) checkScope(job, brief.draft);
  const sources = new Map(brief.evidence.map(item => [item.source_id, item]));
  if (sources.size !== brief.evidence.length) throw new Error("Duplicate evidence");
  for (const source of sources.keys()) {
    if (!retrieved.has(source)) throw new Error("Unsupported source ID: " + source);
  }
  if (sources.get(brief.meeting.event_id)?.kind !== "calendar") {
    throw new Error("Missing calendar evidence");
  }
  const claims = [brief.last_decision, ...brief.commitments, brief.draft];
  for (const claim of claims) {
    for (const source of claim?.source_ids ?? []) {
      if (!sources.has(source)) throw new Error("Unsupported source ID: " + source);
    }
  }
  return brief;
}

const order: TimingEvent["type"][] = [
  "local_reaction", "receipt", "first_evidence", "verified_completion",
];
export function verifyTimings(job: Job, samples: readonly unknown[]): void {
  let previous = -1;
  let elapsed = 0;
  for (const sample of samples) {
    const timing = parse("TimingEvent", sample);
    checkScope(job, timing);
    const index = order.indexOf(timing.type);
    if (index <= previous || timing.elapsed_ms < elapsed) throw new Error("Invalid timing order");
    previous = index;
    elapsed = timing.elapsed_ms;
  }
}

export * from "./agent.ts";
