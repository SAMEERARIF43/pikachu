Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
"""Authenticated Northwind approval simulation. No provider, worker or tool dispatch."""

from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, Query, Request
from sqlalchemy import LargeBinary, and_, cast, select, update
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from .activity import require_loopback
from .approvals import ApprovalKeys, canonical, digest, parse_wire, verify_record
from .contracts import validate
from .db import AgentStep, Approval, Database, Event, Job, Tracking, uid
from .ledger import check_capacity, emit, owned
from .limits import job_deadline, require_enabled, spend
from .protocol import Input, Key, Owner, Problem, conflict, unavailable
from .verification import utc

PREVIEW = "agent-preview:northwind-v1"


class Preview(Input):
    request_key: Key


def configured(keys: ApprovalKeys | None) -> ApprovalKeys:
    if keys is None:
        raise Problem(503, "Approval signing unavailable.", "Contact the operator.")
    return keys


def policy(session: Session, job: Job) -> str | None:
    require_enabled()
    settings = session.get(Tracking, (job.user_id, job.workspace_id))
    if settings and settings.paused:
        raise conflict()
    return settings.generation if settings else None


def proposal(session: Session, job: Job, row: Approval) -> dict:
    # Rebuild independently from backend policy and the fixed simulation. The
    # exact input object is never read from an approval, event or HTTP body.
    inputs = {
        "proposal_id": row.proposal_id,
        "privacy_generation": policy(session, job),
        "provider_version": "northwind-simulation-v1",
        "from": "sample@northwind.example",
        "to": ["alex.chen@northwind.example"],
        "cc": [],
        "bcc": [],
        "attachments": [],
        "subject": "Northwind delivery update",
        "body": "Delivery is scheduled for Monday.",
    }
    issued = datetime.fromisoformat(row.issued_at)
    expires = issued + timedelta(minutes=10)
    return {
        "approval_id": row.id,
        "job_id": job.id,
        "job_revision": job.version,
        "user_id": job.user_id,
        "workspace_id": job.workspace_id,
        "account_id": "fixture",
        "action": "send_email",
        "risk_class": "external_send",
        "target": {"tool": "mcp", "resource_id": "northwind-update"},
        "inputs_hash": digest(inputs),
        "inputs_summary": "Simulation from sample@northwind.example to alex.chen@northwind.example. "
        "No CC, BCC or attachments. Northwind delivery update. "
        "Delivery is scheduled for Monday.",
        "proposed_effect": "Preview one email. Nothing will be sent.",
        "issued_at_utc": row.issued_at,
        "expires_at_utc": expires.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    }


def create_preview(session, owner, body, limit, keys):
    require_enabled()
    job = session.scalar(
        select(Job).filter_by(
            user_id=owner.user_id, workspace_id=owner.workspace_id, request_key=body.request_key
        )
    )
    if job:
        if job.fingerprint != PREVIEW:
            raise conflict()
        return job.receipt()
    check_capacity(session, owner.user_id, limit)
    spend(session, owner, "job")
    job = Job(
        id=uid(),
        user_id=owner.user_id,
        workspace_id=owner.workspace_id,
        request_key=body.request_key,
        fingerprint=PREVIEW,
        scenario="standard",
    )
    session.add(job)
    session.flush()
    row = Approval(
        id=uid(),
        proposal_id=uid(),
        job_id=job.id,
        revision=job.version,
        key_id=keys.key_id,
        issued_at=utc(),
    )
    record = keys.issue(proposal(session, job, row), datetime.fromisoformat(utc()))
    row.record = canonical(record).decode("utf-8")
    session.add(row)
    emit(session, job, "queued", "mail", "agent.preview", agent_type="proposed")
    job.state = "needs_input"
    emit(session, job, "input_needed", "mail", "agent.review", agent_type="awaiting_approval")
    return job.receipt()


def pending(session, job, keys):
    if job.fingerprint != PREVIEW or job.state != "needs_input" or job.last_sequence != 2:
        raise conflict()
    row = session.scalar(select(Approval).filter_by(job_id=job.id, revision=job.version))
    if (
        not row
        or row.revoked_at is not None
        or row.consumed_at is not None
        or row.decision is not None
        or not isinstance(row.record, str)
        or len(row.record) > 8192
    ):
        raise conflict()
    replay_steps(session, job, 0)
    signer = configured(keys)
    if row.key_id != signer.key_id:
        raise conflict()
    try:
        record = parse_wire(row.record.encode("utf-8"))
        current = proposal(session, job, row)
        verify_record(record, signer.public, current, datetime.fromisoformat(utc()))
    except (ValueError, TypeError, RecursionError, OverflowError):
        raise conflict() from None
    return row, record


def decide(db: Database, owner: Owner, approval_id: str, raw: bytes, keys: ApprovalKeys | None):
    try:
        if not isinstance(raw, bytes) or len(raw) > 8192:
            raise ValueError
        body = validate("ApprovalDecision", parse_wire(raw))
        decided = datetime.fromisoformat(body["decided_at_utc"])
    except (ValueError, RecursionError, OverflowError):
        raise Problem(422, "Invalid approval decision.", "Review the proposal.") from None
    with db.write() as session:
        job = owned(session, owner, body["job_id"])
        if body["approval_id"] != approval_id or body["job_revision"] != job.version:
            raise conflict()
        row, record = pending(session, job, keys)
        if row.id != approval_id:
            raise conflict()
        # The writer lock covers authorization, signature, policy and claim.
        # Sample trusted time again after verification, never trust client time.
        require_enabled()
        stamp = utc()
        now = datetime.fromisoformat(stamp)
        start = datetime.fromisoformat(row.issued_at)
        expiry = datetime.fromisoformat(record["request"]["expires_at_utc"])
        if not start <= decided <= now < expiry or now.timestamp() >= job_deadline(job):
            raise conflict()
        approved = body["decision"] == "approve"
        result = session.execute(
            update(Approval)
            .where(
                Approval.id == approval_id,
                Approval.job_id == job.id,
                Approval.revision == job.version,
                Approval.record == row.record,
                Approval.key_id == row.key_id,
                Approval.revoked_at.is_(None),
                Approval.consumed_at.is_(None),
                Approval.decision.is_(None),
            )
            .values(
                decision=body["decision"],
                consumed_at=stamp,
                simulation_id=approval_id if approved else None,
            )
        )
        if result.rowcount != 1:
            raise conflict()
        job.state = "completed"
        emit(
            session,
            job,
            "completed",
            "mail",
            "agent.preview.blocked" if approved else "agent.preview.rejected",
            agent_type="blocked" if approved else "stopped",
        )
        return job.receipt()


async def read_decision(request: Request) -> bytes:
    try:
        if request.headers.get("content-type", "").split(";")[0].strip() != "application/json":
            raise ValueError
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 8192:
                raise ValueError
            data.extend(chunk)
        return bytes(data)
    except (ValueError, RecursionError, OverflowError):
        raise Problem(422, "Invalid approval decision.", "Review the proposal.") from None


def replay_steps(session: Session, job: Job, cursor: int):
    """Rebuild the bounded simulation from the beginning, including the consumed prefix."""
    if job.fingerprint != PREVIEW:
        raise unavailable()
    row = session.scalar(select(Approval).filter_by(job_id=job.id, revision=1))
    if not row or cursor > job.last_sequence:
        raise conflict()
    expected = [
        ("queued", "proposed", "agent.preview"),
        ("input_needed", "awaiting_approval", "agent.review"),
    ]
    state = "needs_input"
    if row.decision:
        state = "completed"
        expected.append(
            ("completed", "blocked", "agent.preview.blocked")
            if row.decision == "approve"
            else ("completed", "stopped", "agent.preview.rejected")
        )
    if row.revoked_at is not None:
        state = "stopped"
        expected.extend(
            [
                ("stopping", "proposed", "job.stopping"),
                ("stopped", "stopped", "job.stopped"),
            ]
        )
    if (job.state, job.version, job.last_sequence) != (
        state,
        2 if row.revoked_at is not None else 1,
        len(expected),
    ):
        raise conflict()
    rows = session.execute(
        select(
            AgentStep.sequence,
            cast(AgentStep.payload, LargeBinary).label("raw_step"),
            cast(Event.payload, LargeBinary).label("raw_event"),
        )
        .join(Event, and_(Event.job_id == AgentStep.job_id, Event.sequence == AgentStep.sequence))
        .where(AgentStep.job_id == job.id)
        .order_by(AgentStep.sequence)
        .limit(6)
    ).all()
    if len(rows) != len(expected):
        raise conflict()
    frames = []
    for i, (sequence, raw_step, raw_event) in enumerate(rows, 1):
        kind, phase, display = expected[i - 1]
        control = kind in ("stopping", "stopped")
        try:
            # Check raw JSON before the SQLAlchemy JSON decoder can discard
            # duplicate fields or normalize a non-integer revision.
            frame = validate("AgentStepEvent", parse_wire(raw_step))
            event = validate("JobEvent", parse_wire(raw_event))
        except (TypeError, ValueError, RecursionError):
            raise conflict() from None
        shared = {
            "job_id": job.id,
            "revision": 2 if control else 1,
            "sequence": i,
            "display_key": display,
            "timestamp_utc": event["timestamp_utc"],
        }
        name = "control" if control else "mail"
        target = {
            **shared,
            "type": phase,
            "step_id": name,
            "surface": {"tier": "structured_tool"},
            "untrusted_sources": [] if control else ["email"],
        }
        if phase == "blocked":
            target["reason"] = "permission_denied"
        if sequence != i or frame != target or event != {**shared, "type": kind, "step": name}:
            raise conflict()
        frames.append(frame)
    return frames[cursor:]


def agent_routes(app: FastAPI, db: Database, limit: int, keys: ApprovalKeys | None):
    if not db.sqlite:
        return
    router = APIRouter(dependencies=[Depends(require_loopback)])

    @router.get("/v1/agent/previews")
    def previews(
        request: Request,
        limit: Annotated[int, Query(ge=1, le=100)] = 25,
        offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    ):
        # Abandoned previews can be found and stopped even after key loss.
        owner = request.state.owner
        with db.read() as session:
            jobs = (
                select(Job)
                .filter_by(user_id=owner.user_id, workspace_id=owner.workspace_id)
                .where(Job.fingerprint.startswith("agent-preview:"))
                .order_by(Job.created.desc(), Job.id.desc())
                .offset(offset)
                .limit(limit)
            )
            return [job.receipt() for job in session.scalars(jobs)]

    @router.post("/v1/agent/previews", status_code=201)
    def preview(request: Request, body: Preview):
        with db.write() as session:
            return create_preview(session, request.state.owner, body, limit, configured(keys))

    @router.get("/v1/jobs/{job_id}/approval")
    def approval(request: Request, job_id: str):
        with db.read() as session:
            job = owned(session, request.state.owner, job_id)
            if not job.agent_preview:
                raise unavailable()
            return pending(session, job, keys)[1]

    @router.post("/v1/approvals/{approval_id}/decision")
    async def approval_decision(request: Request, approval_id: str):
        body = await read_decision(request)
        return await run_in_threadpool(decide, db, request.state.owner, approval_id, body, keys)

    app.include_router(router)
