"""Run as python -m src.worker. Each small local step is a transaction."""

import logging
import os
import random
import time
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from .contracts import FIXTURES, InvalidOutput
from .db import Database, Dispatch, Job
from .google import GoogleConfig, GoogleReader
from .ledger import emit, redirect
from .live import advance_live
from .northwind import candidates
from .verification import publish, sources


@dataclass(frozen=True)
class Ticket:
    job_id: str
    revision: int
    step: str


def ready(db: Database):
    """Advisory read. A command or another worker can supersede any ticket."""
    running = (
        select(Job.user_id)
        .where(Job.state == "running")
        .group_by(Job.user_id)
        .having(func.count() >= 2)
    )
    with db.read() as session:
        stmt = (
            select(Dispatch)
            .join(Job)
            .where(
                Dispatch.due <= time.time(),
                (Job.state == "running")
                | ((Job.state == "queued") & Job.user_id.not_in(running))
                | (Job.state == "needs_input"),
            )
            .order_by(Dispatch.due, Job.created, Job.id)
            .limit(32)
        )
        return [Ticket(d.job_id, d.revision, d.step) for d in session.scalars(stmt)]


def execute(session: Session, job: Job, pending: Dispatch):
    fixture = FIXTURES[job.scenario]
    match pending.step:
        case "search":
            emit(session, job, "step_started", "calendar", "calendar.search")
            pending.step = "match"
        case "match":
            choices = candidates(job)
            if not job.meeting_id and not choices:
                raise InvalidOutput("No eligible meetings")
            if not job.meeting_id and len(choices) > 1:
                job.state = "needs_input"
                emit(session, job, "input_needed", "calendar", "calendar.choose_meeting")
                pending.step = "expire"
                pending.due = time.time() + 86400
                return
            auto_select = job.meeting_id is None
            job.meeting_id = job.meeting_id or choices[0]
            event = emit(
                session, job, "evidence_ready", "calendar", "calendar.matched", job.meeting_id
            )
            job.matched_at = event["timestamp_utc"]
            pending.step = "fetch"
            if auto_select and "redirect" in fixture:
                pending.step = "redirect"
        case "redirect":
            redirect(session, job, "alpine")
        case "fetch":
            emit(session, job, "step_started", "gmail", "gmail.fetch")
            pending.step = "mail"
        case "mail":
            evidence = sources(job)
            if len(evidence) == 1:
                finish(session, job, pending)
            else:
                emit(
                    session,
                    job,
                    "evidence_ready",
                    "gmail",
                    "gmail.found",
                    evidence[-1]["source_id"],
                )
                pending.step = "verify"
        case "verify":
            finish(session, job, pending)
        case "expire":
            job.state = "failed"
            emit(session, job, "failed", "calendar", "calendar.choice_expired")
            session.delete(pending)
        case _:
            raise InvalidOutput("Unknown checkpoint")


def finish(session: Session, job: Job, pending: Dispatch):
    artifact_id, partial = publish(session, job)
    if partial:
        job.state = "partial"
        revoked = FIXTURES[job.scenario]["gmail"] != "granted"
        emit(
            session,
            job,
            "partial",
            "gmail",
            "gmail.permission_revoked" if revoked else "gmail.missing",
            artifact_id,
        )
    else:
        job.state = "completed"
        emit(session, job, "completed", "verify", "brief.verified", artifact_id)
    session.delete(pending)


def advance(db: Database, ticket: Ticket, delay: float = 0, *, google=None) -> bool:
    """Recheck both revision and step under lock, before any output can land."""
    if ticket.step in ("live_calendar", "live_gmail"):
        return advance_live(db, ticket, google, delay)
    with db.write() as session:
        job = session.get(Job, ticket.job_id)
        pending = session.get(Dispatch, ticket.job_id)
        if (
            not pending
            or not job
            or pending.revision != ticket.revision
            or job.version != ticket.revision
            or pending.step != ticket.step
            or pending.due > time.time()
        ):
            return False
        previous_state = job.state
        if job.state == "queued":
            count = session.scalar(
                select(func.count())
                .select_from(Job)
                .filter_by(user_id=job.user_id, state="running")
            )
            if count >= 2:
                return False
            job.state = "running"
        elif job.state != "running" and not (
            job.state == "needs_input" and ticket.step == "expire"
        ):
            return False
        pending.due = time.time() + delay
        try:
            with session.begin_nested():
                execute(session, job, pending)
                pending.attempts = 0
        except (TimeoutError, ConnectionError):
            # The savepoint rolls back all step effects. Keep the budget across
            # process restarts, separately from ledger connectivity backoff.
            if pending.attempts >= 2:
                job.state = "failed"
                emit(session, job, "failed", pending.step, "job.retries_exhausted")
                session.delete(pending)
            else:
                job.state = previous_state
                pending.attempts += 1
                pending.due = (
                    time.time() + 0.25 * 2 ** (pending.attempts - 1) + random.uniform(0, 0.1)
                )
                emit(session, job, "delayed", pending.step, "job.retry_scheduled")
        except InvalidOutput:
            # Roll back **all** attempted artifacts and their events on a bad readback.
            job.state = "failed"
            emit(session, job, "failed", "verify", "brief.invalid")
            session.delete(pending)
        return True


def run():
    db = Database()
    config = GoogleConfig.from_env()
    google = GoogleReader(config) if config else None
    delay = float(os.getenv("PEBBLE_STEP_SECONDS", "0.25"))
    if not 0 <= delay <= 10:
        raise ValueError("Invalid step delay")
    backoff = 0.1
    while True:
        try:
            tickets = ready(db)
            for ticket in tickets:
                advance(db, ticket, delay, google=google)
            if not tickets:
                time.sleep(0.08)
            backoff = 0.1
        except OperationalError:
            logging.getLogger(__name__).warning("Ledger unavailable, retrying checkpoint lookup")
            time.sleep(backoff)
            backoff = min(5, backoff * 2)


if __name__ == "__main__":
    run()
