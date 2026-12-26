"""Deterministic live projection. Provider text is never copied into an artifact."""

import hashlib
import time
from datetime import UTC, datetime, timedelta
from email.utils import parseaddr

from sqlalchemy import func, select

from .contracts import InvalidOutput, validate
from .db import Dispatch, Grant, Job, LiveJob, uid
from .google import EMAIL, GoogleUnavailable, GrantRevoked
from .ledger import emit
from .protocol import Owner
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


def live_brief(job, live, artifact_id, retrieved):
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
        if job.state == "queued":
            count = session.scalar(
                select(func.count())
                .select_from(Job)
                .filter_by(user_id=job.user_id, state="running")
            )
            if count >= 2:
                return False
        owner, account = Owner(job.user_id, job.workspace_id), live.account
        grant = _row(session, owner, service, account)
        grant_key = grant.authorization_id if grant else None
        encrypted = grant.encrypted_refresh if grant else None
        calendar_only, meeting = live.calendar_only, live.meeting
        live.lease = lease
        dispatch.due = time.time() + 120
        job.state = "running"
        if encrypted and not calendar_only:
            emit(session, job, "step_started", service, f"{service}.fetch")

    def authorize():
        with db.read() as session:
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
    result = None
    gap = None
    try:
        now = datetime.now(UTC)
        if service == "gmail" and calendar_only:
            gap = "Calendar-only scope accepted. Email context was not read."
        else:
            if not provider:
                raise GoogleUnavailable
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
        grant = _row(session, owner, service, account)
        same_grant = grant and grant.authorization_id == grant_key and grant.encrypted_refresh
        if revoked and same_grant:
            grant.encrypted_refresh = None
        if (
            not live
            or live.lease != lease
            or not _same(job, dispatch, ticket)
            or job.state != "running"
        ):
            return False
        live.lease = None
        if service == "calendar":
            if not result or not same_grant or revoked:
                job.state = "failed"
                emit(session, job, "failed", "calendar", "calendar.unavailable")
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
            live.mail, live.mail_gap = result or [], gap
            live.gmail_authorization = grant_key
            try:
                with session.begin_nested():
                    artifact_id, partial = publish(session, job, live=live)
            except InvalidOutput:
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
                "gmail.missing" if partial else "brief.verified",
                artifact_id,
            )
            session.delete(dispatch)
        return True
