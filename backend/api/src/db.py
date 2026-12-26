"""Job ledger database. SQLite-backed SQLAlchemy models for jobs, events, dispatches, artifacts."""

import logging
import uuid
from contextlib import contextmanager
from datetime import datetime

from sqlalchemy import (
    create_engine,
    Column,
    String,
    Integer,
    DateTime,
    Float,
    Boolean,
    Text,
    JSON,
    func,
    select,
    text,
)
from sqlalchemy.orm import declarative_base, sessionmaker, Session

logger = logging.getLogger(__name__)

Base = declarative_base()


def uid() -> str:
    return uuid.uuid4().hex


class Job(Base):
    __tablename__ = "jobs"
    id = Column(String, primary_key=True)
    user_id = Column(String, nullable=False)
    workspace_id = Column(String, nullable=False)
    request_key = Column(String, nullable=False)
    fingerprint = Column(String, nullable=False)
    scenario = Column(String, nullable=False)
    version = Column(Integer, nullable=False, default=1)
    state = Column(String, nullable=False, default="queued")
    last_sequence = Column(Integer, nullable=False, default=0)
    meeting_id = Column(String, nullable=True)
    matched_at = Column(String, nullable=True)
    created = Column(DateTime, nullable=False, default=datetime.utcnow)

    def receipt(self):
        return {
            "job_id": self.id,
            "version": self.version,
            "state": self.state,
            "last_sequence": self.last_sequence,
            "request_key": self.request_key,
            "scenario": self.scenario,
            "meeting_id": self.meeting_id,
        }


class Event(Base):
    __tablename__ = "events"
    id = Column(String, primary_key=True, default=lambda: uid())
    job_id = Column(String, nullable=False)
    sequence = Column(Integer, nullable=False)
    payload = Column(JSON, nullable=False)


class Dispatch(Base):
    __tablename__ = "dispatches"
    job_id = Column(String, primary_key=True)
    revision = Column(Integer, nullable=False)
    step = Column(String, nullable=False)
    due = Column(Float, nullable=False)
    attempts = Column(Integer, nullable=False, default=0)


class Artifact(Base):
    __tablename__ = "artifacts"
    id = Column(String, primary_key=True)
    kind = Column(String, nullable=False)
    payload = Column(JSON, nullable=False)
    job_id = Column(String, nullable=False)
    revision = Column(Integer, nullable=False)
    expires = Column(Float, nullable=False)
    provider_message_id = Column(String, nullable=True)


class Applied(Base):
    __tablename__ = "applied"
    job_id = Column(String, primary_key=True)
    command_key = Column(String, primary_key=True)
    fingerprint = Column(String, nullable=False)
    receipt = Column(JSON, nullable=False)


class DraftEdit(Base):
    __tablename__ = "draft_edits"
    id = Column(String, primary_key=True)
    subject = Column(String, nullable=False)
    body = Column(String, nullable=False)


class Grant(Base):
    __tablename__ = "grants"
    id = Column(String, primary_key=True, default=lambda: uid())
    user_id = Column(String, nullable=False)
    workspace_id = Column(String, nullable=False)
    service = Column(String, nullable=False)
    account = Column(String, nullable=False)
    encrypted_refresh = Column(String, nullable=False)
    authorization_id = Column(String, nullable=False)


class LiveJob(Base):
    __tablename__ = "live_jobs"
    job_id = Column(String, primary_key=True)
    account = Column(String, nullable=False)
    lease = Column(String, nullable=True)
    calendar_only = Column(Boolean, nullable=False, default=False)
    mail = Column(Text, nullable=True)
    mail_gap = Column(Text, nullable=True)
    meeting = Column(Text, nullable=True)
    calendar_authorization = Column(String, nullable=True)
    gmail_authorization = Column(String, nullable=True)


class Consent(Base):
    __tablename__ = "consents"
    id = Column(String, primary_key=True)
    state_digest = Column(String, nullable=False)
    session_digest = Column(String, nullable=True)
    user_id = Column(String, nullable=False)
    workspace_id = Column(String, nullable=False)
    service = Column(String, nullable=False)
    account = Column(String, nullable=False)
    verifier = Column(String, nullable=True)
    expires = Column(Float, nullable=False)
    status = Column(String, nullable=False)
    job_id = Column(String, nullable=True)


class Memory(Base):
    __tablename__ = "memories"
    id = Column(String, primary_key=True)
    user_id = Column(String, nullable=False)
    workspace_id = Column(String, nullable=False)
    kind = Column(String, nullable=False)
    value = Column(String, nullable=False)


class Database:
    def __init__(self, db_path: str = "ledger.db"):
        if db_path.startswith("sqlite:///"):
            db_path = db_path[len("sqlite:///"):]
        self.db_path = db_path
        self.engine = create_engine(f"sqlite:///{db_path}")
        with self.engine.connect() as conn:
            conn.execute(text("PRAGMA journal_mode=WAL"))
        Base.metadata.create_all(self.engine)
        self._session_factory = sessionmaker(bind=self.engine, class_=Session)

    @contextmanager
    def read(self):
        session = self._session_factory()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    @contextmanager
    def write(self):
        session = self._session_factory()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()


# Activity tracking database (raw sqlite3, separate from the job ledger).
# Used by main.py and summary_service.py for the 12h/24h activity API.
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

            conn.execute("CREATE INDEX IF NOT EXISTS idx_events_timestamp ON activity_events(timestamp_utc)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_summaries_window ON activity_summaries(window_start_utc, window_end_utc)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_consent_enabled ON consent_settings(consent_enabled)")

            conn.execute("""
                INSERT OR IGNORE INTO consent_settings (consent_enabled, consent_consent_gated, window_title_redaction, excluded_apps, retention_days)
                VALUES (0, 0, 0, '[]', 14)
            """)

            conn.commit()

    def add_event(self, app_name: str, app_category: str, duration_seconds: int,
                 is_idle: bool = False, window_title: str = "", app_path: str = "", metadata: str = ""):
        """Add a new activity event"""
        import sqlite3
        from datetime import datetime as _dt
        with self._connect() as conn:
            conn.execute("""
                INSERT INTO activity_events (
                    timestamp_utc, app_name, app_category, duration_seconds,
                    is_idle, window_title, app_path, metadata
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                _dt.utcnow().isoformat(),
                app_name,
                app_category,
                duration_seconds,
                is_idle,
                window_title,
                app_path,
                metadata
            ))
            conn.commit()

    def get_events_in_window(self, start_utc: str, end_utc: str) -> list:
        """Get all events in a time window"""
        import sqlite3
        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute("""
                SELECT * FROM activity_events
                WHERE timestamp_utc >= ? AND timestamp_utc < ?
                ORDER BY timestamp_utc
            """, (start_utc, end_utc)).fetchall()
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

    def update_consent_settings(self, consent_enabled: bool, consent_gated: bool,
                             window_title_redaction: bool, excluded_apps: list,
                             retention_days: int):
        """Update consent settings"""
        import sqlite3
        import json
        with self._connect() as conn:
            conn.execute("""
                UPDATE consent_settings
                SET consent_enabled = ?, consent_consent_gated = ?,
                    window_title_redaction = ?, excluded_apps = ?, retention_days = ?
            """, (
                consent_enabled, consent_gated, window_title_redaction,
                json.dumps(excluded_apps), retention_days
            ))
            conn.execute("UPDATE consent_settings SET updated_at = datetime('now')")
            conn.commit()

    def get_summary_for_window(self, start_utc: str, end_utc: str):
        """Get precomputed summary for a time window"""
        import sqlite3
        with self._connect() as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute("""
                SELECT * FROM activity_summaries
                WHERE window_start_utc >= ? AND window_end_utc <= ?
                ORDER BY window_start_utc DESC LIMIT 1
            """, (start_utc, end_utc)).fetchone()
            return dict(row) if row else None

    def create_summary(self, start_utc: str, end_utc: str, events: list):
        """Create a summary for a time window"""
        import sqlite3
        import json
        from datetime import datetime as _dt

        if not events:
            return None

        total_active = 0
        total_idle = 0
        focus_time = 0
        meeting_count = 0
        app_usage: dict = {}

        for event in events:
            if event['is_idle']:
                total_idle += event['duration_seconds']
            else:
                total_active += event['duration_seconds']
                app_name = event['app_name']
                app_usage[app_name] = app_usage.get(app_name, 0) + event['duration_seconds']
                if app_name in ['VS Code', 'PyCharm', 'IntelliJ IDEA', 'Sublime Text', 'Atom', 'Notepad++']:
                    focus_time += event['duration_seconds']
                if app_name in ['Google Calendar', 'Outlook', 'Apple Calendar']:
                    meeting_count += 1

        top_apps = sorted(app_usage.items(), key=lambda x: x[1], reverse=True)[:5]
        top_apps_json = json.dumps([{"app": app, "seconds": secs} for app, secs in top_apps])

        window_hours = (_dt.fromisoformat(end_utc).timestamp() - _dt.fromisoformat(start_utc).timestamp()) / 3600

        return {
            "window_start_utc": start_utc,
            "window_end_utc": end_utc,
            "window_hours": round(window_hours, 1),
            "total_active_seconds": total_active,
            "total_idle_seconds": total_idle,
            "app_usage": top_apps_json,
            "meeting_count": meeting_count,
            "focus_time_seconds": focus_time,
            "idle_time_seconds": total_idle,
            "created_at": _dt.utcnow().isoformat()
        }
