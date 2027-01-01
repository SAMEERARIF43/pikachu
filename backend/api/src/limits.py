"""Pilot limits. UTC counters are transactional and survive history deletion."""

import os
import time
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime

from sqlalchemy import delete, func, select

from .audit import audit, request_deadline
from .db import DailySpend, JobSpend, ProviderLease, Usage, uid
from .protocol import Problem

DEFAULTS = {
    "PEBBLE_ACTIVITY_RETENTION_DAYS": (30, 0, 3650),
    "PEBBLE_RUNNING_LIMIT": (2, 1, 20),
    "PEBBLE_UNFINISHED_LIMIT": (20, 1, 500),
    "PEBBLE_DAILY_JOB_LIMIT": (100, 1, 5000),
    "PEBBLE_DAILY_PROVIDER_LIMIT": (500, 1, 50000),
    "PEBBLE_PROVIDER_CONCURRENCY": (3, 1, 100),
    "PEBBLE_PROVIDER_COST_MICROS": (0, 0, 10**12),
    "PEBBLE_DAILY_USER_SPEND_LIMIT_MICROS": (0, 0, 10**12),
    "PEBBLE_JOB_SPEND_LIMIT_MICROS": (0, 0, 10**12),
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
    pricing = [name for name in DEFAULTS if name.endswith("_MICROS")]
    if any(name in os.environ for name in pricing) and (
        not all(name in os.environ for name in pricing) or not bound("PEBBLE_PROVIDER_COST_MICROS")
    ):
        raise RuntimeError("Set a positive provider cost and both spend limits together.")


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


def provider_cost(session, owner, *, job_id=None, new_job=False, debit=False):
    """Preflight on admission, then charge a fixed upper bound before each attempt."""
    cost = bound("PEBBLE_PROVIDER_COST_MICROS")
    if not cost:
        return
    day = datetime.now(UTC).date().isoformat()
    daily = session.get(DailySpend, (owner.user_id, day))
    if daily is None:
        daily = DailySpend(user_id=owner.user_id, day=day, micros=0)
    budgets = [("user", daily, bound("PEBBLE_DAILY_USER_SPEND_LIMIT_MICROS"))]
    if job_id or new_job:
        task = session.get(JobSpend, job_id) if job_id else None
        if task is None:
            task = JobSpend(job_id=job_id, micros=0)
        budgets.append(("job", task, bound("PEBBLE_JOB_SPEND_LIMIT_MICROS")))
    for scope, row, cap in budgets:
        if row.micros + cost > cap:
            audit("budget.reject", owner=owner, outcome="rejected", reason=scope + "_spend")
            raise Problem(
                429,
                "Provider spend limit reached.",
                "Review the spending limit before retrying.",
                reason="spend_limit",
            )
    if debit:
        for scope, row, cap in budgets:
            if row.micros * 5 < cap * 4 <= (row.micros + cost) * 5:
                audit(
                    "budget.warning", owner=owner, reason=scope + "_spend", count=row.micros + cost
                )
            row.micros += cost
            session.add(row)


provider_context = ContextVar("provider_context", default=None)


@contextmanager
def provider_budget(db, owner, deadline, *, job_id=None, authorize=None):
    marker = provider_context.set((db, owner, deadline, job_id, authorize))
    try:
        yield
    finally:
        provider_context.reset(marker)


def remaining(deadline):
    require_enabled(live=True)
    timeout = deadline - time.time()
    api_deadline = request_deadline.get()
    if api_deadline is not None:
        timeout = min(timeout, api_deadline - time.monotonic())
    if timeout <= 0:
        raise TimeoutError
    return timeout


def _provider_context():
    context = provider_context.get()
    if context is None:
        raise Problem(503, "Missing provider budget.", "Start an authorized request.")
    return context


def provider_deadline():
    _, _, deadline, _, _ = _provider_context()
    return min(deadline, time.time() + bound("PEBBLE_PROVIDER_TIMEOUT_SECONDS"))


@contextmanager
def reserve_provider(*, expires_at=None):
    db, owner, deadline, job_id, authorize = _provider_context()
    if expires_at is not None:
        deadline = min(deadline, expires_at)
    lease_id = uid()
    # Serialize the final authorization, capacity check and both debits.
    # Never hold the ledger write lock during an HTTP request.
    with db.write() as session:
        if authorize:
            authorize(session)
        now = time.time()
        timeout = min(remaining(deadline), bound("PEBBLE_PROVIDER_TIMEOUT_SECONDS"))
        session.execute(delete(ProviderLease).where(ProviderLease.expires <= now))
        if session.scalar(select(func.count()).select_from(ProviderLease)) >= bound(
            "PEBBLE_PROVIDER_CONCURRENCY"
        ):
            raise Problem(
                429, "Provider busy.", "Retry when a request finishes.", reason="provider_busy"
            )
        spend(session, owner, "provider")
        provider_cost(session, owner, job_id=job_id, debit=True)
        expires = now + timeout
        # Leave room for cancellation and connection teardown before treating
        # a slot as abandoned. This never extends the actual request deadline.
        session.add(ProviderLease(id=lease_id, expires=expires + 5))
    try:
        if authorize:
            authorize()
        yield remaining(expires)
        # Also reject a transport that returned late without raising a timeout.
        remaining(expires)
    finally:
        # An expired API request must still release its own slot. Keep its
        # charge and restore the deadline before any caller can write results.
        marker = request_deadline.set(None)
        try:
            with db.write() as session:
                session.execute(delete(ProviderLease).where(ProviderLease.id == lease_id))
        finally:
            request_deadline.reset(marker)
