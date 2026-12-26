"""Structured security traces. Callers supply event codes, never exception text."""

import hashlib
import json
import logging
import re
from contextvars import ContextVar
from datetime import UTC, datetime

request_id = ContextVar("audit_request_id", default=None)
request_deadline = ContextVar("api_deadline", default=None)
logger = logging.getLogger("pebble.audit")
logger.setLevel(logging.INFO)
handler = logging.StreamHandler()
handler.setFormatter(logging.Formatter("%(message)s"))
logger.addHandler(handler)


def valid_code(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[a-z][a-z0-9_.]{0,63}", value))


def audit(
    event,
    *,
    owner=None,
    job=None,
    artifact_id=None,
    grant_id=None,
    outcome="ok",
    reason=None,
    count=None,
):
    if not all(valid_code(code) for code in (event, outcome)) or (
        reason is not None and not valid_code(reason)
    ):
        raise ValueError("Invalid audit code")
    entry = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "event": event,
        "outcome": outcome,
    }
    if request_id.get():
        entry["request_id"] = request_id.get()
    if reason:
        entry["reason"] = reason
    if count is not None:
        entry["count"] = int(count)
    subject = job or owner
    for name, value in (
        ("user_id", getattr(subject, "user_id", None)),
        ("workspace_id", getattr(subject, "workspace_id", None)),
        ("job_id", getattr(job, "id", None)),
        ("artifact_id", artifact_id),
        ("grant_id", grant_id),
    ):
        if value is not None:
            entry[name] = hashlib.sha256(value.encode()).hexdigest()
    logger.info(json.dumps(entry, separators=(",", ":")))


def queue_job_event(session, job, kind, artifact_id):
    session.info.setdefault("job_audit", []).append(
        (
            session.get_nested_transaction(),
            {"job": job, "outcome": kind, "artifact_id": artifact_id},
        )
    )
