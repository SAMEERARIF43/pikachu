"""Pilot limits. UTC counters are transactional and survive history deletion."""

import os
import time
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime

from .audit import audit, request_deadline
from .db import Usage
from .protocol import Problem

DEFAULTS = {
    "PEBBLE_ACTIVITY_RETENTION_DAYS": (30, 0, 3650),
    "PEBBLE_RUNNING_LIMIT": (2, 1, 20),
    "PEBBLE_UNFINISHED_LIMIT": (20, 1, 500),
    "PEBBLE_DAILY_JOB_LIMIT": (100, 1, 5000),
    "PEBBLE_DAILY_PROVIDER_LIMIT": (500, 1, 50000),
    "PEBBLE_API_TIMEOUT_SECONDS": (20, 1, 120),
    "PEBBLE_PROVIDER_TIMEOUT_SECONDS": (5, 1, 30),
    "PEBBLE_JOB_TIMEOUT_SECONDS": (86400, 1, 604800),
    "PEBBLE_STEP_TIMEOUT_SECONDS": (45, 1, 300),
    "PEBBLE_STEP_RETRIES": (2, 0, 8),
    "PEBBLE_RETRY_BACKOFF_SECONDS": (5, 1, 60),
}


def bound(name):
    default, low, high = DEFAULTS[name]
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        raise RuntimeError(f"Invalid {name}") from None
    if not low <= value <= high:
        raise RuntimeError(f"Invalid {name}")
    return value


def validate_limits():
    for name in DEFAULTS:
        bound(name)


def enabled(name):
    # Unknown values are treated as on so a typo cannot enable provider access.
    return os.getenv(name, "").strip().lower() not in ("", "0", "false", "off", "no")


def blocked(live=False):
    return enabled("PEBBLE_KILL_SWITCH") or (live and enabled("PEBBLE_LIVE_GOOGLE_DISABLED"))


def require_enabled(live=False):
    if blocked(live):
        raise Problem(
            503,
            "Pilot work is disabled.",
            "Contact the operator before retrying.",
            reason="kill_switch",
        )


def job_deadline(job):
    return job.created + bound("PEBBLE_JOB_TIMEOUT_SECONDS")


def spend(session, owner, kind, *, debit=True):
    day = datetime.now(UTC).date().isoformat()
    pk = (owner.user_id, owner.workspace_id, day, kind)
    cap = bound("PEBBLE_DAILY_JOB_LIMIT" if kind == "job" else "PEBBLE_DAILY_PROVIDER_LIMIT")
    row = session.get(Usage, pk)
    if row and row.count >= cap:
        audit("budget.reject", owner=owner, count=row.count, outcome="rejected", reason=kind)
        raise Problem(
            429,
            "Daily pilot budget reached.",
            "Try again after midnight UTC.",
            reason="daily_" + kind,
        )
    if not debit:
        return
    if row:
        row.count += 1
    else:
        session.add(Usage(user_id=pk[0], workspace_id=pk[1], day=day, kind=kind, count=1))


provider_context = ContextVar("provider_context", default=None)


@contextmanager
def provider_budget(db, owner, deadline, *, authorize=None):
    marker = provider_context.set((db, owner, deadline, authorize))
    try:
        yield
    finally:
        provider_context.reset(marker)


def reserve_provider():
    require_enabled(live=True)
    timeout = bound("PEBBLE_PROVIDER_TIMEOUT_SECONDS")
    context = provider_context.get()
    if context is not None:
        db, owner, deadline, authorize = context
        if deadline <= time.time():
            raise TimeoutError
        with db.write() as session:
            spend(session, owner, "provider")
        if authorize is not None:
            authorize()
        require_enabled(live=True)
        timeout = min(timeout, deadline - time.time())
        if timeout <= 0:
            raise TimeoutError
    api_deadline = request_deadline.get()
    if api_deadline is not None:
        timeout = min(timeout, api_deadline - time.monotonic())
        if timeout <= 0:
            raise TimeoutError
    return timeout
