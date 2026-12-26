"""Rolling summaries of consented minute intervals in the local account ledger."""

import json
from datetime import UTC, datetime

from sqlalchemy import func, select

from .db import Interval


def rolling_summary(session, owner, now, hours):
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
    seconds = {kind: count * 60 for kind, count in session.execute(query)}
    idle = seconds.pop("afk", 0)
    return {
        "window_start_utc": datetime.fromtimestamp(start, UTC).isoformat(),
        "window_end_utc": datetime.fromtimestamp(end, UTC).isoformat(),
        "window_hours": hours,
        "total_active_seconds": sum(seconds.values()),
        "total_idle_seconds": idle,
        "app_usage": json.dumps([{"app": k, "seconds": v} for k, v in seconds.items()]),
        # These signals are not measured by the local interval collector.
        "meeting_count": None,
        "focus_time_seconds": None,
        "idle_time_seconds": idle,
        "created_at": datetime.fromtimestamp(now, UTC).isoformat(),
    }
