"""Job mutations, command deduplication and the ordered event log."""

import hashlib
import re
import time
from datetime import UTC, datetime

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .audit import queue_job_event
from .contracts import InvalidOutput, validate
from .db import (
    AgentStep,
    Applied,
    Approval,
    Artifact,
    Consent,
    Dispatch,
    DraftEdit,
    Event,
    Grant,
    Job,
    LiveJob,
    uid,
)
from .limits import job_deadline, provider_cost, require_enabled, spend
from .northwind import candidates
from .protocol import Command, Input, Owner, Problem, Submit, conflict, unavailable
from .verification import current, utc, verified_rows

CONTROLS = {
    "queued": ["change", "stop"],
    "running": ["pause", "change", "stop"],
    "needs_input": ["clarify", "change", "stop"],
    "paused": ["resume", "change", "stop"],
    "partial": ["retry", "change"],
    "failed": ["retry", "change"],
}
ACTIVE = ("queued", "running", "paused", "needs_input", "pausing", "stopping")


def fingerprint(body: Input):
    # Only retain a digest of optional text, never the raw request.
    return hashlib.sha256(body.model_dump_json().encode()).hexdigest()


def owned(session: Session, owner: Owner, job_id: str) -> Job:
    job = session.get(Job, job_id)
    if not job:
        raise unavailable()
    if (job.user_id, job.workspace_id) != (owner.user_id, owner.workspace_id):
        raise Problem(403, "Access denied.", "Use the owning session.")
    return job


def live_controls(job):
    return {
        "queued": ["stop"],
        "running": ["pause", "stop"],
        "paused": ["resume", "stop"],
        "partial": ["retry"],
        "failed": ["retry"],
    }.get(job.state, [])


def controls(job, live):
    if job.agent_preview:
        # A Stop racing the terminal simulation still records a durable fence.
        return ["stop"] if job.state in ("needs_input", "completed") else []
    return live_controls(job) if live else CONTROLS.get(job.state, [])


def snapshot(session: Session, job: Job):
    refs = [
        {
            "artifact_id": row.id,
            "kind": row.kind,
            "revision": row.revision,
            "expires_at_utc": datetime.fromtimestamp(row.expires, UTC)
            .isoformat()
            .replace("+00:00", "Z"),
        }
        for row in session.scalars(
            current(job).where(Artifact.expires > time.time()).order_by(Artifact.kind)
        )
    ]
    live = session.get(LiveJob, job.id)
    choices = candidates(job) if job.state == "needs_input" and not job.agent_preview else []
    return {
        **job.receipt(),
        "scenario": job.scenario,
        "allowed_controls": controls(job, live),
        "meeting_id": job.meeting_id,
        "choices": choices,
        "artifacts": refs,
    }


def get_artifact(session: Session, owner: Owner, artifact_id: str):
    item = session.get(Artifact, artifact_id)
    if item is None:
        raise unavailable()
    job = owned(session, owner, item.job_id)
    if job.version != item.revision or job.state not in ("completed", "partial"):
        raise unavailable()
    try:
        verified_rows(session, job)
    except InvalidOutput:
        raise unavailable() from None
    edit = session.get(DraftEdit, item.id) if item.kind == "draft" else None
    if item.kind == "brief" and item.payload["draft"]:
        draft = session.scalar(current(job).where(Artifact.kind == "draft"))
        edited = session.get(DraftEdit, draft.id)
        if edited:
            return {
                **item.payload,
                "draft": {
                    **item.payload["draft"],
                    "subject": edited.subject,
                    "body": edited.body,
                },
            }
    if edit:
        return {**item.payload, "subject": edit.subject, "body": edit.body}
    return item.payload


def emit(
    session: Session,
    job: Job,
    kind: str,
    step: str,
    key: str,
    artifact_id: str | None = None,
    *,
    agent_type: str | None = None,
):
    job.last_sequence += 1
    payload = {
        "job_id": job.id,
        "revision": job.version,
        "sequence": job.last_sequence,
        "timestamp_utc": utc(),
        "type": kind,
        "step": step,
        "display_key": key,
    }
    if artifact_id:
        payload["artifact_id"] = artifact_id
    job.receipt()
    validate("JobEvent", payload)
    session.add(Event(job_id=job.id, sequence=job.last_sequence, payload=payload))
    if job.agent_preview:
        frame = {
            **{
                k: payload[k]
                for k in ("job_id", "revision", "sequence", "timestamp_utc", "display_key")
            },
            "step_id": step,
            "type": agent_type,
            "surface": {"tier": "structured_tool"},
            "untrusted_sources": [] if step == "control" else ["email"],
        }
        if agent_type == "blocked":
            frame["reason"] = "permission_denied"
        validate("AgentStepEvent", frame)
        session.add(AgentStep(job_id=job.id, sequence=job.last_sequence, payload=frame))
    queue_job_event(session, job, kind, artifact_id)
    return payload


def check_capacity(session: Session, user_id: str, limit: int):
    count = session.scalar(
        select(func.count()).select_from(Job).where(Job.user_id == user_id, Job.state.in_(ACTIVE))
    )
    if count >= limit:
        raise Problem(
            429,
            "Active job limit reached.",
            "Finish or stop a job before retrying.",
            reason="unfinished_limit",
        )


def submit(session: Session, owner: Owner, body: Submit, limit: int):
    digest = fingerprint(body)
    job = session.scalar(
        select(Job).filter_by(
            user_id=owner.user_id, workspace_id=owner.workspace_id, request_key=body.request_key
        )
    )
    if job:
        if job.fingerprint != digest:
            raise conflict()
        return job.receipt()
    check_capacity(session, owner.user_id, limit)
    spend(session, owner, "job")
    calendar = None
    if body.connection == "google":
        spend(session, owner, "provider", debit=False)
        provider_cost(session, owner, new_job=True)
        if body.scenario != "standard":
            raise Problem(422, "Synthetic scenario requested with Google.", "Use standard.")
        calendar = session.scalar(
            select(Grant).filter_by(
                user_id=owner.user_id, workspace_id=owner.workspace_id, service="calendar"
            )
        )
        if not calendar or not calendar.encrypted_refresh:
            raise Problem(409, "Calendar permission required.", "Connect Google Calendar.")
    job = Job(
        id=uid(),
        user_id=owner.user_id,
        workspace_id=owner.workspace_id,
        request_key=body.request_key,
        fingerprint=digest,
        scenario=body.scenario,
    )
    session.add(job)
    session.flush()
    if calendar:
        session.add(LiveJob(job_id=job.id, account=calendar.account))
    step = "live_calendar" if calendar else "search"
    session.add(Dispatch(job_id=job.id, revision=job.version, step=step, due=time.time()))
    # The receipt includes queued at sequence 1 in this transaction. A client
    # that has applied no events still starts replay with Last-Event-ID 0.
    emit(session, job, "queued", "request", "job.queued")
    return job.receipt()


def redirect(session: Session, job: Job, target: str):
    job.version += 1
    job.meeting_id = target
    job.matched_at = None
    job.state = "queued"
    session.merge(
        Dispatch(job_id=job.id, revision=job.version, step="match", attempts=0, due=time.time())
    )
    emit(session, job, "queued", "request", "job.redirected")


def apply(session: Session, job: Job, body: Command, limit: int):
    previous = session.get(Applied, (job.id, body.command_key))
    digest = fingerprint(body)
    if previous:
        if previous.fingerprint != digest:
            raise conflict()
        return validate("Job", previous.receipt)
    action = body.command
    live = session.get(LiveJob, job.id)
    if body.command_key.startswith("agent-stop:"):
        match = re.fullmatch(r"agent-stop:([1-9][0-9]{0,15})", body.command_key)
        if action != "stop" or not match or int(match[1]) > 2**53 - 1:
            raise Problem(422, "Invalid Stop key.", "Use the original positive command number.")
    if action not in ("stop", "pause"):
        require_enabled(live is not None)
        if job_deadline(job) <= time.time():
            raise Problem(
                409, "Job deadline has passed.", "Start a new job.", reason="job_deadline"
            )
    calendar_only = bool(live and job.state == "partial" and action == "calendar_only")
    if body.expected_version != job.version or not (calendar_only or action in controls(job, live)):
        raise conflict()
    if job.state not in ACTIVE and action != "stop":
        check_capacity(session, job.user_id, limit)
    if live and action in ("retry", "resume") and not (action == "resume" and live.calendar_only):
        owner = Owner(job.user_id, job.workspace_id)
        spend(session, owner, "provider", debit=False)
        provider_cost(session, owner, job_id=job.id)

    pending = session.get(Dispatch, job.id)
    if live:
        live.lease = None
        # Every command advances the revision. A pending browser handoff for
        # the old revision must not resume reads or install a grant after Stop.
        session.execute(
            update(Consent)
            .where(Consent.job_id == job.id, Consent.status.in_(("pending", "exchanging")))
            .values(status="superseded", verifier=None)
        )
    if calendar_only or (live and action == "retry"):
        if not calendar_only:
            calendar = session.scalar(
                select(Grant).filter_by(
                    user_id=job.user_id,
                    workspace_id=job.workspace_id,
                    service="calendar",
                    account=live.account,
                )
            )
            if not calendar or not calendar.encrypted_refresh:
                raise Problem(
                    409, "Calendar permission required.", "Reconnect the original account."
                )
            if calendar.authorization_id != live.calendar_authorization:
                live.meeting = None
                job.meeting_id = job.matched_at = None
        if not calendar_only and live.meeting:
            grant = session.scalar(
                select(Grant).filter_by(
                    user_id=job.user_id,
                    workspace_id=job.workspace_id,
                    service="gmail",
                    account=live.account,
                )
            )
            if not grant or not grant.encrypted_refresh:
                raise Problem(409, "Gmail permission required.", "Reconnect the original account.")
        live.calendar_only = calendar_only
        live.mail, live.mail_gap = None, None
        job.version += 1
        job.state = "queued"
        step = "live_gmail" if live.meeting else "live_calendar"
        session.add(Dispatch(job_id=job.id, revision=job.version, step=step, due=time.time()))
        emit(
            session, job, "queued", "request", "job.calendar_only" if calendar_only else "job.retry"
        )
    elif action == "change":
        if body.meeting_id not in ("northwind", "alpine"):
            raise Problem(422, "Unknown redirect target.", "Select northwind or alpine.")
        redirect(session, job, body.meeting_id)
    elif action == "stop":
        if job.agent_preview:
            session.execute(
                update(Approval)
                .where(Approval.job_id == job.id, Approval.revoked_at.is_(None))
                .values(revoked_at=utc())
            )
        job.version += 1
        job.state = "stopping"
        emit(session, job, "stopping", "control", "job.stopping", agent_type="proposed")
        if pending:
            session.delete(pending)
        job.state = "stopped"
        emit(session, job, "stopped", "control", "job.stopped", agent_type="stopped")
    elif action == "retry":
        job.version += 1
        job.state = "queued"
        job.matched_at = None
        session.add(
            Dispatch(
                job_id=job.id,
                revision=job.version,
                step="match" if job.meeting_id else "search",
                due=time.time(),
            )
        )
        emit(session, job, "queued", "request", "job.retry")
    else:
        if not pending:
            raise conflict()
        job.version += 1
        pending.revision = job.version
        pending.due = time.time()
        if action == "pause":
            job.state = "pausing"
            emit(session, job, "pausing", "control", "job.pausing")
            job.state = "paused"
            emit(session, job, "paused", "control", "job.paused")
        elif action == "resume":
            job.state = "queued"
            emit(session, job, "queued", "control", "job.resumed")
        else:
            if body.meeting_id not in candidates(job):
                raise Problem(422, "Invalid meeting choice.", "Choose one of the listed meetings.")
            job.meeting_id = body.meeting_id
            job.state = "queued"
            pending.step = "match"
            emit(session, job, "queued", "request", "job.clarified")
    receipt = job.receipt()
    session.add(
        Applied(job_id=job.id, command_key=body.command_key, fingerprint=digest, receipt=receipt)
    )
    return receipt
