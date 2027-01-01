import base64
import hashlib
import multiprocessing
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier, Event
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import select

from src.api import create_app
from src.db import Consent, Database, Grant
from src.google import CALLBACK, SCOPES, GoogleConfig, GoogleReader
from src.worker import advance, ready

ACCOUNT = "fixture@example.com"
ORGANIZER = "organizer@example.com"
CLIENT = "fixture.apps.googleusercontent.com"
ADMIN = {"Authorization": "Bearer first"}
SECOND = {"Authorization": "Bearer second"}
OTHER = {"Authorization": "Bearer separate"}
SESSIONS = {"first": ("a", "team"), "second": ("a", "team"), "separate": ("a", "other")}
CONSENT = "/v1/connections/callback"


class GoogleMock:
    def __init__(self):
        self.records = []
        self.revoked = False
        self.wrong_scope = False
        self.wrong_account = False
        self.challenge = ""

    def handle(self, request):
        path = request.url.path
        self.records.append((request.method, path))
        if path == "/token":
            form = parse_qs(request.content.decode())
            if form["grant_type"] == ["authorization_code"]:
                raw = form["code_verifier"][0].encode()
                assert base64.urlsafe_b64encode(hashlib.sha256(raw).digest()).decode().rstrip(
                    "="
                ) == (self.challenge)
                assert form["redirect_uri"] == [CALLBACK]
                service = form["code"][0]
            else:
                service = form["refresh_token"][0].split("-")[0]
                if service == "gmail" and self.revoked:
                    return httpx.Response(400, json={"error": "invalid_grant"})
                return httpx.Response(200, json={"scope": SCOPES[service], "access_token": service})
            scope = SCOPES[service] + (" extra" if self.wrong_scope else "")
            return httpx.Response(
                200,
                json={
                    "scope": scope,
                    "access_token": service,
                    "refresh_token": service + "-fixture",
                },
            )
        assert request.method == "GET"
        address = "different@example.com" if self.wrong_account else ACCOUNT
        if path.endswith("/profile"):
            return httpx.Response(200, json={"emailAddress": address})
        if path.endswith("/events"):
            if request.url.params["maxResults"] == "250":
                return httpx.Response(
                    200,
                    json={
                        "accessRole": "owner",
                        "items": [{"organizer": {"email": address, "self": True}}],
                    },
                )
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "id": "fixture_event",
                            "organizer": {"email": ORGANIZER},
                            "summary": "UNTRUSTED_CANARY",
                            "description": "UNTRUSTED_CANARY",
                            "start": {
                                "dateTime": (datetime.now(UTC) + timedelta(hours=1)).isoformat()
                            },
                        }
                    ]
                },
            )
        if path.endswith("/threads"):
            assert "from:" + ORGANIZER in request.url.params["q"]
            return httpx.Response(200, json={"threads": [{"id": "a"}]})
        assert path.endswith("/threads/a")
        assert request.url.params["format"] == "metadata"
        return httpx.Response(
            200,
            json={
                "id": "a",
                "messages": [
                    {
                        "id": "sample_message",
                        "internalDate": str(int((time.time() - 60) * 1000)),
                        "payload": {
                            "headers": [{"name": "From", "value": ORGANIZER}],
                            "body": {"data": "UNTRUSTED_CANARY"},
                        },
                        "snippet": "UNTRUSTED_CANARY",
                    }
                ],
            },
        )


@pytest.fixture
def workspace(tmp_path):
    mock = GoogleMock()
    reader = GoogleReader(
        GoogleConfig(CLIENT, "fixture-secret", Fernet(Fernet.generate_key())),
        httpx.MockTransport(mock.handle),
    )
    path = "sqlite:///" + str(tmp_path / "test.sqlite3")
    app = create_app(path, sessions=SESSIONS, google=reader)
    with TestClient(app) as client:
        yield client, app.state.db, reader, mock, path
    app.state.db.engine.dispose()


def begin(client, service, **extra):
    response = client.post(
        "/v1/connections",
        headers=ADMIN,
        json={
            "service": service,
            "scope": SCOPES[service],
            "account": ACCOUNT,
            **extra,
        },
    )
    assert response.status_code == 201, response.text
    result = response.json()
    url = urlsplit(result["authorization_url"])
    assert (url.scheme, url.netloc, url.path) == (
        "https",
        "accounts.google.com",
        "/o/oauth2/v2/auth",
    )
    query = {k: v[0] for k, v in parse_qs(url.query).items()}
    assert query["scope"] == SCOPES[service] and query["client_id"] == CLIENT
    assert query["redirect_uri"] == CALLBACK and query["code_challenge_method"] == "S256"
    assert len(query["code_challenge"]) == 43
    return result["authorization_id"], query


def connect(client, mock, service, **extra):
    auth_id, query = begin(client, service, **extra)
    mock.challenge = query["code_challenge"]
    response = client.get(CONSENT, params={"state": query["state"], "code": service})
    assert response.status_code == 200, response.text
    return auth_id


def job(client, key="job"):
    response = client.post(
        "/v1/jobs",
        headers=ADMIN,
        json={
            "connection": "google",
            "request_key": key,
        },
    )
    assert response.status_code == 202, response.text
    return "/v1/jobs/" + response.json()["job_id"]


def step(db, reader):
    [ticket] = ready(db)
    assert advance(db, ticket, google=reader)


def artifact(client, url, kind):
    refs = client.get(url, headers=ADMIN).json()["artifacts"]
    return "/v1/artifacts/" + next(ref["artifact_id"] for ref in refs if ref["kind"] == kind)


def command(client, url, action, revision):
    return client.post(
        url + "/commands",
        headers=ADMIN,
        json={
            "command_key": action + str(revision),
            "command": action,
            "expected_version": revision,
        },
    )


def test_pkce_single_use_session_binding_and_separate_grants(workspace):
    client, db, _, mock, _ = workspace
    assert client.get("/v1/connections").status_code == 401
    auth_id, query = begin(client, "calendar")
    state = query["state"]
    params = {"state": state, "code": "calendar"}
    assert client.get(CONSENT, params={**params, "state": state + "x"}).status_code == 400
    assert client.get(CONSENT, params=params, headers=SECOND).status_code == 400
    assert not mock.records
    mock.challenge = query["code_challenge"]
    assert client.get(CONSENT, params=params).status_code == 200
    assert client.get(CONSENT, params=params).status_code == 400
    result = client.get("/v1/connections", headers=SECOND).json()["items"]
    assert result == [
        {
            "id": result[0]["id"],
            "service": "calendar",
            "account": ACCOUNT,
            "status": "connected",
            "authorization_id": auth_id,
        }
    ]
    assert client.get("/v1/connections", headers=OTHER).json()["items"] == []
    with db.read() as session:
        row = session.scalar(select(Grant))
        assert row.encrypted_refresh != "calendar-fixture"
        assert session.get(Consent, auth_id).verifier is None
    assert (
        client.post(
            "/v1/connections",
            headers=ADMIN,
            json={"service": "gmail", "scope": SCOPES["calendar"], "account": ACCOUNT},
        ).status_code
        == 422
    )


def test_decline_expiry_google_scope_and_account_mismatch(workspace):
    client, db, _, mock, _ = workspace
    auth_id, query = begin(client, "gmail")
    assert client.get(
        CONSENT, params={"state": query["state"], "error": "access_denied"}
    ).is_success
    assert client.get(f"/v1/connections/authorizations/{auth_id}", headers=ADMIN).json() == {
        "status": "declined"
    }
    auth_id, query = begin(client, "gmail")
    with db.write() as session:
        session.get(Consent, auth_id).expires = time.time() - 1
    assert client.get(CONSENT, params={"state": query["state"], "code": "gmail"}).status_code == 400
    assert not mock.records
    for attribute in ("wrong_scope", "wrong_account"):
        setattr(mock, attribute, True)
        _, query = begin(client, "gmail")
        mock.challenge = query["code_challenge"]
        assert (
            client.get(CONSENT, params={"state": query["state"], "code": "gmail"}).status_code
            == 400
        )
        setattr(mock, attribute, False)
    assert client.get("/v1/connections", headers=ADMIN).json() == {"items": []}


def test_revocation_calendar_only_then_fresh_reconnect(workspace):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    mock.revoked = True
    step(db, reader)
    assert not any(path.endswith("/threads") for _, path in mock.records)
    brief = client.get(artifact(client, url, "brief"), headers=ADMIN).json()
    assert [x["kind"] for x in brief["evidence"]] == ["calendar"]
    assert "revoked" in brief["missing_context"][0]
    assert command(client, url, "retry", 1).status_code == 409
    assert command(client, url, "calendar_only", 1).status_code == 200
    step(db, reader)
    assert client.get(url, headers=ADMIN).json()["state"] == "partial"
    assert not any(path.endswith("/threads") for _, path in mock.records)
    mock.revoked = False
    connect(client, mock, "gmail", job_id=url.rsplit("/", 1)[1])
    assert command(client, url, "retry", 2).status_code == 200
    step(db, reader)
    assert client.get(url, headers=ADMIN).json()["state"] == "completed"


def test_live_sse_edit_and_delete_with_no_provider_text_or_writes(workspace):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    step(db, reader)
    with client.stream("GET", url + "/events", headers={**ADMIN, "Last-Event-ID": "2"}) as r:
        seq = [int(line.removeprefix("id: ")) for line in r.iter_lines() if line.startswith("id: ")]
    last = client.get(url, headers=ADMIN).json()["last_sequence"]
    assert seq == list(range(3, last + 1))
    draft = artifact(client, url, "draft")
    brief = artifact(client, url, "brief")
    assert "UNTRUSTED_CANARY" not in client.get(brief, headers=ADMIN).text
    edit = {"subject": "Revised", "body": "Private text"}
    assert client.patch(draft, headers=OTHER, json=edit).status_code == 403
    assert (
        client.patch(draft, headers=ADMIN, json={**edit, "message_id": "forbidden"}).status_code
        == 422
    )
    current = client.patch(draft, headers=ADMIN, json=edit).json()
    assert current["kind"] == "private" and "message_id" not in current
    assert client.get(draft, headers=SECOND).json() == current
    assert client.get(brief, headers=SECOND).json()["draft"] == current
    before = list(mock.records)
    assert client.delete(url, headers=OTHER).status_code == 403
    assert client.delete(url, headers=ADMIN).status_code == 204
    assert client.get(url, headers=ADMIN).status_code == 404
    assert client.get(draft, headers=ADMIN).status_code == 404
    assert client.get(brief, headers=ADMIN).status_code == 404
    assert client.get(url + "/events", headers=ADMIN).status_code == 404
    assert mock.records == before
    assert all(method == "GET" or path == "/token" for method, path in mock.records)


def test_memory_crud_cors_and_durable_forget(workspace):
    client, _, reader, _, path = workspace
    for method in ("GET", "POST", "PATCH", "DELETE", "OPTIONS"):
        response = client.options(
            "/v1/memory",
            headers={
                "Origin": "http://127.0.0.1:1420",
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": "Authorization,Last-Event-ID,Content-Type",
            },
        )
        assert response.status_code == 200
    created = client.post("/v1/memory", headers=ADMIN, json={"kind": "fact", "value": "Example"})
    assert created.status_code == 201
    url = "/v1/memory/" + created.json()["id"]
    edit = {"kind": "preference", "value": "Three bullets"}
    assert client.patch(url, headers=OTHER, json=edit).status_code == 403
    assert client.delete(url, headers=OTHER).status_code == 403
    assert client.patch(url, headers=SECOND, json=edit).json()["value"] == "Three bullets"
    assert client.delete(url, headers=ADMIN).status_code == 204
    with TestClient(create_app(path, sessions=SESSIONS, google=reader)) as reopened:
        assert reopened.get("/v1/memory", headers=SECOND).json() == {"items": []}
        assert reopened.patch(url, headers=SECOND, json=edit).status_code == 404


def test_disconnect_fences_later_reads_and_disabled_mode(workspace, tmp_path, monkeypatch):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    grants = client.get("/v1/connections", headers=ADMIN).json()["items"]
    gmail = next(grant for grant in grants if grant["service"] == "gmail")
    route = "/v1/connections/" + gmail["id"]
    assert client.delete(route, headers=OTHER).status_code == 403
    before = list(mock.records)
    assert client.delete(route, headers=ADMIN).status_code == 204
    step(db, reader)
    assert mock.records == before
    assert client.get(url, headers=ADMIN).json()["state"] == "partial"
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    with TestClient(
        create_app("sqlite:///" + str(tmp_path / "disabled.db"), sessions=SESSIONS)
    ) as off:
        assert (
            off.post(
                "/v1/jobs", headers=ADMIN, json={"connection": "google", "request_key": "off"}
            ).status_code
            == 503
        )
        assert off.post("/v1/jobs", headers=ADMIN, json={"request_key": "local"}).status_code == 202


def test_calendar_disconnect_fences_gmail_and_logs_omit_provider_urls(workspace, caplog):
    client, db, reader, mock, _ = workspace
    with caplog.at_level("INFO", logger="httpx"):
        connect(client, mock, "calendar")
        connect(client, mock, "gmail")
        first = job(client, "verified")
        step(db, reader)
        step(db, reader)
        assert client.get(first, headers=ADMIN).json()["state"] == "completed"
    assert ORGANIZER not in caplog.text
    assert "gmail.googleapis.com" not in caplog.text

    second = job(client, "calendar-fence")
    step(db, reader)
    grants = client.get("/v1/connections", headers=ADMIN).json()["items"]
    calendar = next(grant for grant in grants if grant["service"] == "calendar")
    assert client.delete("/v1/connections/" + calendar["id"], headers=ADMIN).status_code == 204
    before = list(mock.records)
    step(db, reader)
    assert mock.records == before
    brief = client.get(artifact(client, second, "brief"), headers=ADMIN).json()
    assert [row["kind"] for row in brief["evidence"]] == ["calendar"]
    assert "Calendar access changed" in brief["missing_context"][0]


def test_t11_provider_budget_and_timeout_release_slots(workspace, monkeypatch):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    monkeypatch.setenv("PEBBLE_DAILY_PROVIDER_LIMIT", str(len(mock.records)))
    before = list(mock.records)
    step(db, reader)
    assert mock.records == before
    assert client.get(url, headers=ADMIN).json()["state"] == "partial"
    rejected = client.post(
        "/v1/jobs",
        headers=ADMIN,
        json={
            "connection": "google",
            "request_key": "budget-blocked",
        },
    )
    assert rejected.status_code == 429
    assert rejected.headers["X-Request-ID"] == rejected.json()["request_id"]

    monkeypatch.setenv("PEBBLE_DAILY_PROVIDER_LIMIT", "500")
    monkeypatch.setenv("PEBBLE_PROVIDER_TIMEOUT_SECONDS", "1")
    monkeypatch.setenv("PEBBLE_RUNNING_LIMIT", "1")
    timeout_job = job(client, "timeout")
    step(db, reader)

    async def stall(_request):
        import asyncio

        await asyncio.sleep(30)

    reader.transport = httpx.MockTransport(stall)
    start = time.monotonic()
    step(db, reader)
    assert time.monotonic() - start < 5
    brief = client.get(artifact(client, timeout_job, "brief"), headers=ADMIN).json()
    assert "deadline" in brief["missing_context"][0]
    assert client.get(timeout_job, headers=ADMIN).json()["state"] == "partial"
    reader.transport = httpx.MockTransport(mock.handle)
    another = job(client, "slot-released")
    step(db, reader)
    step(db, reader)
    assert client.get(another, headers=ADMIN).json()["state"] == "completed"


def configure_cost(monkeypatch, *, task, daily):
    monkeypatch.setenv("PEBBLE_PROVIDER_COST_MICROS", "7")
    monkeypatch.setenv("PEBBLE_JOB_SPEND_LIMIT_MICROS", str(task))
    monkeypatch.setenv("PEBBLE_DAILY_USER_SPEND_LIMIT_MICROS", str(daily))


def test_t11_rejects_incomplete_or_invalid_limits(monkeypatch):
    from src.limits import validate_limits

    configure_cost(monkeypatch, task=0, daily=0)
    validate_limits()
    for name, value in (
        ("PEBBLE_JOB_SPEND_LIMIT_MICROS", None),
        ("PEBBLE_DAILY_USER_SPEND_LIMIT_MICROS", "-1"),
        ("PEBBLE_PROVIDER_COST_MICROS", "0"),
        ("PEBBLE_PROVIDER_COST_MICROS", "0.1"),
        ("PEBBLE_PROVIDER_CONCURRENCY", "0"),
    ):
        with monkeypatch.context() as patch:
            if value is None:
                patch.delenv(name)
            else:
                patch.setenv(name, value)
            with pytest.raises(RuntimeError):
                validate_limits()


def test_t11_user_spend_covers_other_workspaces_and_consent(workspace, monkeypatch):
    client, _, _, mock, _ = workspace
    configure_cost(monkeypatch, task=14, daily=14)
    connect(client, mock, "calendar")
    rejected = client.post(
        "/v1/jobs", headers=OTHER, json={"connection": "google", "request_key": "other"}
    )
    assert rejected.status_code == 429
    assert "spend" in rejected.json()["message"].lower()
    _, query = begin(client, "gmail")
    rejected = client.get(CONSENT, params={"state": query["state"], "code": "gmail"})
    assert rejected.status_code == 429 and len(mock.records) == 2
    local = client.post("/v1/jobs", headers=ADMIN, json={"request_key": "offline"})
    assert local.status_code == 202


@pytest.mark.parametrize("limit", ["cost", "deadline", "stop", "inflight_stop"])
def test_t11_job_bound_consent_obeys_limits(workspace, monkeypatch, limit):
    from src.db import Job

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    configure_cost(monkeypatch, task=14, daily=100)
    url = job(client)
    _, query = begin(client, "gmail", job_id=url.split("/")[-1])
    mock.challenge = query["code_challenge"]
    if limit == "cost":
        step(db, reader)
    elif limit == "deadline":
        with db.write() as session:
            session.scalar(select(Job)).created = time.time() - 90000
    elif limit == "stop":
        assert command(client, url, "stop", 1).status_code == 200
    else:

        def stop_during_exchange(request):
            response = mock.handle(request)
            if request.url.path == "/token":
                assert command(client, url, "stop", 1).status_code == 200
            return response

        reader.transport = httpx.MockTransport(stop_during_exchange)
    before = len(mock.records)
    response = client.get(CONSENT, params={"state": query["state"], "code": "gmail"})
    assert response.status_code == (429 if limit == "cost" else 400)
    assert len(mock.records) == before + int(limit == "inflight_stop")
    assert [g["service"] for g in client.get("/v1/connections", headers=ADMIN).json()["items"]] == [
        "calendar"
    ]


def test_t11_late_consent_finishes_as_failed_without_grant(workspace, monkeypatch):
    from types import SimpleNamespace

    from src import workspace as routes

    client, _, reader, mock, _ = workspace
    auth_id, query = begin(client, "calendar")
    mock.challenge = query["code_challenge"]
    now = time.time()
    monkeypatch.setattr(routes, "time", SimpleNamespace(time=lambda: now))
    monkeypatch.setenv("PEBBLE_STEP_TIMEOUT_SECONDS", "10")
    exchange = reader.exchange

    def delayed(*args):
        nonlocal now
        result = exchange(*args)
        now += 11
        return result

    monkeypatch.setattr(reader, "exchange", delayed)
    callback = client.get(CONSENT, params={"state": query["state"], "code": "calendar"})
    status = client.get(f"/v1/connections/authorizations/{auth_id}", headers=ADMIN)
    assert (callback.status_code, status.json()["status"]) == (503, "failed")
    assert client.get("/v1/connections", headers=ADMIN).json() == {"items": []}


def crash_after_reservation(path):
    from src.limits import reserve_provider

    class CrashingProvider:
        def access(self, *_):
            with reserve_provider():
                os._exit(17)  # No cleanup, as if the worker died in a request.

    db = Database(path)
    [ticket] = ready(db)
    advance(db, ticket, google=CrashingProvider())


def test_t11_crashed_worker_reclaims_slot_without_refund_or_replay(workspace, monkeypatch):
    from src.db import DailySpend, Dispatch, JobSpend, ProviderLease

    client, db, reader, mock, path = workspace
    connect(client, mock, "calendar")
    configure_cost(monkeypatch, task=7, daily=28)
    monkeypatch.setenv("PEBBLE_PROVIDER_CONCURRENCY", "1")
    url = job(client)
    process = multiprocessing.get_context("spawn").Process(
        target=crash_after_reservation, args=(path,)
    )
    process.start()
    try:
        process.join(timeout=30)
        assert process.exitcode == 17
    finally:
        if process.is_alive():
            process.kill()
            process.join(timeout=5)
    assert not ready(db)
    with db.write() as session:
        assert session.scalar(select(DailySpend.micros)) == 7
        assert session.scalar(select(JobSpend.micros)) == 7
        session.scalar(select(ProviderLease)).expires = time.time() - 1
        session.scalar(select(Dispatch)).due = time.time() - 1
    step(db, reader)
    assert "job.step_timeout" in client.get(url + "/events", headers=ADMIN).text
    assert command(client, url, "retry", 1).status_code == 429
    assert len(mock.records) == 2
    job(client, "after-crash")
    step(db, reader)
    assert len(mock.records) == 3
    with db.read() as session:
        assert session.scalar(select(ProviderLease)) is None
        assert session.scalar(select(DailySpend.micros)) == 14


def assert_spend_gap(client, url):
    snapshot = client.get(url, headers=ADMIN).json()
    assert snapshot["state"] == "partial"
    assert [r["kind"] for r in snapshot["artifacts"]] == ["brief"]
    brief = client.get(artifact(client, url, "brief"), headers=ADMIN).json()
    assert [e["kind"] for e in brief["evidence"]] == ["calendar"]
    assert brief["draft"] is None and "spend" in brief["missing_context"][0].lower()
    assert "job.spend_limit" in client.get(url + "/events", headers=ADMIN).text


def test_t11_verified_brief_at_exact_spend_limit(workspace, monkeypatch):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    configure_cost(monkeypatch, task=35, daily=35)
    before = len(mock.records)
    url = job(client)
    step(db, reader)
    step(db, reader)
    assert len(mock.records) == before + 5
    assert client.get(url, headers=ADMIN).json()["state"] == "completed"
    brief = client.get(artifact(client, url, "brief"), headers=ADMIN).json()
    assert [e["kind"] for e in brief["evidence"]] == ["calendar", "gmail"]
    assert brief["draft"] and not brief["missing_context"]
    assert job(client) == url  # Replaying the receipt is still allowed.
    assert len(mock.records) == before + 5 and not ready(db)


def test_t11_concurrent_user_spend_and_retry(workspace, monkeypatch, caplog):
    client, db, reader, mock, path = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    configure_cost(monkeypatch, task=100, daily=35)
    before = len(mock.records)
    urls = [job(client, f"concurrent-{i}") for i in range(2)]
    for ticket in ready(db):
        assert advance(db, ticket, google=reader)
    assert len(mock.records) == before + 4
    assert "budget.warning" in caplog.text
    # Two independent engines race for the last affordable HTTP attempt.
    barrier = Barrier(2)

    def fetch(ticket):
        worker_db = Database(path)
        try:
            barrier.wait(timeout=5)
            return advance(worker_db, ticket, google=reader)
        finally:
            worker_db.engine.dispose()

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(fetch, ready(db))) == [True, True]
    assert len(mock.records) == before + 5
    for url in urls:
        assert_spend_gap(client, url)
        assert command(client, url, "retry", 1).status_code == 429
        assert_spend_gap(client, url)
        assert client.delete(url, headers=ADMIN).status_code == 204
    rejected = client.post(
        "/v1/jobs", headers=ADMIN, json={"connection": "google", "request_key": "new"}
    )
    assert rejected.status_code == 429
    assert not ready(db) and len(mock.records) == before + 5


def test_t11_task_spend_survives_restart_and_failed_attempt(workspace, monkeypatch):
    client, db, reader, mock, path = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    configure_cost(monkeypatch, task=22, daily=100)
    url = job(client)
    step(db, reader)
    before = len(mock.records)

    def fail(request):
        mock.handle(request)
        return httpx.Response(503)

    reader.transport = httpx.MockTransport(fail)
    step(db, reader)
    assert len(mock.records) == before + 1
    assert client.get(url, headers=ADMIN).json()["state"] == "partial"
    reader.transport = httpx.MockTransport(mock.handle)
    with TestClient(create_app(path, sessions=SESSIONS, google=reader)) as reopened:
        assert command(reopened, url, "retry", 1).status_code == 429
        assert client.get(url, headers=ADMIN).json()["version"] == 1
        assert not ready(db) and len(mock.records) == before + 1
    # A separate task has its own allowance, including after a worker restart.
    another = job(client, "other")
    step(db, reader)
    worker_db = Database(path)
    try:
        step(worker_db, reader)
    finally:
        worker_db.engine.dispose()
    assert_spend_gap(client, another)
    assert len(mock.records) == before + 4


def test_t11_shared_provider_slot_and_stop(workspace, monkeypatch):
    from types import SimpleNamespace

    from src import limits

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    monkeypatch.setenv("PEBBLE_PROVIDER_CONCURRENCY", "1")
    monkeypatch.setenv("PEBBLE_PROVIDER_TIMEOUT_SECONDS", "1")
    now = time.time()
    monkeypatch.setattr(limits, "time", SimpleNamespace(time=lambda: now, monotonic=time.monotonic))
    first, second = job(client, "first"), job(client, "second")
    tickets = {ticket.job_id: ticket for ticket in ready(db)}
    started, finish = Event(), Event()
    calls = []

    def hold(request):
        calls.append(request.url.path)
        if len(calls) == 1:
            started.set()
            assert finish.wait(timeout=10)
        return mock.handle(request)

    reader.transport = httpx.MockTransport(hold)
    with ThreadPoolExecutor(max_workers=1) as pool:
        running = pool.submit(advance, db, tickets[first.split("/")[-1]], google=reader)
        try:
            assert started.wait(timeout=5)
            # The transport is still unwinding after its timeout. Keep its slot.
            now += 2
            assert advance(db, tickets[second.split("/")[-1]], google=reader)
            assert command(client, first, "stop", 1).status_code == 200
        finally:
            finish.set()
        assert not running.result(timeout=5)
    assert calls == ["/token"]
    assert client.get(first, headers=ADMIN).json()["state"] == "stopped"
    assert client.get(second, headers=ADMIN).json()["state"] == "failed"
    assert "job.provider_busy" in client.get(second + "/events", headers=ADMIN).text
    assert command(client, second, "retry", 1).status_code == 200
    step(db, reader)
    assert len(calls) == 3


def test_t11_stop_fences_late_revocation(workspace):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    before = client.get("/v1/connections", headers=ADMIN).json()

    def stop_during_request(_request):
        assert command(client, url, "stop", 1).status_code == 200
        return httpx.Response(400, json={"error": "invalid_grant"})

    reader.transport = httpx.MockTransport(stop_during_request)
    [ticket] = ready(db)
    assert not advance(db, ticket, google=reader)
    assert not advance(db, ticket, google=reader)
    assert client.get("/v1/connections", headers=ADMIN).json() == before
    snapshot = client.get(url, headers=ADMIN).json()
    assert snapshot["state"] == "stopped" and snapshot["artifacts"] == []
    assert not ready(db)


@pytest.mark.parametrize("boundary", ["stop", "deadline"])
def test_t11_rechecks_before_dispatch_after_client_setup(workspace, monkeypatch, boundary):
    from types import SimpleNamespace

    from src import live
    from src.db import JobSpend, ProviderLease

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    configure_cost(monkeypatch, task=7, daily=7)
    monkeypatch.setenv("PEBBLE_JOB_TIMEOUT_SECONDS", "60")
    url = job(client)
    now = time.time()
    monkeypatch.setattr(live, "time", SimpleNamespace(time=lambda: now))

    class DelayedSetup(httpx.MockTransport):
        async def __aenter__(self):
            nonlocal now
            if boundary == "stop":
                assert command(client, url, "stop", 1).status_code == 200
            else:
                now += 61
            return await super().__aenter__()

    reader.transport = DelayedSetup(mock.handle)
    before = len(mock.records)
    [ticket] = ready(db)
    assert advance(db, ticket, google=reader) == (boundary == "deadline")
    assert len(mock.records) == before
    snapshot = client.get(url, headers=ADMIN).json()
    assert snapshot["state"] == ("stopped" if boundary == "stop" else "failed")
    assert not snapshot["artifacts"] and not ready(db)
    with db.read() as session:
        assert session.scalar(select(JobSpend)) is None
        assert session.scalar(select(ProviderLease)) is None


@pytest.mark.parametrize("phase", ["setup", "teardown"])
def test_t11_provider_timeout_bounds_client_lifetime(workspace, monkeypatch, phase):
    import asyncio

    from src.db import ProviderLease

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    monkeypatch.setenv("PEBBLE_PROVIDER_TIMEOUT_SECONDS", "1")
    url = job(client)

    class SlowClient(httpx.MockTransport):
        async def __aenter__(self):
            if phase == "setup":
                await asyncio.sleep(1.5)
            return await super().__aenter__()

        async def __aexit__(self, *args):
            if phase == "teardown":
                await asyncio.sleep(1.5)
            await super().__aexit__(*args)

    reader.transport = SlowClient(mock.handle)
    before = len(mock.records)
    step(db, reader)
    assert len(mock.records) == before + int(phase == "teardown")
    assert "job.provider_timeout" in client.get(url + "/events", headers=ADMIN).text
    assert client.get(url, headers=ADMIN).json()["state"] == "failed"
    assert not ready(db)
    with db.read() as session:
        assert session.scalar(select(ProviderLease)) is None


def test_t11_api_timeout_releases_slot_without_refunding_attempt(workspace, monkeypatch):
    from src.audit import request_deadline
    from src.db import DailySpend, ProviderLease
    from src.limits import provider_budget, reserve_provider
    from src.protocol import Owner

    _, db, _, _, _ = workspace
    configure_cost(monkeypatch, task=7, daily=14)
    monkeypatch.setenv("PEBBLE_PROVIDER_CONCURRENCY", "1")
    with provider_budget(db, Owner("a", "team"), time.time() + 60):
        marker = request_deadline.set(time.monotonic() + 30)
        try:
            with pytest.raises(TimeoutError), reserve_provider():
                request_deadline.set(time.monotonic() - 1)
            assert request_deadline.get() < time.monotonic()
        finally:
            request_deadline.reset(marker)
        with db.read() as session:
            assert session.scalar(select(ProviderLease)) is None
            assert session.scalar(select(DailySpend.micros)) == 7
        with reserve_provider() as timeout:
            assert timeout > 0


def test_t11_deadline_before_live_claim_does_not_start_step(workspace, monkeypatch):
    from types import SimpleNamespace

    from src import live

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    monkeypatch.setenv("PEBBLE_JOB_TIMEOUT_SECONDS", "60")
    url = job(client)
    # The advisory poll succeeded, but the claim waited past the deadline.
    late = time.time() + 61
    monkeypatch.setattr(live, "time", SimpleNamespace(time=lambda: late))
    step(db, reader)
    events = client.get(url + "/events", headers=ADMIN).text
    assert "job.job_deadline" in events and "calendar.fetch" not in events
    assert len(mock.records) == 2 and not ready(db)


@pytest.mark.parametrize("scope", ["job", "step"])
def test_t11_deadline_during_verified_publication(workspace, monkeypatch, scope):
    from types import SimpleNamespace

    from src import live
    from src.db import Artifact

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    publish = live.publish
    now = time.time()
    monkeypatch.setattr(live, "time", SimpleNamespace(time=lambda: now))
    monkeypatch.setenv(f"PEBBLE_{scope.upper()}_TIMEOUT_SECONDS", "10")

    def delayed(*args, **kwargs):
        nonlocal now
        result = publish(*args, **kwargs)
        now += 11
        return result

    monkeypatch.setattr(live, "publish", delayed)
    step(db, reader)
    snapshot = client.get(url, headers=ADMIN).json()
    assert snapshot["state"] == "failed" and snapshot["artifacts"] == []
    reason = "job.job_deadline" if scope == "job" else "job.step_timeout"
    assert reason in client.get(url + "/events", headers=ADMIN).text
    with db.read() as session:
        assert session.scalar(select(Artifact)) is None


@pytest.mark.parametrize("flag", ["PEBBLE_KILL_SWITCH", "PEBBLE_LIVE_GOOGLE_DISABLED"])
def test_kill_switch_rejects_submissions_and_keeps_cleanup(workspace, monkeypatch, flag):
    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    url = job(client)
    step(db, reader)
    record = client.post(
        "/v1/memory", headers=ADMIN, json={"kind": "fact", "value": "sample"}
    ).json()
    _, pending = begin(client, "gmail")
    old = list(mock.records)
    monkeypatch.setenv(flag, "true")
    response = client.post(
        "/v1/jobs",
        headers=ADMIN,
        json={
            "request_key": "never",
            "connection": "google",
        },
    )
    assert response.status_code == 503
    assert response.json()["request_id"] == response.headers["X-Request-ID"]
    assert (
        client.post(
            "/v1/connections",
            headers=ADMIN,
            json={
                "service": "gmail",
                "scope": SCOPES["gmail"],
                "account": ACCOUNT,
            },
        ).status_code
        == 503
    )
    assert (
        client.get(CONSENT, params={"code": "gmail", "state": pending["state"]}).status_code == 503
    )
    step(db, reader)
    assert mock.records == old
    assert client.get(url, headers=ADMIN).json()["state"] == "failed"
    assert client.delete(url, headers=ADMIN).status_code == 204
    assert client.delete("/v1/memory/" + record["id"], headers=ADMIN).status_code == 204
    for grant in client.get("/v1/connections", headers=ADMIN).json()["items"]:
        assert client.delete("/v1/connections/" + grant["id"], headers=ADMIN).status_code == 204
    response = client.post("/v1/jobs", headers=ADMIN, json={"request_key": "synthetic"})
    assert response.status_code == (503 if flag == "PEBBLE_KILL_SWITCH" else 202)


@pytest.mark.parametrize("field", ["attendee", "timestamp", "meeting", "source", "message_id"])
def test_t12_live_rejects_seeded_output_and_keeps_valid_prior(workspace, monkeypatch, field):
    from src import live

    client, db, reader, mock, _ = workspace
    connect(client, mock, "calendar")
    connect(client, mock, "gmail")
    good = job(client, "good")
    step(db, reader)
    step(db, reader)
    endpoint = artifact(client, good, "brief")
    original = client.get(endpoint, headers=ADMIN).json()
    generate = live.live_brief

    def bad(job_row, checkpoint, artifact_id, stamp):
        candidate = generate(job_row, checkpoint, artifact_id, stamp)
        if field == "attendee":
            candidate["meeting"]["participants"].append("fabricated@example.com")
        elif field == "timestamp":
            candidate["evidence"][0]["timestamp_utc"] = "2040-12-25T10:00:00Z"
        elif field == "meeting":
            candidate["meeting"]["event_id"] = "wrong-meeting"
        elif field == "source":
            candidate["evidence"][1]["source_id"] = "wrong-gmail"
        else:
            candidate["draft"]["message_id"] = None
        return candidate

    monkeypatch.setattr(live, "live_brief", bad)
    suspect = job(client, "suspect")
    step(db, reader)
    step(db, reader)
    failed = client.get(suspect, headers=ADMIN).json()
    assert failed["state"] == "failed" and failed["artifacts"] == []
    assert client.get(endpoint, headers=ADMIN).json() == original


def test_audit_canaries_never_reach_structured_logs(workspace, caplog):
    import json

    client, db, reader, mock, _ = workspace
    with caplog.at_level("INFO"):
        assert (
            client.get("/v1/memory", headers={"Authorization": "Bearer canary-bearer"}).status_code
            == 401
        )
        _, consent = begin(client, "calendar")
        assert client.get(
            CONSENT, params={"state": consent["state"], "error": "access_denied"}
        ).is_success
        assert (
            client.get(CONSENT, params={"state": "canary-state", "code": "canary-code"}).status_code
            == 400
        )
        connect(client, mock, "calendar")
        connect(client, mock, "gmail")
        url = job(client, "audit")
        step(db, reader)
        step(db, reader)
        memory = client.post(
            "/v1/memory", headers=ADMIN, json={"kind": "fact", "value": "canary-memory"}
        )
        assert memory.status_code == 201
        assert client.delete("/v1/memory/" + memory.json()["id"], headers=ADMIN).status_code == 204
        draft = artifact(client, url, "draft")
        assert client.patch(
            draft, headers=ADMIN, json={"subject": "fixture", "body": "canary-draft"}
        ).is_success
        assert client.delete(url, headers=ADMIN).status_code == 204
    for text in (
        "canary-bearer",
        "fixture-secret",
        "gmail-fixture",
        "canary-code",
        "canary-state",
        consent["state"],
        "UNTRUSTED_CANARY",
        "canary-memory",
        "canary-draft",
    ):
        assert text not in caplog.text
    lines = [
        json.loads(record.getMessage())
        for record in caplog.records
        if record.name == "pebble.audit"
    ]
    assert {
        "auth.reject",
        "consent.start",
        "consent.declined",
        "consent.callback",
        "job.state",
        "memory.create",
        "memory.delete",
        "draft.patch",
        "job.delete",
    } <= {line["event"] for line in lines}
    assert all(
        set(line)
        <= {
            "timestamp_utc",
            "event",
            "outcome",
            "reason",
            "request_id",
            "user_id",
            "workspace_id",
            "job_id",
            "artifact_id",
            "grant_id",
            "count",
        }
        for line in lines
    )
