"""Build synthetic answers from fixed examples and verify against scoped inputs."""

import time
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from .contracts import FIXTURES, InvalidOutput, validate
from .db import Artifact, Job, LiveJob, uid
from .northwind import add_facts, meeting
from .protocol import unavailable


def utc():
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def sources(job: Job):
    fixture = FIXTURES[job.scenario]
    target = meeting(job)
    calendar = {
        "source_id": job.meeting_id,
        "kind": "calendar",
        "account": fixture["account"],
        "timestamp_utc": job.matched_at,
        "locator": "sample://calendar/" + job.meeting_id,
        "excerpt": target["title"],
    }
    required = {"northwind": ("nw-old", "nw-new"), "alpine": ("al-plan",)}.get(job.meeting_id)
    if fixture["gmail"] != "granted" or not required:
        return [calendar]
    messages = {
        m["source_id"]: m
        for m in fixture["messages"]
        if m["sender"] == target["organizer"] and m["sender"] in target["participants"]
    }
    found = [calendar]
    for source_id in required:
        message = messages.get(source_id)
        if not message:
            return [calendar]
        found.append(
            {
                "source_id": source_id,
                "account": fixture["account"],
                "kind": "gmail",
                "timestamp_utc": message["sent_at_utc"],
                "excerpt": message["body"],
                "locator": "sample://gmail/" + source_id,
            }
        )
    return found


def compose(job: Job, artifact_id: str, retrieved_at: str):
    evidence = sources(job)
    brief = {
        "job_id": job.id,
        "revision": job.version,
        "artifact_id": artifact_id,
        "retrieved_at_utc": retrieved_at,
        "meeting": meeting(job),
        "evidence": evidence,
        "last_decision": None,
        "commitments": [],
        "suggested_agenda": [],
        "missing_context": [],
        "draft": None,
    }
    if len(evidence) == 1:
        revoked = FIXTURES[job.scenario]["gmail"] != "granted"
        brief["missing_context"] = [
            "Gmail access revoked. Email commitments are unknown."
            if revoked
            else "Required meeting correspondence is unavailable."
        ]
        return brief
    add_facts(brief)
    return brief


def verify(job: Job, brief: dict, artifact_id: str):
    validate("MeetingBrief", brief)
    expected = compose(job, artifact_id, brief["retrieved_at_utc"])
    allowed = {e["source_id"] for e in expected["evidence"]}
    for claim in [brief["last_decision"], *brief["commitments"], brief["draft"]]:
        if claim and not set(claim["source_ids"]) <= allowed:
            raise InvalidOutput("Unsupported source")
    # Exact comparison is intentionally limited to these deterministic examples.
    if brief != expected:
        raise InvalidOutput("Unverified synthetic output")
    if brief["draft"]:
        validate("PrivateDraft", brief["draft"])
        if brief["draft"]["recipient"] != brief["meeting"]["organizer"]:
            raise InvalidOutput("Wrong recipient")


def current(job: Job):
    return select(Artifact).where(Artifact.job_id == job.id, Artifact.revision == job.version)


def verified_rows(session: Session, job: Job):
    rows = session.scalars(current(job).execution_options(populate_existing=True)).all()
    if not rows or any(row.expires <= time.time() for row in rows):
        raise unavailable()
    if any(row.provider_message_id is not None for row in rows):
        raise InvalidOutput("Private only")
    by_kind = {row.kind: row for row in rows}
    if "brief" not in by_kind:
        raise InvalidOutput("Missing brief")
    brief = by_kind["brief"]
    live = session.get(LiveJob, job.id)
    if live:
        from .live import live_brief

        if brief.payload != live_brief(job, live, brief.id, brief.payload["retrieved_at_utc"]):
            raise InvalidOutput("Unverified live output")
    else:
        verify(job, brief.payload, brief.id)
    draft = brief.payload["draft"]
    if set(by_kind) != ({"brief", "draft"} if draft else {"brief"}):
        raise InvalidOutput("Missing or unexpected artifact")
    if draft and by_kind["draft"].payload != draft:
        raise InvalidOutput("Draft mismatch")
    return rows


def publish(session: Session, job: Job, *, live=None):
    brief_id = uid()
    if live:
        from .live import live_brief

        brief = live_brief(job, live, brief_id, utc())
    else:
        brief = compose(job, brief_id, utc())
        verify(job, brief, brief_id)
    expires = time.time() + 30 * 86400
    for kind, artifact_id, payload in (
        ("brief", brief_id, brief),
        ("draft", uid(), brief["draft"]),
    ):
        if payload is not None:
            session.add(
                Artifact(
                    id=artifact_id,
                    kind=kind,
                    payload=payload,
                    job_id=job.id,
                    revision=job.version,
                    expires=expires,
                    provider_message_id=None,
                )
            )
    session.flush()
    verified_rows(session, job)
    return brief_id, bool(brief["missing_context"])
