import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse, schema, verifyTimings } from "./index.ts";

const job = parse("Job", { job_id: "demo", version: 1, state: "queued", last_sequence: 0 });
const scope = { job_id: job.job_id, revision: job.version };

test("published JSON Schema matches the TypeScript definitions", () => {
  const file = new URL("../schema.json", import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), JSON.parse(JSON.stringify(schema)));
});

test("jobs use the canonical states and positive safe integer versions", () => {
  for (const state of [
    "sending", "offline", "queued", "running", "needs_input", "pausing",
    "paused", "stopping", "stopped", "partial", "failed", "completed",
  ]) parse("Job", { ...job, state });
  assert.throws(() => parse("Job", { ...job, state: "done" }));
  for (const version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parse("Job", { ...job, version }));
  }
});

test("events require the full UTC envelope except for the optional artifact", () => {
  const event = {
    ...scope, sequence: 1, timestamp_utc: "2026-06-09T16:00:00Z",
    type: "queued", step: "request", display_key: "job.queued",
  };
  parse("JobEvent", event);
  parse("JobEvent", { ...event, artifact_id: "brief" });
  for (const field of Object.keys(event)) {
    assert.throws(() => parse("JobEvent", { ...event, [field]: undefined }));
  }
  for (const invalid of [
    { timestamp_utc: "2026-06-09T09:00:00-07:00" }, { timestamp_utc: "2026-02-30T12:00:00Z" },
    { sequence: 0 }, { revision: -1 }, { type: "unknown" }, { artifact_id: "" },
  ]) assert.throws(() => parse("JobEvent", { ...event, ...invalid }));
});

test("a private draft cannot carry a provider message_id, even null", () => {
  const draft = parse("PrivateDraft", {
    ...scope, kind: "private", recipient: "alex@example.com",
    subject: "Review", body: "Can we confirm Monday?", source_ids: ["nw-new"],
  });
  for (const message_id of ["provider-1", null]) {
    assert.throws(() => parse("PrivateDraft", { ...draft, message_id }));
  }
});

test("client timing rejects negative durations, regressions and repeated milestones", () => {
  const reaction = { ...scope, type: "local_reaction", elapsed_ms: 1.5 };
  const receipt = { ...scope, type: "receipt", elapsed_ms: 2 };
  verifyTimings(job, [reaction, receipt]);
  assert.throws(() => verifyTimings(job, [{ ...reaction, elapsed_ms: -1 }]));
  assert.throws(() => verifyTimings(job, [reaction, { ...receipt, elapsed_ms: 1 }]));
  assert.throws(() => verifyTimings(job, [receipt, { ...reaction, elapsed_ms: 3 }]));
  assert.throws(() => verifyTimings(job, [reaction, reaction]));
});
