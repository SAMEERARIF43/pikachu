import base64
import hashlib
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import select

from src.api import create_app
from src.db import Consent, Grant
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
