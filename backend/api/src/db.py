"""File-backed SQLite in WAL mode. Keep dialect-specific locking here."""

import os
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from sqlalchemy import JSON, ForeignKey, UniqueConstraint, create_engine, event, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from .audit import audit, request_deadline
from .contracts import validate


def uid() -> str:
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class Writer(Base):
    """Serialize short ledger writes on databases with row locking."""

    __tablename__ = "writer"
    id: Mapped[int] = mapped_column(primary_key=True)


class Job(Base):
    __tablename__ = "jobs"
    __table_args__ = (UniqueConstraint("user_id", "workspace_id", "request_key"),)
    id: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[str] = mapped_column(index=True)
    workspace_id: Mapped[str]
    request_key: Mapped[str]
    fingerprint: Mapped[str]
    scenario: Mapped[str]
    meeting_id: Mapped[str | None]
    version: Mapped[int] = mapped_column(default=1)
    state: Mapped[str] = mapped_column(default="queued", index=True)
    last_sequence: Mapped[int] = mapped_column(default=0)
    created: Mapped[float] = mapped_column(default=time.time)
    matched_at: Mapped[str | None]

    def receipt(self):
        return validate(
            "Job",
            {
                "job_id": self.id,
                "version": self.version,
                "state": self.state,
                "last_sequence": self.last_sequence,
            },
        )


class Dispatch(Base):
    """At most one pending checkpoint per job, including suspended jobs."""

    __tablename__ = "dispatches"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), primary_key=True)
    revision: Mapped[int]
    step: Mapped[str]
    attempts: Mapped[int] = mapped_column(default=0)
    due: Mapped[float] = mapped_column(index=True)


class Event(Base):
    __tablename__ = "events"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), primary_key=True)
    sequence: Mapped[int] = mapped_column(primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)


class Artifact(Base):
    __tablename__ = "artifacts"
    __table_args__ = (UniqueConstraint("job_id", "revision", "kind"),)
    id: Mapped[str] = mapped_column(primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"))
    revision: Mapped[int]
    kind: Mapped[str]
    payload: Mapped[dict] = mapped_column(JSON)
    provider_message_id: Mapped[str | None]
    expires: Mapped[float]


class Applied(Base):
    __tablename__ = "applied_commands"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), primary_key=True)
    command_key: Mapped[str] = mapped_column(primary_key=True)
    fingerprint: Mapped[str]
    receipt: Mapped[dict] = mapped_column(JSON)


class Database:
    def __init__(self, url: str | None = None):
        default = "sqlite:///" + str(Path(__file__).resolve().parents[1] / "pebble.sqlite3")
        self.engine = create_engine(
            url or os.getenv("PEBBLE_DATABASE_URL", default), hide_parameters=True
        )
        self.sqlite = self.engine.dialect.name == "sqlite"
        if self.sqlite:

            @event.listens_for(self.engine, "connect")
            def configure(conn, _):
                conn.isolation_level = None
                conn.execute("PRAGMA busy_timeout=5000")
                conn.execute("PRAGMA foreign_keys=ON")
                conn.execute("PRAGMA secure_delete=ON")
                conn.execute("PRAGMA journal_mode=WAL")

            @event.listens_for(self.engine, "begin")
            def begin(conn):
                write = conn.get_execution_options().get("ledger_write")
                conn.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")

        with self.write(bootstrap=True) as session:
            Base.metadata.create_all(session.connection())
            if not self.sqlite and not session.get(Writer, 1):
                session.add(Writer(id=1))

    @contextmanager
    def write(self, *, bootstrap=False):
        # No network, sleep or streaming while holding this transaction.
        with Session(self.engine, expire_on_commit=False) as session:

            @event.listens_for(session, "after_soft_rollback")
            def clear_uncommitted(sess, transaction):
                sess.info["job_audit"] = [
                    item for item in sess.info.get("job_audit", []) if item[0] is not transaction
                ]

            with session.begin():
                session.connection(execution_options={"ledger_write": True})
                if not self.sqlite and not bootstrap:
                    session.execute(
                        select(Writer).where(Writer.id == 1).with_for_update()
                    ).scalar_one()
                yield session
                deadline = request_deadline.get()
                if deadline is not None and time.monotonic() >= deadline:
                    raise TimeoutError
            for _, fields in session.info.get("job_audit", []):
                audit("job.state", **fields)

    def read(self):
        return Session(self.engine)


class Consent(Base):
    __tablename__ = "google_consents"
    id: Mapped[str] = mapped_column(primary_key=True)
    state_digest: Mapped[str] = mapped_column(unique=True)
    session_digest: Mapped[str]
    user_id: Mapped[str]
    workspace_id: Mapped[str]
    service: Mapped[str]
    account: Mapped[str]
    verifier: Mapped[str | None]
    expires: Mapped[float]
    status: Mapped[str]
    job_id: Mapped[str | None]


class Grant(Base):
    __tablename__ = "google_grants"
    __table_args__ = (UniqueConstraint("user_id", "workspace_id", "service"),)
    id: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[str]
    workspace_id: Mapped[str]
    service: Mapped[str]
    account: Mapped[str]
    authorization_id: Mapped[str]
    encrypted_refresh: Mapped[str | None]


class Memory(Base):
    __tablename__ = "memory_items"
    id: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[str]
    workspace_id: Mapped[str]
    kind: Mapped[str]
    value: Mapped[str]


class DraftEdit(Base):
    __tablename__ = "private_draft_edits"
    artifact_id: Mapped[str] = mapped_column(ForeignKey("artifacts.id"), primary_key=True)
    subject: Mapped[str]
    body: Mapped[str]


class LiveJob(Base):
    __tablename__ = "google_jobs"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), primary_key=True)
    account: Mapped[str]
    calendar_authorization: Mapped[str | None]
    meeting: Mapped[dict | None] = mapped_column(JSON)
    mail: Mapped[list | None] = mapped_column(JSON)
    mail_gap: Mapped[str | None]
    gmail_authorization: Mapped[str | None]
    calendar_only: Mapped[bool] = mapped_column(default=False)
    lease: Mapped[str | None]


class Usage(Base):
    __tablename__ = "pilot_daily_usage"
    user_id: Mapped[str] = mapped_column(primary_key=True)
    workspace_id: Mapped[str] = mapped_column(primary_key=True)
    day: Mapped[str] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(primary_key=True)
    count: Mapped[int]


class ArtifactReceipt(Base):
    __tablename__ = "artifact_receipts"
    artifact_id: Mapped[str] = mapped_column(ForeignKey("artifacts.id"), primary_key=True)
    retrieved_at: Mapped[str]


class ActivityScope:
    user_id: Mapped[str] = mapped_column(primary_key=True)
    workspace_id: Mapped[str] = mapped_column(primary_key=True)


class Tracking(ActivityScope, Base):
    __tablename__ = "activity_settings"
    enabled: Mapped[bool] = mapped_column(default=False)
    paused: Mapped[bool] = mapped_column(default=False)
    labels: Mapped[bool] = mapped_column(default=False)
    generation: Mapped[str]
    since: Mapped[int]


class Interval(ActivityScope, Base):
    __tablename__ = "activity_intervals"
    start: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[str] = mapped_column(index=True)
    kind: Mapped[str]
    label: Mapped[str | None]


class Recap(ActivityScope, Base):
    __tablename__ = "activity_recaps"
    day: Mapped[str] = mapped_column(primary_key=True)
    active_minutes: Mapped[int]
    afk_minutes: Mapped[int]
    suggestion: Mapped[str]


class Playbook(Base):
    __tablename__ = "playbooks"
    id: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[str] = mapped_column(index=True)
    workspace_id: Mapped[str]
    document: Mapped[dict] = mapped_column(JSON)


# Legacy local activity files are separate from authenticated account data.
class ActivityDB:
    def __init__(self, db_path: str = "activity.db"):
        self.db_path = db_path
        self._init_db()

    def _connect(self):
        import sqlite3

        return sqlite3.connect(self.db_path)

    def _init_db(self):
        """Initialize database schema"""
        with self._connect() as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS activity_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp_utc TEXT NOT NULL,
                    app_name TEXT NOT NULL,
                    app_category TEXT,
                    duration_seconds INTEGER NOT NULL,
                    is_idle BOOLEAN NOT NULL DEFAULT 0,
                    window_title TEXT,
                    app_path TEXT,
                    metadata TEXT,
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                )
            """)

            conn.execute("""
                CREATE TABLE IF NOT EXISTS activity_summaries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    window_start_utc TEXT NOT NULL,
                    window_end_utc TEXT NOT NULL,
                    window_hours REAL NOT NULL,
                    total_active_seconds INTEGER NOT NULL,
                    total_idle_seconds INTEGER NOT NULL,
                    app_usage TEXT,
                    meeting_count INTEGER NOT NULL,
                    focus_time_seconds INTEGER,
                    idle_time_seconds INTEGER,
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                )
            """)

            conn.execute("""
                CREATE TABLE IF NOT EXISTS consent_settings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    consent_enabled BOOLEAN NOT NULL DEFAULT 0,
                    consent_consent_gated BOOLEAN NOT NULL DEFAULT 0,
                    window_title_redaction BOOLEAN NOT NULL DEFAULT 0,
                    excluded_apps TEXT,
                    retention_days INTEGER NOT NULL DEFAULT 14,
                    created_at TEXT NOT NULL DEFAULT (datetime('now')),
                    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
                )
            """)

            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_events_timestamp ON activity_events(timestamp_utc)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_summaries_window ON activity_summaries(window_start_utc, window_end_utc)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_consent_enabled ON consent_settings(consent_enabled)"
            )

            conn.execute("""
                INSERT INTO consent_settings (consent_enabled, consent_consent_gated, window_title_redaction, excluded_apps, retention_days)
                SELECT 0, 0, 0, '[]', 14 WHERE NOT EXISTS (SELECT 1 FROM consent_settings)
            """)

            conn.commit()

    def add_event(
        self,
        app_name: str,
        app_category: str,
        duration_seconds: int,
        is_idle: bool = False,
        window_title: str = "",
        app_path: str = "",
        metadata: str = "",
    ):
        """Add a new activity event"""
        import json
        from datetime import UTC
        from datetime import datetime as _dt

        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            enabled, excluded = conn.execute(
                "SELECT consent_enabled, excluded_apps FROM consent_settings ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if not enabled or app_name.casefold() in {
                name.casefold() for name in json.loads(excluded or "[]")
            }:
                raise PermissionError("Activity recording is disabled for this app")
            # Keep old callers compatible without retaining titles, paths or arbitrary metadata.
            conn.execute(
                """
                INSERT INTO activity_events (
                    timestamp_utc, app_name, app_category, duration_seconds, is_idle
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (_dt.now(UTC).isoformat(), app_name, app_category, duration_seconds, is_idle),
            )
            conn.commit()

    def get_events_in_window(self, start_utc: str, end_utc: str) -> list:
        """Get all events in a time window"""
        import sqlite3

        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                """
                SELECT * FROM activity_events
                WHERE timestamp_utc >= ? AND timestamp_utc < ?
                ORDER BY timestamp_utc
            """,
                (start_utc, end_utc),
            ).fetchall()
            return [dict(row) for row in rows]

    def get_consent_settings(self) -> dict:
        """Get current consent settings"""
        import sqlite3

        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute("""
                SELECT * FROM consent_settings
                ORDER BY id DESC LIMIT 1
            """).fetchone()
            return dict(row) if row else {}

    def update_consent_settings(
        self,
        consent_enabled: bool,
        consent_gated: bool,
        window_title_redaction: bool,
        excluded_apps: list,
        retention_days: int,
    ):
        """Update consent settings"""
        import json

        with self._connect() as conn:
            conn.execute(
                """
                UPDATE consent_settings
                SET consent_enabled = ?, consent_consent_gated = ?,
                    window_title_redaction = ?, excluded_apps = ?, retention_days = ?
            """,
                (
                    consent_enabled,
                    consent_gated,
                    window_title_redaction,
                    json.dumps(excluded_apps),
                    retention_days,
                ),
            )
            conn.execute("UPDATE consent_settings SET updated_at = datetime('now')")
            conn.commit()

    def get_summary_for_window(self, start_utc: str, end_utc: str):
        """Get precomputed summary for a time window"""
        import sqlite3

        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(
                """
                SELECT * FROM activity_summaries
                WHERE window_start_utc >= ? AND window_end_utc <= ?
                ORDER BY window_start_utc DESC LIMIT 1
            """,
                (start_utc, end_utc),
            ).fetchone()
            return dict(row) if row else None

    def create_summary(self, start_utc: str, end_utc: str, events: list):
        """Create a summary for a time window"""
        import json
        from datetime import UTC
        from datetime import datetime as _dt

        if not events:
            return None

        total_active = 0
        total_idle = 0
        app_usage: dict = {}

        for entry in events:
            if entry["is_idle"]:
                total_idle += entry["duration_seconds"]
            else:
                total_active += entry["duration_seconds"]
                app_name = entry["app_name"]
                app_usage[app_name] = app_usage.get(app_name, 0) + entry["duration_seconds"]
        top_apps = sorted(app_usage.items(), key=lambda x: x[1], reverse=True)[:5]
        top_apps_json = json.dumps([{"app": app, "seconds": secs} for app, secs in top_apps])

        window_hours = (
            _dt.fromisoformat(end_utc).timestamp() - _dt.fromisoformat(start_utc).timestamp()
        ) / 3600

        return {
            "window_start_utc": start_utc,
            "window_end_utc": end_utc,
            "window_hours": round(window_hours, 1),
            "total_active_seconds": total_active,
            "total_idle_seconds": total_idle,
            "app_usage": top_apps_json,
            "meeting_count": None,
            "focus_time_seconds": None,
            "idle_time_seconds": total_idle,
            "created_at": _dt.now(UTC).isoformat(),
        }
