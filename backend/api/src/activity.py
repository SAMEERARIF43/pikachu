"""Local-only minute observations and closed-day coaching."""

import re
import time
from contextlib import nullcontext
from datetime import datetime

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select

from .audit import audit
from .db import Interval, Recap, Tracking, uid
from .limits import blocked, require_enabled
from .protocol import Problem
from .summary_service import ActivitySummary, oldest_day, rolling_summary


def now_seconds():
    return int(time.time())


def local_day(seconds):
    return datetime.fromtimestamp(seconds).date().isoformat()


class Controls(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    generation: str | None = Field(None, max_length=32)
    enabled: bool | None = None
    paused: bool | None = None
    labels: bool | None = None


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    generation: str = Field(max_length=32)
    start: int
    afk: bool
    context: str = Field(max_length=32)
    private: bool | None = None
    banking: bool | None = None
    password_manager: bool | None = None
    drm: bool | None = None
    domain: str | None = Field(None, max_length=253)
    project: str | None = Field(None, max_length=64)


def permitted(sample):
    return sample.context in {"editor", "browser", "terminal"} and all(
        flag is False
        for flag in (sample.private, sample.banking, sample.password_manager, sample.drm)
    )


def safe_label(sample):
    if sample.context == "editor" and sample.project in {"Pebble", "Northwind"}:
        return sample.project
    if sample.context == "browser" and sample.domain:
        # Only emit constants. Never guess a registrable domain by splitting a URL.
        host = sample.domain
        if not re.fullmatch(r"[a-zA-Z0-9.-]+", host):
            return None
        if any(
            not part or len(part) > 63 or part.startswith("-") or part.endswith("-")
            for part in host.split(".")
        ):
            return None
        for base in ("github.com", "youtube.com"):
            if host.lower() == base or host.lower().endswith("." + base):
                return base
    return None


def settings(row):
    return {
        "enabled": row.enabled if row else False,
        "paused": row.paused if row else False,
        "labels": row.labels if row else False,
        "generation": row.generation if row else None,
        "kill_switch": blocked(),
        "preserves_pause_on_delete": True,
    }


def scope(request):
    owner = request.state.owner
    return {"user_id": owner.user_id, "workspace_id": owner.workspace_id}


def capture(session, key, sample):
    require_enabled()
    row = session.get(Tracking, key)
    now = now_seconds()
    if (
        not row
        or not row.enabled
        or row.paused
        or row.generation != sample.generation
        or sample.start < row.since
        or sample.start != now // 60 * 60 - 60
        or not permitted(sample)
    ):
        return False
    day = local_day(sample.start)
    if session.get(Interval, {**key, "start": sample.start}) or session.get(
        Recap, {**key, "day": day}
    ):
        return False
    label = safe_label(sample) if row.labels and not sample.afk else None
    session.add(
        Interval(
            **key,
            start=sample.start,
            day=day,
            kind="afk" if sample.afk else sample.context,
            label=label,
        )
    )
    return True


def require_loopback(request: Request):
    if not request.client or request.client.host not in {"127.0.0.1", "::1"}:
        raise Problem(403, "Activity is local only.", "Use the loopback API.")


def activity_routes(app, db):
    if not db.sqlite:
        return

    router = APIRouter(dependencies=[Depends(require_loopback)])

    @router.get("/api/activity/12h-summary")
    def summary_12h(request: Request) -> ActivitySummary:
        with db.read() as session:
            return rolling_summary(session, scope(request), now_seconds(), 12)

    @router.get("/api/activity/24h-summary")
    def summary_24h(request: Request) -> ActivitySummary:
        with db.read() as session:
            return rolling_summary(session, scope(request), now_seconds(), 24)

    @router.get("/api/activity/consent")
    @router.get("/v1/activity")
    def tracking(request: Request):
        with db.read() as session:
            return settings(session.get(Tracking, scope(request)))

    @router.patch("/v1/activity")
    def configure_tracking(request: Request, body: Controls):
        changes = body.model_dump(exclude_none=True, exclude={"generation"})
        if not changes:
            raise Problem(422, "No setting supplied.", "Choose a tracking control.")
        # Cancel capture before waiting for the writer. Even a failed pause
        # must leave voice off until a fresh, authorized enable.
        pause = (
            app.state.voice.pausing(request.state.owner) if body.paused is True else nullcontext()
        )
        with pause, db.write() as session:
            key = scope(request)
            row = session.get(Tracking, key)
            if body.enabled or body.labels or body.paused is False:
                require_enabled()
                if body.generation != (row.generation if row else None):
                    raise Problem(409, "Activity controls changed.", "Reload before opting in.")
            if row is None:
                row = Tracking(**key)
                session.add(row)
            for name, value in changes.items():
                setattr(row, name, value)
            row.generation = uid()
            row.since = now_seconds()
            session.flush()
            return settings(row)

    @router.post("/v1/activity/intervals")
    def observe(request: Request, body: Observation):
        with db.write() as session:
            return {"recorded": capture(session, scope(request), body)}

    @router.get("/v1/activity/intervals")
    def intervals(request: Request):
        with db.read() as session:
            query = (
                select(Interval.start, Interval.kind, Interval.label, Interval.day)
                .filter_by(**scope(request))
                .order_by(Interval.start)
            )
            if cutoff := oldest_day(now_seconds()):
                query = query.where(Interval.day >= cutoff)
            return [dict(row) for row in session.execute(query).mappings()]

    @router.get("/v1/activity/recaps")
    def recaps(request: Request):
        with db.read() as session:
            query = (
                select(Recap.day, Recap.active_minutes, Recap.afk_minutes, Recap.suggestion)
                .filter_by(**scope(request))
                .order_by(Recap.day)
            )
            if cutoff := oldest_day(now_seconds()):
                query = query.where(Recap.day >= cutoff)
            return [dict(row) for row in session.execute(query).mappings()]

    @router.delete("/v1/activity", status_code=204)
    def clear_activity(request: Request):
        with db.write() as session:
            key = scope(request)
            row = session.get(Tracking, key)
            for table in (Interval, Recap):
                session.execute(delete(table).filter_by(**key))
            # Pause also governs voice and teaching. Only an explicit resume clears it.
            if row is None:
                row = Tracking(**key)
                session.add(row)
            row.enabled = row.labels = False
            row.generation = uid()
            row.since = 0
        return Response(status_code=204)

    app.include_router(router)


def recap_due(db):
    if not db.sqlite:
        return
    now = now_seconds()
    cutoff = oldest_day(now)
    # Allow a minute for the last complete bucket before closing the local day.
    before = local_day(now - 60)
    group = (Interval.user_id, Interval.workspace_id, Interval.day)
    done = (
        select(Recap)
        .filter(
            Recap.user_id == Interval.user_id,
            Recap.workspace_id == Interval.workspace_id,
            Recap.day == Interval.day,
        )
        .exists()
    )
    pending = (
        select(*group, func.count(), func.count().filter(Interval.kind == "afk"))
        .join(
            Tracking,
            (Tracking.user_id == Interval.user_id)
            & (Tracking.workspace_id == Interval.workspace_id),
        )
        .where(Tracking.enabled, ~Tracking.paused, Interval.day < before, ~done)
        .group_by(*group)
        .order_by(Interval.day)
        .limit(32)
    )
    # Keep aggregation and insert in the same serialized transaction as deletion.
    with db.write() as session:
        # Worker maintenance applies the same age limit to each account, even
        # when paused. The operator switch must never prevent privacy cleanup.
        if cutoff:
            for table in (Interval, Recap):
                session.execute(delete(table).where(table.day < cutoff))
        if blocked():
            return
        rows = session.execute(pending).all()
        for user, workspace, day, total, afk in rows:
            active = total - afk
            if not active:
                tip = (
                    "Only away time was recorded. Check tracking coverage before planning changes."
                )
            elif afk >= active:
                tip = "Away time matched or exceeded active time. Try scheduling a protected focus block."
            else:
                tip = "Active time exceeded away time. Plan a short break between work blocks."
            session.add(
                Recap(
                    user_id=user,
                    workspace_id=workspace,
                    day=day,
                    active_minutes=active,
                    afk_minutes=afk,
                    suggestion=tip,
                )
            )
    if rows:
        audit("activity.recap", count=len(rows))
