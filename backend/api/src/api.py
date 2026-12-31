Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
"""FastAPI factory for loopback synthetic sessions. No worker in the API process."""

import asyncio
import json
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException

from .activity import activity_routes, require_loopback
from .agent import agent_routes, replay_steps
from .approvals import ApprovalKeys
from .audit import audit, request_deadline, request_id
from .contracts import InvalidOutput, validate
from .db import Database, Event, Job, uid
from .google import GoogleConfig, GoogleReader
from .ledger import apply, get_artifact, owned, snapshot, submit
from .limits import bound, require_enabled, validate_limits
from .playbooks import Snapshot, playbook_routes
from .protocol import Command, Owner, Problem, Submit
from .voice import voice_routes
from .workspace import digest, unconfigured, workspace_routes

LOCAL_ORIGINS = [
    "http://127.0.0.1:1420",
    "http://localhost:1420",
    "tauri://localhost",
    "http://tauri.localhost",
]
OUTAGE = Problem(503, "Service temporarily unavailable.", "Reconnect and retry with the same key.")


def cursor_error():
    return Problem(
        409, "Event cursor unavailable.", "Reload the job snapshot and resume from last_sequence."
    )


def load_sessions():
    try:
        entries = json.loads(os.environ["PEBBLE_SESSIONS"])
        if (
            not isinstance(entries, dict)
            or not entries
            or not all(
                len(k) >= 32
                and isinstance(v, list)
                and len(v) == 2
                and all(isinstance(x, str) and x.strip() for x in v)
                for k, v in entries.items()
            )
        ):
            raise ValueError
        return entries
    except (KeyError, ValueError):
        raise RuntimeError("Configure local PEBBLE_SESSIONS before starting the API.") from None


def batch(db: Database, owner: Owner, job_id: str, cursor: int):
    with db.read() as session:
        job = owned(session, owner, job_id)
        if cursor > job.last_sequence:
            raise cursor_error()
        stmt = (
            select(Event.payload)
            .where(
                Event.job_id == job_id, Event.sequence > cursor, Event.sequence <= job.last_sequence
            )
            .order_by(Event.sequence)
            .limit(100)
        )
        rows = session.scalars(stmt).all()
        if len(rows) != min(100, job.last_sequence - cursor):
            raise cursor_error()
        for i, row in enumerate(rows, cursor + 1):
            validate("JobEvent", row)
            if row["sequence"] != i or row["job_id"] != job_id:
                raise cursor_error()
        end = job.state not in ("running", "queued", "pausing", "stopping")
        return rows, end and cursor + len(rows) == job.last_sequence


async def stream(db, owner, job_id, cursor, initial):
    rows, done = initial
    heartbeat = time.monotonic()
    while True:
        for row in rows:
            cursor = row["sequence"]
            yield f"id: {cursor}\ndata: {json.dumps(row, separators=(',', ':'))}\n\n"
        if done:
            return
        if not rows:
            await asyncio.sleep(0.1)
            if time.monotonic() - heartbeat > 15:
                yield ": keepalive\n\n"
                heartbeat = time.monotonic()
        try:
            rows, done = await run_in_threadpool(batch, db, owner, job_id, cursor)
        except (SQLAlchemyError, Problem, InvalidOutput):
            # HTTP headers are committed. Close and let the client replay from its cursor.
            return


def create_app(
    database_url: str | None = None,
    *,
    sessions: dict[str, tuple[str, str]] | None = None,
    active_limit: int | None = None,
    google: GoogleReader | None = None,
    voice_factory=None,
    uia_snapshot: Snapshot | None = None,
    approval_keys: ApprovalKeys | None = None,
):
    @asynccontextmanager
    async def lifespan(app):
        try:
            yield
        finally:
            voice = app.state.voice
            if voice.owner:
                await run_in_threadpool(voice.stop, voice.owner, "off")
                await run_in_threadpool(voice.join, 2)

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    validate_limits()
    active_limit = active_limit if active_limit is not None else bound("PEBBLE_UNFINISHED_LIMIT")
    logging.getLogger("uvicorn.access").disabled = True
    db = Database(database_url)
    app.state.db = db
    accounts = {
        token: Owner(*pair)
        for token, pair in (load_sessions() if sessions is None else sessions).items()
    }

    config = GoogleConfig.from_env() if google is None else None
    google = google or (GoogleReader(config) if config else None)
    session_owners = {digest(token): owner for token, owner in accounts.items()}

    def error(request: Request, problem: Problem):
        if problem.reason == "kill_switch":
            name = "kill_switch.block"
        elif problem.status == 429:
            name = "capacity.reject"
        elif problem.status in (401, 403):
            name = "auth.reject"
        else:
            name = "request.reject"
        audit(
            name,
            owner=getattr(request.state, "owner", None),
            outcome="rejected",
            reason=problem.reason or f"http_{problem.status}",
        )
        headers = {"WWW-Authenticate": "Bearer"} if problem.status == 401 else {}
        if problem.status in (429, 503):
            headers["Retry-After"] = "2"
        return JSONResponse(
            {
                "message": problem.message,
                "recovery": problem.recovery,
                "request_id": request.state.request_id,
            },
            status_code=problem.status,
            headers=headers,
        )

    @app.middleware("http")
    async def authenticate(request: Request, call_next):
        request.state.request_id = uid()
        marker = request_id.set(request.state.request_id)
        timeout = bound("PEBBLE_API_TIMEOUT_SECONDS")
        deadline_marker = request_deadline.set(time.monotonic() + timeout)
        try:
            scheme, _, token = request.headers.get("authorization", "").partition(" ")
            owner = accounts.get(token) if scheme.lower() == "bearer" and token else None
            is_callback = (
                request.method == "GET"
                and request.url.path == "/v1/connections/callback"
                and not request.headers.get("authorization")
            )
            if not owner and not is_callback:
                response = error(
                    request, Problem(401, "Session required.", "Provide a valid bearer token.")
                )
            else:
                request.state.owner = owner
                request.state.session_digest = digest(token) if owner else None
                try:
                    async with asyncio.timeout(timeout):
                        response = await call_next(request)
                except TimeoutError:
                    response = error(
                        request,
                        Problem(
                            503,
                            "API request timed out.",
                            "Retry using the same request or command key.",
                            reason="api_timeout",
                        ),
                    )
            event_name = {
                "create": "job.submit",
                "preview": "agent.preview",
                "approval_decision": "agent.decision",
                "command": "job.command",
                "delete_job": "job.delete",
                "begin": "consent.start",
                "callback": "consent.callback",
                "disconnect": "grant.disconnect",
                "memories": "memory.read",
                "add_memory": "memory.create",
                "patch_memory": "memory.update",
                "forget": "memory.delete",
                "edit_draft": "draft.patch",
                "configure_tracking": "activity.settings",
                "clear_activity": "activity.delete",
                "teach": "playbook.start",
                "record_step": "playbook.record",
                "cancel_teaching": "playbook.cancel",
                "finish_teaching": "playbook.compile",
                "edit_book": "playbook.edit",
                "delete_book": "playbook.delete",
                "dry_run": "playbook.preview",
            }.get(getattr(request.scope.get("route"), "name", None))
            if event_name and response.status_code < 400:
                audit(event_name, owner=getattr(request.state, "owner", None))
                if event_name == "activity.settings":
                    await run_in_threadpool(app.state.voice.privacy_changed, owner)
                if event_name in ("activity.settings", "activity.delete"):
                    await run_in_threadpool(app.state.invalidate_recordings, owner)
        finally:
            request_deadline.reset(deadline_marker)
            request_id.reset(marker)
        response.headers["X-Request-ID"] = request.state.request_id
        response.headers["Cache-Control"] = "no-store"
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=LOCAL_ORIGINS,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Last-Event-ID"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )
    app.add_exception_handler(Problem, error)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, _exc):
        return error(request, Problem(422, "Invalid request.", "Check fields and retry."))

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error(
            request, Problem(exc.status_code, "Request unavailable.", "Check the route and method.")
        )

    @app.exception_handler(SQLAlchemyError)
    @app.exception_handler(InvalidOutput)
    async def outage(request, _exc):
        return error(request, OUTAGE)

    @app.post("/v1/jobs", status_code=202)
    def create(request: Request, body: Submit):
        require_enabled(body.connection == "google")
        if body.connection == "google" and google is None:
            raise unconfigured()
        with db.write() as session:
            require_enabled(body.connection == "google")
            return submit(session, request.state.owner, body, active_limit)

    @app.get("/v1/jobs")
    def history(
        request: Request,
        limit: Annotated[int, Query(ge=1, le=100)] = 25,
        offset: Annotated[int, Query(ge=0, le=2**31 - 1)] = 0,
    ):
        owner = request.state.owner
        with db.read() as session:
            query = (
                select(Job)
                .filter_by(user_id=owner.user_id, workspace_id=owner.workspace_id)
                # The meeting client expects a brief for every completed job.
                .where(~Job.fingerprint.startswith("agent-preview:"))
                .order_by(Job.created.desc(), Job.id.desc())
                .offset(offset)
                .limit(limit + 1)
            )
            page = session.scalars(query).all()
            return {
                "items": [snapshot(session, j) for j in page[:limit]],
                "next_offset": offset + limit if len(page) > limit else None,
            }

    @app.get("/v1/jobs/{job_id}")
    def detail(request: Request, job_id: str):
        with db.read() as session:
            return snapshot(session, owned(session, request.state.owner, job_id))

    @app.post("/v1/jobs/{job_id}/commands")
    def command(request: Request, job_id: str, body: Command):
        with db.write() as session:
            return apply(session, owned(session, request.state.owner, job_id), body, active_limit)

    def event_response(request: Request, job_id: str, last_event_id: str, *, steps=False):
        if not re.fullmatch(r"[0-9]{1,16}", last_event_id):
            raise Problem(422, "Invalid event cursor.", "Use a non-negative sequence number.")
        cursor = int(last_event_id)
        owner = request.state.owner
        if steps:
            require_loopback(request)
            # The simulation always ends at input or a terminal state. Reconnect
            # after a command, just like the legacy job feed.
            with db.read() as session:
                initial = replay_steps(session, owned(session, owner, job_id), cursor), True
        else:
            initial = batch(db, owner, job_id, cursor)
        return StreamingResponse(
            stream(db, owner, job_id, cursor, initial),
            media_type="text/event-stream",
            headers={"X-Accel-Buffering": "no"},
        )

    @app.get("/v1/jobs/{job_id}/events")
    def events(request: Request, job_id: str, last_event_id: Annotated[str, Header()] = "0"):
        return event_response(request, job_id, last_event_id)

    @app.get("/v1/jobs/{job_id}/steps")
    def steps(request: Request, job_id: str, last_event_id: Annotated[str, Header()] = "0"):
        return event_response(request, job_id, last_event_id, steps=True)

    @app.get("/v1/artifacts/{artifact_id}")
    def artifact(request: Request, artifact_id: str):
        with db.read() as session:
            return get_artifact(session, request.state.owner, artifact_id)

    agent_routes(app, db, active_limit, approval_keys or ApprovalKeys.from_env())
    activity_routes(app, db)
    playbook_routes(app, db, uia_snapshot)
    voice_routes(app, db, active_limit, voice_factory)
    workspace_routes(app, db, google, session_owners)
    return app
