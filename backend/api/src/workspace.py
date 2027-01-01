"""Workspace persistence and the browser callback for an authenticated consent."""

import base64
import hashlib
import secrets
import time
from contextlib import nullcontext
from typing import Literal
from urllib.parse import urlencode

from fastapi import FastAPI, Request, Response
from fastapi.responses import PlainTextResponse
from pydantic import Field
from sqlalchemy import delete, select

from .audit import audit
from .db import (
    Applied,
    Artifact,
    ArtifactReceipt,
    Consent,
    Dispatch,
    DraftEdit,
    Event,
    Grant,
    LiveJob,
    Memory,
    uid,
)
from .google import AUTH, CALLBACK, EMAIL, SCOPES, GoogleUnavailable
from .ledger import ACTIVE, owned
from .limits import bound, job_deadline, provider_budget, require_enabled
from .protocol import Input, Key, Problem, conflict, unavailable
from .verification import verified_rows


def unconfigured():
    return Problem(503, "Google Workspace is unavailable.", "Configure Google on the API.")


def denied():
    return Problem(403, "Access denied.", "Use the owning session.")


def bad_consent():
    return Problem(400, "Consent unavailable.", "Start a new Google consent request.")


def consent_timeout():
    return Problem(
        503, "Google consent timed out.", "Start a new consent request.", reason="provider_timeout"
    )


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class Begin(Input):
    service: Literal["calendar", "gmail"]
    account: str = Field(min_length=3, max_length=254)
    scope: str
    job_id: Key | None = None


class MemoryInput(Input):
    kind: Literal["preference", "fact"]
    value: str = Field(min_length=1, max_length=500)


class Edit(Input):
    subject: str = Field(min_length=1, max_length=500)
    body: str = Field(min_length=1, max_length=12000)


def scoped(model, owner):
    return select(model).filter_by(user_id=owner.user_id, workspace_id=owner.workspace_id)


def check_owner(row, owner):
    if row is None:
        raise unavailable()
    if (row.user_id, row.workspace_id) != (owner.user_id, owner.workspace_id):
        raise denied()
    return row


def consent_deadline(session, owner, job_id):
    job = owned(session, owner, job_id)
    deadline = job_deadline(job)
    if job.state in ("paused", "pausing", "stopping", "stopped") or deadline <= time.time():
        raise bad_consent()
    return deadline


def grant_wire(row):
    return {
        "id": row.id,
        "service": row.service,
        "account": row.account,
        "authorization_id": row.authorization_id,
        "status": "connected" if row.encrypted_refresh else "revoked",
    }


def memory_wire(row):
    return {"id": row.id, "kind": row.kind, "value": row.value}


def workspace_routes(app: FastAPI, db, provider, session_owners):
    @app.get("/v1/connections")
    def connections(request: Request):
        with db.read() as session:
            rows = session.scalars(scoped(Grant, request.state.owner).order_by(Grant.service))
            return {"items": [grant_wire(row) for row in rows]}

    @app.post("/v1/connections", status_code=201)
    def begin(request: Request, body: Begin):
        require_enabled(live=True)
        if not provider:
            raise unconfigured()
        if body.scope != SCOPES[body.service] or not EMAIL.fullmatch(body.account):
            raise Problem(422, "Invalid account or scope.", "Request one approved read-only scope.")
        owner = request.state.owner
        account = body.account.casefold()
        verifier = secrets.token_urlsafe(48)
        state = secrets.token_urlsafe(32)
        key = uid()
        with db.write() as session:
            require_enabled(live=True)
            if body.job_id:
                consent_deadline(session, owner, body.job_id)
                live = session.get(LiveJob, body.job_id)
                if not live or body.service != "gmail" or live.account != account:
                    raise denied()
            for row in session.scalars(scoped(Grant, owner)):
                if row.account != account:
                    raise Problem(
                        409, "Google account differs.", "Disconnect the other account first."
                    )
            session.execute(delete(Consent).where(Consent.expires <= time.time()))
            # A new request supersedes older pending requests for this service.
            for row in session.scalars(scoped(Consent, owner).filter_by(service=body.service)):
                if row.status in ("pending", "exchanging"):
                    row.status, row.verifier = "superseded", None
            session.add(
                Consent(
                    id=key,
                    state_digest=digest(state),
                    session_digest=request.state.session_digest,
                    user_id=owner.user_id,
                    workspace_id=owner.workspace_id,
                    service=body.service,
                    account=account,
                    verifier=provider.config.seal(verifier),
                    expires=time.time() + 600,
                    status="pending",
                    job_id=body.job_id,
                )
            )
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
        query = urlencode(
            {
                "client_id": provider.config.client_id,
                "redirect_uri": CALLBACK,
                "response_type": "code",
                "scope": body.scope,
                "state": state,
                "code_challenge": challenge.rstrip(b"=").decode(),
                "code_challenge_method": "S256",
                "access_type": "offline",
                "prompt": "consent",
                "login_hint": account,
                "include_granted_scopes": "false",
            }
        )
        return {"authorization_id": key, "authorization_url": AUTH + "?" + query}

    @app.get("/v1/connections/authorizations/{authorization_id}")
    def consent_status(request: Request, authorization_id: str):
        with db.read() as session:
            row = check_owner(session.get(Consent, authorization_id), request.state.owner)
            if row.session_digest != request.state.session_digest:
                raise denied()
            status = row.status
            if row.expires <= time.time() and status in ("pending", "exchanging"):
                status = "expired"
                audit("consent.expired", owner=request.state.owner, outcome="expired")
            return {"status": status}

    @app.get("/v1/connections/callback")
    def callback(request: Request):
        require_enabled(live=True)
        if not provider:
            raise unconfigured()
        query = request.query_params
        state, code, error = query.get("state"), query.get("code"), query.get("error")
        if (
            not state
            or len(state) > 128
            or len(query.getlist("state")) != 1
            or len(query.getlist("code")) > 1
            or len(query.getlist("error")) > 1
            or bool(code) == bool(error)
            or (code and len(code) > 2048)
        ):
            raise bad_consent()
        with db.write() as session:
            require_enabled(live=True)
            row = session.scalar(select(Consent).filter_by(state_digest=digest(state)))
            if (
                row is None
                or row.status != "pending"
                or not row.verifier
                or row.expires <= time.time()
            ):
                if row and row.expires <= time.time():
                    audit("consent.expired", outcome="expired")
                raise bad_consent()
            owner = session_owners.get(row.session_digest)
            if (
                not owner
                or (owner.user_id, owner.workspace_id) != (row.user_id, row.workspace_id)
                or request.headers.get("Authorization")
                and getattr(request.state, "session_digest", None) != row.session_digest
            ):
                raise bad_consent()
            encrypted = row.verifier
            row.verifier, row.status = None, "declined" if error else "exchanging"
            deadline = min(row.expires, time.time() + bound("PEBBLE_STEP_TIMEOUT_SECONDS"))
            if row.job_id and not error:
                deadline = min(deadline, consent_deadline(session, owner, row.job_id))
        if error:
            audit("consent.declined", owner=owner, outcome="declined")
            return PlainTextResponse("Google consent was declined. Return to Pebble.")

        def authorize(locked_session=None):
            with db.read() if locked_session is None else nullcontext(locked_session) as session:
                current = session.get(Consent, row.id)
                if not current or current.status != "exchanging":
                    raise bad_consent()

        failure = None
        try:
            with provider_budget(db, owner, deadline, job_id=row.job_id, authorize=authorize):
                refresh = provider.exchange(
                    row.service, code, provider.config.open(encrypted), row.account
                )
            require_enabled(live=True)
        except Problem as exc:
            refresh = None
            failure = exc
        except TimeoutError:
            refresh = None
            failure = consent_timeout()
        except GoogleUnavailable:
            refresh = None
        with db.write() as session:
            try:
                require_enabled(live=True)
            except Problem as exc:
                refresh = None
                failure = exc
            attempt = session.get(Consent, row.id)
            if not attempt or attempt.status != "exchanging" or attempt.expires <= time.time():
                raise bad_consent()
            if deadline <= time.time():
                refresh = None
                failure = failure or consent_timeout()
            grants = session.scalars(scoped(Grant, owner)).all()
            live = session.get(LiveJob, attempt.job_id) if attempt.job_id else None
            if (
                refresh is None
                or any(g.account != row.account for g in grants)
                or (attempt.job_id and (not live or live.account != attempt.account))
            ):
                attempt.status = "failed"
            else:
                old = next((g for g in grants if g.service == row.service), None)
                if old:
                    old.encrypted_refresh, old.authorization_id = refresh, attempt.id
                else:
                    session.add(
                        Grant(
                            id=uid(),
                            user_id=row.user_id,
                            workspace_id=row.workspace_id,
                            service=row.service,
                            account=row.account,
                            authorization_id=attempt.id,
                            encrypted_refresh=refresh,
                        )
                    )
                attempt.status = "connected"
            success = attempt.status == "connected"
        if not success:
            raise failure or bad_consent()
        return PlainTextResponse(
            "Google consent complete. Return to Pebble to check the connection."
        )

    @app.delete("/v1/connections/{grant_id}", status_code=204)
    def disconnect(request: Request, grant_id: str):
        with db.write() as session:
            row = check_owner(session.get(Grant, grant_id), request.state.owner)
            for attempt in session.scalars(
                scoped(Consent, request.state.owner).filter_by(service=row.service)
            ):
                if attempt.status in ("pending", "exchanging"):
                    attempt.status, attempt.verifier = "superseded", None
            session.delete(row)
        return Response(status_code=204)

    @app.get("/v1/memory")
    def memories(request: Request):
        with db.read() as session:
            rows = session.scalars(scoped(Memory, request.state.owner).order_by(Memory.id))
            return {"items": [memory_wire(row) for row in rows]}

    @app.post("/v1/memory", status_code=201)
    def add_memory(request: Request, body: MemoryInput):
        value = body.value.strip()
        if not value:
            raise Problem(422, "Memory is blank.", "Enter a preference or fact.")
        owner = request.state.owner
        with db.write() as session:
            row = Memory(
                id=uid(),
                user_id=owner.user_id,
                workspace_id=owner.workspace_id,
                kind=body.kind,
                value=value,
            )
            session.add(row)
            return memory_wire(row)

    @app.patch("/v1/memory/{memory_id}")
    def patch_memory(request: Request, memory_id: str, body: MemoryInput):
        with db.write() as session:
            row = check_owner(session.get(Memory, memory_id), request.state.owner)
            if not body.value.strip():
                raise Problem(422, "Memory is blank.", "Enter a preference or fact.")
            row.kind, row.value = body.kind, body.value.strip()
            return memory_wire(row)

    @app.delete("/v1/memory/{memory_id}", status_code=204)
    def forget(request: Request, memory_id: str):
        with db.write() as session:
            session.delete(check_owner(session.get(Memory, memory_id), request.state.owner))
        return Response(status_code=204)

    @app.patch("/v1/artifacts/{artifact_id}")
    def edit_draft(request: Request, artifact_id: str, body: Edit):
        with db.write() as session:
            row = session.get(Artifact, artifact_id)
            if not row:
                raise unavailable()
            job = owned(session, request.state.owner, row.job_id)
            if row.kind != "draft" or row.revision != job.version or job.state != "completed":
                raise unavailable()
            verified_rows(session, job)
            if not body.subject.strip() or not body.body.strip():
                raise Problem(422, "Draft is blank.", "Enter a subject and body.")
            session.merge(DraftEdit(artifact_id=row.id, subject=body.subject, body=body.body))
            return {**row.payload, **body.model_dump()}

    @app.delete("/v1/jobs/{job_id}", status_code=204)
    def delete_job(request: Request, job_id: str):
        with db.write() as session:
            job = owned(session, request.state.owner, job_id)
            if job.state in ACTIVE:
                raise conflict()
            artifact_ids = select(Artifact.id).filter_by(job_id=job.id)
            for model in (DraftEdit, ArtifactReceipt):
                session.execute(delete(model).where(model.artifact_id.in_(artifact_ids)))
            for model in (Consent, LiveJob, Event, Applied, Dispatch, Artifact):
                session.execute(delete(model).where(model.job_id == job.id))
            session.delete(job)
        return Response(status_code=204)
