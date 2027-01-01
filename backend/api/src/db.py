"""File-backed SQLite in WAL mode. Keep dialect-specific locking here."""

import os
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    UniqueConstraint,
    create_engine,
    event,
    select,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from .audit import audit, request_deadline
from .contracts import validate

DEFAULT_LEDGER = Path(__file__).resolve().parents[1] / "pebble.sqlite3"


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

    @property
    def agent_preview(self) -> bool:
        # Normal submission fingerprints are SHA-256 hex strings.
        return self.fingerprint.startswith("agent-preview:")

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


class Approval(Base):
    """One immutable signed Northwind proposal per job revision."""

    __tablename__ = "agent_approvals"
    __table_args__ = (
        UniqueConstraint("job_id", "revision"),
        CheckConstraint(
            "(decision IS NULL AND consumed_at IS NULL AND simulation_id IS NULL) OR "
            "(decision IS NOT NULL AND consumed_at IS NOT NULL AND "
            "((decision = 'approve' AND simulation_id IS NOT NULL) OR "
            "(decision = 'reject' AND simulation_id IS NULL)))"
        ),
    )
    id: Mapped[str] = mapped_column(primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"))
    revision: Mapped[int]
    proposal_id: Mapped[str] = mapped_column(unique=True)
    key_id: Mapped[str]
    issued_at: Mapped[str]
    record: Mapped[str]
    decision: Mapped[str | None]
    consumed_at: Mapped[str | None]
    revoked_at: Mapped[str | None]
    # Unique inert intent. Never a worker Dispatch or an external write.
    simulation_id: Mapped[str | None] = mapped_column(unique=True)


class AgentStep(Base):
    """Full step envelope at the corresponding legacy job event position."""

    __tablename__ = "agent_steps"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True)
    sequence: Mapped[int] = mapped_column(primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)


class Database:
    def __init__(self, url: str | None = None):
        default = "sqlite:///" + str(DEFAULT_LEDGER)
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
                mode = conn.execute("PRAGMA journal_mode=WAL").fetchone()[0]
                if mode != "wal":
                    raise RuntimeError("SQLite WAL unavailable")
                conn.execute("PRAGMA synchronous=FULL")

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


class DailySpend(Base):
    """One UTC allowance across all workspaces, independent of job deletion."""

    __tablename__ = "provider_daily_spend"
    user_id: Mapped[str] = mapped_column(primary_key=True)
    day: Mapped[str] = mapped_column(primary_key=True)
    micros: Mapped[int]


class JobSpend(Base):
    __tablename__ = "provider_job_spend"
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True)
    micros: Mapped[int]


class ProviderLease(Base):
    """One in-flight Google HTTP request, shared by API and worker processes."""

    __tablename__ = "google_request_leases"
    id: Mapped[str] = mapped_column(primary_key=True)
    expires: Mapped[float]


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
