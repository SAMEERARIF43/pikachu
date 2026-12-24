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

export const definitions = {
  JobState, Job, JobEvent, TimingEvent, Evidence, Meeting, PrivateDraft, MeetingBrief, Scenario,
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
