"""Rolling summaries of consented minute intervals in the local account ledger."""

from datetime import UTC, datetime, timedelta
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import func, select

from .db import Interval
from .limits import bound


def oldest_day(now):
    # Keep today and N previous local calendar days. Never split a daily recap.
    days = bound("PEBBLE_ACTIVITY_RETENTION_DAYS")
    if not days:
        return None
    return (datetime.fromtimestamp(now).date() - timedelta(days=days)).isoformat()


class CategoryUsage(BaseModel):
    category: Literal["browser", "editor", "terminal"]
    seconds: int


class ActivitySummary(BaseModel):
    window_start_utc: str
    window_end_utc: str
    window_hours: Literal[12, 24]
    total_active_seconds: int
    total_idle_seconds: int
    category_usage: list[CategoryUsage]
    meeting_count: None = None
    focus_time_seconds: None = None
    idle_time_seconds: int
    created_at: str


def rolling_summary(session, owner, now, hours) -> ActivitySummary:
    # Each interval represents a complete minute. Exclude the current partial minute.
    end = now // 60 * 60
    start = end - hours * 3600
    query = (
        select(Interval.kind, func.count())
        .filter_by(**owner)
        .where(Interval.start >= start, Interval.start < end)
        .group_by(Interval.kind)
        .order_by(Interval.kind)
    )
    if cutoff := oldest_day(now):
        query = query.where(Interval.day >= cutoff)
    seconds = {kind: count * 60 for kind, count in session.execute(query)}
    idle = seconds.pop("afk", 0)
    return ActivitySummary(
        window_start_utc=datetime.fromtimestamp(start, UTC).isoformat(),
        window_end_utc=datetime.fromtimestamp(end, UTC).isoformat(),
        window_hours=hours,
        total_active_seconds=sum(seconds.values()),
        total_idle_seconds=idle,
        category_usage=[
            CategoryUsage(category=kind, seconds=duration) for kind, duration in seconds.items()
        ],
        idle_time_seconds=idle,
        created_at=datetime.fromtimestamp(now, UTC).isoformat(),
    )
