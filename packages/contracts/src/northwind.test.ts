import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import {
  acceptEvent, parse, redirect, verifyBrief, verifyTimings,
  type Job, type Scenario,
} from "./index.ts";

const directory = new URL("../../../fixtures/northwind/", import.meta.url);
const files = readdirSync(directory).filter(name => name.endsWith(".json")).sort();

function load(name: string): Scenario {
  return parse("Scenario", JSON.parse(readFileSync(new URL(name, directory), "utf8")));
}

test("Northwind contains the four required scenarios", () => {
  assert.deepEqual(files, [
    "ambiguous-meeting.json", "changed-intent.json", "revoked-gmail.json", "standard.json",
  ]);
});

function replay(sample: Scenario) {
  const { expected, redirect: change } = sample;
  let job: Job = { job_id: expected.job.job_id, state: "sending", version: 1, last_sequence: 0 };
  for (const event of expected.events) {
    if (change && job.last_sequence === change.after_sequence) {
      job = redirect(job, change.expected_version);
      assert.equal(job.version, 2);
      assert.throws(() => redirect(job, change.expected_version), /Version conflict/);
      assert.throws(() => acceptEvent(job, change.late_event), /stale revision/);
    }
    job = acceptEvent(job, event);
  }
  assert.deepEqual(job, expected.job);
  for (let revision = 1; revision <= job.version; revision++) {
    const timings = expected.timings.filter(t => t.revision === revision);
    verifyTimings({ ...job, version: revision }, timings);
    const milestones = ["local_reaction", "receipt"];
    if (job.state !== "needs_input") milestones.push("first_evidence");
    if (job.state === "completed" && revision === job.version) milestones.push("verified_completion");
    assert.deepEqual(timings.map(t => t.type), milestones);
  }
  assert.ok(expected.timings.every(t => t.revision <= job.version));
}

for (const name of files) {
  test(name + " validates, replays in order and cites only the selected client's inputs", () => {
    const sample = load(name);
    replay(sample);
    const { brief, job, events } = sample.expected;
    if (!brief) return assert.equal(job.state, "needs_input");

    const target = sample.calendar.find(event => event.event_id === brief.meeting.event_id);
    assert.ok(target, "brief must reference an input calendar event");
    assert.deepEqual(brief.meeting, target);
    const allowed = new Set([target.event_id]);
    if (sample.gmail === "granted") {
      for (const mail of sample.messages) {
        if (mail.sender === target.organizer) allowed.add(mail.source_id);
      }
    }
    verifyBrief(job, brief, allowed);
    assert.equal(events.at(-1)?.artifact_id, brief.artifact_id);
    for (const item of brief.evidence) {
      assert.equal(item.account, sample.account);
      const mail = sample.messages.find(m => m.source_id === item.source_id);
      assert.equal(item.excerpt, item.kind === "calendar" ? target.title : mail?.body);
    }
    if (brief.draft) assert.equal(brief.draft.recipient, target.organizer);
  });
}

test("09:00 Pacific skips the 09:15 stand-up and reconciles Friday to Monday", () => {
  const { now_utc, time_zone, account, calendar, expected, messages } = load("standard.json");
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: time_zone, hour: "2-digit", minute: "2-digit",
  });
  assert.equal(time_zone, "America/Los_Angeles");
  assert.equal(local.format(new Date(now_utc)), "09:00");
  const [internal, northwind, other] = calendar;
  assert.ok(internal && northwind && other);
  assert.equal(local.format(new Date(internal.starts_at_utc)), "09:15");
  assert.equal(internal.organizer.split("@")[1], account.split("@")[1]);
  assert.equal(local.format(new Date(northwind.starts_at_utc)), "10:00");
  assert.match(northwind.organizer, /^alex\.chen@northwind\./);
  assert.match(other.organizer, /^alex\.lee@alpine\./);
  const { brief } = expected;
  assert.equal(expected.job.state, "completed");
  assert.ok(brief?.draft);
  assert.equal(brief.meeting.event_id, "northwind");
  const [old, newer] = messages;
  assert.ok(old && newer && old.sent_at_utc < newer.sent_at_utc);
  assert.match(old.body, /Friday, June 12/);
  assert.match(newer.body, /Monday, June 15 instead of Friday/);
  assert.deepEqual(brief.last_decision?.source_ids, [old.source_id, newer.source_id]);
  assert.match(brief.last_decision!.statement, /Friday.*Monday/);
  assert.deepEqual(brief.commitments, [{
    owner: "Alex Chen", deliverable: "Northwind prototypes",
    due_date: "2026-06-15", source_ids: ["nw-new"],
  }]);
  assert.match(brief.draft.body, /Monday/);
  assert.equal(brief.draft.kind, "private");
  assert.equal("message_id" in brief.draft, false);
  assert.doesNotMatch(JSON.stringify(brief), /Alpine|Alex Lee/i);
});

test("simultaneous external meetings require a choice before any Gmail step", () => {
  const { calendar, expected } = load("ambiguous-meeting.json");
  const simultaneous = calendar.filter(e => e.starts_at_utc === "2026-06-09T17:00:00Z");
  assert.deepEqual(simultaneous.map(e => e.event_id), ["northwind", "alpine-tuesday"]);
  assert.deepEqual(expected.choices, simultaneous.map(e => e.event_id));
  assert.equal(expected.job.state, "needs_input");
  assert.equal(expected.events.some(e => e.step === "gmail"), false);
  assert.equal(expected.brief, null);
});

test("revoked permission preserves calendar only and discloses the gap", () => {
  const { gmail, expected } = load("revoked-gmail.json");
  assert.equal(gmail, "revoked_during_fetch");
  assert.equal(expected.job.state, "partial");
  assert.equal(expected.events.at(-1)?.display_key, "gmail.permission_revoked");
  assert.deepEqual(expected.actions, ["reconnect", "finish_calendar_only"]);
  const brief = expected.brief!;
  assert.deepEqual(brief.evidence.map(e => e.source_id), ["northwind"]);
  assert.match(brief.missing_context.join(" "), /Gmail.*unknown/);
  assert.deepEqual(brief.commitments, []);
  assert.equal(brief.last_decision, null);
  assert.equal(brief.draft, null);
});

test("Friday redirect drops Northwind artifacts, late results and old drafts", () => {
  const { redirect: change, expected } = load("changed-intent.json");
  assert.ok(change && change.late_event.revision === 1);
  assert.equal(change.late_event.artifact_id, "nw-new");
  assert.equal(expected.job.version, 2);
  assert.equal(expected.job.state, "completed");
  const brief = expected.brief!;
  assert.equal(brief.meeting.starts_at_utc, "2026-06-12T18:00:00Z");
  assert.equal(brief.draft?.recipient, "alex.lee@alpine.example");
  assert.doesNotMatch(JSON.stringify(brief), /Northwind|Chen|nw-|Monday/i);
  const allowed = new Set(["alpine", "al-plan"]);
  const verify = (data: unknown) => verifyBrief(expected.job, data, allowed);
  assert.throws(() => verify({ ...brief, revision: 1 }), /stale revision/);
  assert.throws(() => verify({ ...brief, draft: { ...brief.draft, revision: 1 } }), /stale revision/);
});

test("unsupported and self-declared source IDs fail even when structurally valid", () => {
  const { expected: { job, brief } } = load("standard.json");
  assert.ok(brief?.draft && brief.last_decision);
  const allowed = new Set(["northwind", "nw-old", "nw-new"]);
  const fake = { source_ids: ["al-plan"] };
  for (const patch of [
    { last_decision: { ...brief.last_decision, ...fake } },
    { commitments: [{ ...brief.commitments[0], ...fake }] },
    { draft: { ...brief.draft, ...fake } },
    { evidence: [...brief.evidence, { ...brief.evidence[1], source_id: "al-plan" }] },
  ]) {
    assert.throws(() => verifyBrief(job, { ...brief, ...patch }, allowed), /Unsupported source ID/);
  }
});

test("duplicate, skipped and cross-job events cannot advance the cursor", () => {
  const { expected: { events, job } } = load("standard.json");
  const first = events[0]!;
  const current = { ...job, state: "queued" as const, last_sequence: 1 };
  assert.throws(() => acceptEvent(current, first), /Out of order/);
  assert.throws(() => acceptEvent(current, events[2]), /Out of order/);
  assert.throws(() => acceptEvent(current, { ...events[1], job_id: "elsewhere" }), /Wrong job/);
});

test("a stopped job rejects late events, briefs and redirects even with matching revision", () => {
  const { expected: { job, brief, events } } = load("standard.json");
  const stopped: Job = { ...job, state: "stopped", last_sequence: 5 };
  assert.throws(() => acceptEvent(stopped, events[5]), /Job stopped/);
  assert.throws(() => redirect(stopped, stopped.version), /Job stopped/);
  assert.throws(() => verifyBrief(stopped, brief, new Set(["northwind", "nw-old", "nw-new"])), /Job stopped/);
});
