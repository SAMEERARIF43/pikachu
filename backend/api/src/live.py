"""Deterministic live projection. Provider text is never copied into an artifact."""

import hashlib
import time
from contextlib import nullcontext
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from email.utils import parseaddr

from sqlalchemy import func, select

from .audit import audit
from .contracts import InvalidOutput, validate
from .db import Dispatch, Grant, Job, LiveJob, uid
from .google import EMAIL, GoogleUnavailable, GrantRevoked
from .ledger import emit
from .limits import blocked, bound, job_deadline, provider_budget, require_enabled
from .protocol import Owner, Problem
from .verification import publish, utc
from .workspace import scoped


def source_id(kind, provider_id):
    return kind + "-" + hashlib.sha256(provider_id.encode()).hexdigest()


def iso(value):
    return datetime.fromisoformat(value).astimezone(UTC).isoformat().replace("+00:00", "Z")


def meeting_from(events, now):
    options = []
    for event in events:
        try:
            organizer = event["organizer"]["email"].casefold()
            start = event["start"]["dateTime"]
            start_at = datetime.fromisoformat(start)
            if start_at.utcoffset() is None or start_at < now or not EMAIL.fullmatch(organizer):
                continue
            addresses = {organizer}
            for attendee in event.get("attendees", [])[:100]:
                email = attendee.get("email", "").casefold()
                if EMAIL.fullmatch(email):
                    addresses.add(email)
            options.append(
                {
                    "event_id": source_id("calendar", event["id"]),
                    "title": "Scheduled meeting",
                    "starts_at_utc": iso(start),
                    "time_zone": "UTC",
                    "organizer": organizer,
                    "participants": sorted(addresses),
                }
            )
        except (KeyError, TypeError, AttributeError, ValueError, OverflowError):
            continue
    return min(options, key=lambda item: (item["starts_at_utc"], item["event_id"]), default=None)


def message_evidence(threads, account, organizer, start, now):
    found = {}
    for thread in threads:
        for message in thread.get("messages", [])[:50]:
            try:
                sent = datetime.fromtimestamp(int(message["internalDate"]) / 1000, UTC)
                headers = message["payload"]["headers"]
                senders = [h["value"] for h in headers if h["name"].lower() == "from"]
                if (
                    not start <= sent <= now
                    or len(senders) != 1
                    or parseaddr(senders[0])[1].casefold() != organizer
                ):
                    continue
                key = source_id("gmail", message["id"])
                found[key] = {
                    "source_id": key,
                    "kind": "gmail",
                    "account": account,
                    "timestamp_utc": iso(sent.isoformat()),
                    "locator": "https://mail.google.com/",
                    "excerpt": "Matching message metadata.",
                }
            except (KeyError, TypeError, AttributeError, ValueError, OSError, OverflowError):
                continue
    return [found[k] for k in sorted(found)[:10]]


def live_projection(job, live, artifact_id, retrieved):
    target = live.meeting
    if not target or target["event_id"] != job.meeting_id:
        raise InvalidOutput("Missing live calendar checkpoint")
    evidence = [
        {
            "source_id": target["event_id"],
            "kind": "calendar",
            "account": live.account,
            "timestamp_utc": job.matched_at,
            "locator": "https://calendar.google.com/",
            "excerpt": "Upcoming event metadata.",
        },
        *(live.mail or []),
    ]
    gaps = [live.mail_gap] if live.mail_gap else []
    draft = None
    if not gaps:
        draft = {
            "job_id": job.id,
            "revision": job.version,
            "kind": "private",
            "recipient": target["organizer"],
            "subject": "Upcoming meeting",
            "body": "Could you share the priorities for our upcoming meeting?",
            "source_ids": [target["event_id"]],
        }
    return validate(
        "MeetingBrief",
        {
            "job_id": job.id,
            "revision": job.version,
            "artifact_id": artifact_id,
            "retrieved_at_utc": retrieved,
            "meeting": target,
            "evidence": evidence,
            "last_decision": None,
            "commitments": [],
            "suggested_agenda": ["Confirm meeting priorities."],
            "missing_context": gaps,
            "draft": draft,
        },
    )


def live_brief(job, live, artifact_id, retrieved):
    return deepcopy(live_projection(job, live, artifact_id, retrieved))


def _same(job, dispatch, ticket):
    return (
        job
        and dispatch
        and job.version == ticket.revision
        and dispatch.revision == ticket.revision
        and dispatch.step == ticket.step
    )


def _row(session, owner, service, account):
    return session.scalar(scoped(Grant, owner).filter_by(service=service, account=account))


class Superseded(Exception):
    pass


class CalendarDisconnected(Exception):
    pass


def _fail_if_blocked(session, job, dispatch, interruption=None):
    if blocked(live=True) or interruption == "kill_switch":
        reason = "kill_switch"
    elif job_deadline(job) <= time.time():
        reason = "job_deadline"
    else:
        return False
    audit(
        "kill_switch.block" if reason == "kill_switch" else "job.timeout",
        job=job,
        outcome="rejected",
        reason=reason,
    )
    job.state = "failed"
    emit(session, job, "failed", "control", f"job.{reason}")
    session.delete(dispatch)
    return True


def advance_live(db, ticket, provider, delay):
    service = {"live_calendar": "calendar", "live_gmail": "gmail"}.get(ticket.step)
    if not service:
        return False
    lease = uid()
    with db.write() as session:
        live = session.get(LiveJob, ticket.job_id)
        job = session.get(Job, ticket.job_id)
        dispatch = session.get(Dispatch, ticket.job_id)
        if (
            not live
            or not _same(job, dispatch, ticket)
            or dispatch.due > time.time()
            or job.state not in ("queued", "running")
        ):
            return False
        if _fail_if_blocked(session, job, dispatch):
            live.lease = None
            return True
        if job.state == "queued":
            count = session.scalar(
                select(func.count())
                .select_from(Job)
                .filter_by(user_id=job.user_id, state="running")
            )
            if count >= bound("PEBBLE_RUNNING_LIMIT"):
                return False
        if live.lease:
            audit("job.timeout", job=job, outcome="failed", reason="lease_deadline")
            job.state = "failed"
            live.lease = None
            emit(session, job, "failed", "control", "job.step_timeout")
            session.delete(dispatch)
            return True
        owner, account = Owner(job.user_id, job.workspace_id), live.account
        grant = _row(session, owner, service, account)
        grant_key = grant.authorization_id if grant else None
        encrypted = grant.encrypted_refresh if grant else None
        calendar_only, meeting = live.calendar_only, live.meeting
        live.lease = lease
        deadline = min(job_deadline(job), time.time() + bound("PEBBLE_STEP_TIMEOUT_SECONDS"))
        dispatch.due = deadline
        job.state = "running"
        if encrypted and not calendar_only:
            emit(session, job, "step_started", service, f"{service}.fetch")

    def authorize(locked_session=None):
        require_enabled(live=True)
        if time.time() >= deadline:
            raise TimeoutError
        with db.read() if locked_session is None else nullcontext(locked_session) as session:
            current = _row(session, owner, service, account)
            job = session.get(Job, ticket.job_id)
            pending = session.get(Dispatch, ticket.job_id)
            live = session.get(LiveJob, ticket.job_id)
            if not (
                _same(job, pending, ticket)
                and job.state == "running"
                and live
                and live.lease == lease
            ):
                raise Superseded
            if service == "gmail":
                calendar = _row(session, owner, "calendar", account)
                if (
                    not calendar
                    or not calendar.encrypted_refresh
                    or calendar.authorization_id != live.calendar_authorization
                ):
                    raise CalendarDisconnected
            if (
                not current
                or current.authorization_id != grant_key
                or not current.encrypted_refresh
            ):
                raise GrantRevoked

    revoked = False
    interruption = None
    result = None
    gap = None
    try:
        now = datetime.now(UTC)
        if service == "gmail" and calendar_only:
            gap = "Calendar-only scope accepted. Email context was not read."
        else:
            if not provider:
                raise GoogleUnavailable
            with provider_budget(db, owner, deadline, job_id=ticket.job_id, authorize=authorize):
                authorize()
                access = provider.access(service, encrypted)
                authorize()
                if service == "calendar":
                    result = meeting_from(
                        provider.events(
                            access, iso(now.isoformat()), iso((now + timedelta(days=7)).isoformat())
                        ),
                        now,
                    )
                else:
                    since = now - timedelta(days=30)
                    threads = provider.threads(
                        access,
                        meeting["organizer"],
                        int(since.timestamp()),
                        int(now.timestamp()),
                        authorize,
                    )
                    result = message_evidence(threads, account, meeting["organizer"], since, now)
                    if not result:
                        gap = "No qualifying recent Gmail metadata was found."
    except Superseded:
        return False
    except TimeoutError:
        interruption = "provider_timeout"
        gap = "Gmail did not respond before the deadline. Calendar evidence is available."
    except Problem as exc:
        interruption = exc.reason or "provider_unavailable"
        gap = {
            "spend_limit": "The spend limit was reached. Gmail context is unavailable.",
            "provider_busy": "The provider is busy. Gmail context is unavailable.",
        }.get(
            interruption,
            "The pilot provider-call budget was reached. Gmail context is unavailable.",
        )
    except CalendarDisconnected:
        gap = "Calendar access changed after the match. Gmail was not checked for this brief."
    except GrantRevoked:
        revoked = True
        gap = "Gmail permission is missing or revoked. Email context was not read."
    except (GoogleUnavailable, TypeError, AttributeError, KeyError, ValueError):
        gap = "Gmail could not be checked. Email context is unavailable."

    with db.write() as session:
        live = session.get(LiveJob, ticket.job_id)
        job = session.get(Job, ticket.job_id)
        dispatch = session.get(Dispatch, ticket.job_id)
        if (
            not live
            or live.lease != lease
            or not _same(job, dispatch, ticket)
            or job.state != "running"
        ):
            return False
        live.lease = None
        if _fail_if_blocked(session, job, dispatch, interruption):
            return True
        if time.time() >= deadline and not interruption:
            interruption = "step_timeout"
            result = None
            gap = "The Gmail step reached its deadline. Calendar evidence is available."
        grant = _row(session, owner, service, account)
        same_grant = grant and grant.authorization_id == grant_key and grant.encrypted_refresh
        if revoked and same_grant and not interruption:
            grant.encrypted_refresh = None
            audit("grant.revoked", owner=owner, grant_id=grant.id, reason="provider_denied")
        if interruption:
            audit("provider.interrupted", job=job, outcome="rejected", reason=interruption)
        if service == "calendar":
            if not result or not same_grant or revoked:
                job.state = "failed"
                emit(
                    session,
                    job,
                    "failed",
                    "calendar",
                    f"job.{interruption}" if interruption else "calendar.unavailable",
                )
                session.delete(dispatch)
            else:
                live.meeting = result
                live.calendar_authorization = grant_key
                job.meeting_id, job.matched_at = result["event_id"], utc()
                emit(session, job, "evidence_ready", "calendar", "calendar.matched", job.meeting_id)
                dispatch.step, dispatch.due = "live_gmail", time.time() + delay
        else:
            calendar = _row(session, owner, "calendar", account)
            if not calendar_only and (
                not calendar
                or not calendar.encrypted_refresh
                or calendar.authorization_id != live.calendar_authorization
            ):
                result = None
                gap = "Calendar access changed after the match. Gmail context is unavailable."
            if not calendar_only and (not same_grant or revoked):
                result = None
                gap = "Gmail permission is missing or revoked. Email context is unavailable."
            try:
                with session.begin_nested():
                    live.mail, live.mail_gap = result or [], gap
                    live.gmail_authorization = grant_key
                    artifact_id, partial = publish(session, job, live=live)
                    # A partial response may describe an expired fetch, but a
                    # late verified result must never become a completed brief.
                    now = time.time()
                    if now >= job_deadline(job) or (not partial and now >= deadline):
                        raise TimeoutError
            except TimeoutError:
                reason = "job_deadline" if time.time() >= job_deadline(job) else "step_timeout"
                audit("job.timeout", job=job, outcome="failed", reason=reason)
                job.state = "failed"
                emit(session, job, "failed", "control", f"job.{reason}")
                session.delete(dispatch)
                return True
            except InvalidOutput:
                audit("verification.reject", job=job, outcome="rejected", reason="live_output")
                job.state = "failed"
                emit(session, job, "failed", "verify", "brief.invalid")
                session.delete(dispatch)
                return True
            job.state = "partial" if partial else "completed"
            emit(
                session,
                job,
                job.state,
                "gmail",
                f"job.{interruption}"
                if interruption
                else "gmail.missing"
                if partial
                else "brief.verified",
                artifact_id,
            )
            session.delete(dispatch)
        return True
