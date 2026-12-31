Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
"""Phase 5 simulation over real loopback HTTP and temporary WAL files."""

import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm.attributes import flag_modified

from src.api import create_app
from src.approvals import ApprovalKeys
from src.contracts import validate
from src.db import AgentStep, Approval, Database, Dispatch, Job
from src.verification import utc
from src.worker import ready


@pytest.fixture
def server(tmp_path, serve, monkeypatch):
    for name in ("PEBBLE_APPROVAL_PRIVATE_KEY", "PEBBLE_APPROVAL_PUBLIC_KEY", "PEBBLE_KILL_SWITCH"):
        monkeypatch.delenv(name, raising=False)
    private = Ed25519PrivateKey.generate()
    keys = ApprovalKeys(private, private.public_key())
    owners = [("user", "one"), ("user", "one"), ("user", "two"), ("other", "one")]
    tokens = [secrets.token_urlsafe() for _ in owners]
    sessions = dict(zip(tokens, owners, strict=True))
    url = f"sqlite:///{tmp_path}/ledger.sqlite3"

    @contextmanager
    def restart(client=0, signer=keys, limit=None):
        app = create_app(url, sessions=sessions, approval_keys=signer, active_limit=limit)
        with serve(app, tokens[client]) as http:
            yield http, app.state.db

    return restart


def preview(http, key="sample"):
    result = http.post("/v1/agent/previews", json={"request_key": key})
    assert result.status_code == 201
    job = validate("Job", result.json())
    path = "/v1/jobs/" + job["job_id"]
    record = validate("ApprovalRecord", http.get(path + "/approval").json())
    request = record["request"]
    body = {field: request[field] for field in ("job_id", "job_revision", "approval_id")}
    decision = {**body, "decision": "approve", "decided_at_utc": utc()}
    return path, "/v1/approvals/" + body["approval_id"] + "/decision", decision


def stop(http, path, key="agent-stop:1"):
    return http.post(
        path + "/commands", json={"command": "stop", "command_key": key, "expected_version": 1}
    )


def steps(http, path, cursor=0):
    response = http.get(path + "/steps", headers={"Last-Event-ID": str(cursor)})
    assert response.status_code == 200
    frames = []
    for frame in response.text.strip().split("\n\n") if response.text else []:
        header, data = frame.splitlines()
        item = validate("AgentStepEvent", json.loads(data.removeprefix("data: ")))
        assert header == f"id: {item['sequence']}"
        assert item["job_id"] == path.split("/")[-1]
        assert item["sequence"] == cursor + len(frames) + 1
        frames.append(item)
    return frames


def inert(db):
    assert not ready(db)
    with db.read() as session:
        assert session.scalar(select(Dispatch)) is None


@pytest.mark.parametrize("choice", ["approve", "reject"])
def test_once_across_restart_and_two_clients(server, choice):
    with server() as (http, db):
        path, endpoint, decision = preview(http)
        decision["decision"] = choice
        first = steps(http, path)
        assert [item["type"] for item in first] == ["proposed", "awaiting_approval"]
        assert http.get(path).json()["allowed_controls"] == ["stop"]
        assert preview(http)[2]["approval_id"] == decision["approval_id"]
        assert http.post("/v1/jobs", json={"request_key": "sample"}).status_code == 409
        assert http.post(endpoint, json=decision).status_code == 200
        assert http.post(endpoint, json=decision).status_code == 409
        inert(db)
    with server(1) as (http, db):
        assert http.post(endpoint, json=decision).status_code == 409
        assert http.get(path + "/approval").status_code == 409
        last = steps(http, path, 2)
        assert [s["type"] for s in last] == ["blocked" if choice == "approve" else "stopped"]
        assert steps(http, path) == first + last
        assert not steps(http, path, 3)
        with db.read() as session:
            approval = session.get(Approval, decision["approval_id"])
            assert approval.decision == choice and approval.consumed_at
            assert bool(approval.simulation_id) == (choice == "approve")
        inert(db)


def test_stop_fence_acknowledgement_replay_and_deletion(server):
    with server() as (http, db):
        path, endpoint, decision = preview(http)
        for key in ("agent-stop:0", "agent-stop:01", "agent-stop:9007199254740992"):
            assert stop(http, path, key).status_code == 422
        for command in ("pause", "resume", "change", "clarify", "retry", "calendar_only"):
            body = {"command": command, "command_key": "try", "expected_version": 1}
            if command in ("change", "clarify"):
                body["meeting_id"] = "alpine"
            assert http.post(path + "/commands", json=body).status_code == 409
        receipt = validate("Job", stop(http, path).json())
        assert receipt["state"] == "stopped" and receipt["version"] == 2
        assert receipt["last_sequence"] == 4
    with server(1, signer=None) as (http, db):
        assert stop(http, path).json() == receipt
        assert stop(http, path, "agent-stop:2").status_code == 409
        assert http.get(path).json()["state"] == "stopped"
        assert http.post(endpoint, json=decision).status_code == 409
        assert [s["type"] for s in steps(http, path, 2)] == ["proposed", "stopped"]
        events = http.get(path + "/events").text
        for line in events.splitlines():
            if line.startswith("data: "):
                validate("JobEvent", json.loads(line[6:]))
        assert http.delete(path).status_code == 204
        assert http.get(path + "/steps").status_code == 404
        with db.read() as session:
            assert session.scalar(select(Approval)) is None
            assert session.scalar(select(AgentStep)) is None
        inert(db)


def test_authenticated_scope_for_decision_stop_and_replay(server):
    with server() as (http, db):
        path, endpoint, decision = preview(http)
        with httpx.Client(base_url=http.base_url, trust_env=False) as anon:
            assert anon.get(path + "/steps").status_code == 401
            assert anon.post(endpoint, json=decision).status_code == 401
    for client in (2, 3):
        with server(client) as (http, db):
            for url in (path + "/approval", path + "/steps", path + "/events"):
                assert http.get(url).status_code == 403
            assert http.post(endpoint, json=decision).status_code == 403
            assert stop(http, path).status_code == 403
    with server(1) as (http, db):
        assert http.post(endpoint, json=decision).status_code == 200
        inert(db)


def test_strict_ingress_and_identity(server):
    with server() as (http, db):
        _, endpoint, decision = preview(http)
        for changes in (
            {"job_revision": 1.0},
            {"job_revision": True},
            {"job_revision": 2},
            {"public_key": "x"},
            {"approval_id": "other"},
            {"decided_at_utc": "2099-01-01T00:00:00Z"},
            {"decision": "accept"},
        ):
            assert http.post(endpoint, json={**decision, **changes}).status_code in (409, 422)
        assert http.post(endpoint, json={**decision, "job_id": "other"}).status_code == 404
        for bad in (
            b'{"decision":"reject",' + json.dumps(decision).encode()[1:],
            b"[" * 2000,
            b" " * 8193,
            b"\xff",
        ):
            assert (
                http.post(
                    endpoint, content=bad, headers={"Content-Type": "application/json"}
                ).status_code
                == 422
            )
        assert http.post(endpoint, json=decision).status_code == 200
        inert(db)


@pytest.mark.parametrize("race", ["duplicate", "stop"])
def test_concurrent_claims_and_stop(server, race):
    with server() as (http, db), server(1) as (other, _):
        path, endpoint, decision = preview(http)
        gate = Barrier(2, timeout=5)

        def submit(client):
            gate.wait()
            if client is other and race == "stop":
                return stop(client, path).status_code
            return client.post(endpoint, json=decision).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, (http, other)))
        if race == "duplicate":
            assert sorted(results) == [200, 409]
        else:
            assert results[0] in (200, 409) and results[1] == 200
            assert http.get(path).json()["state"] == "stopped"
        assert http.post(endpoint, json=decision).status_code == 409
        inert(db)


def test_unconfigured_and_untrusted_signer_cannot_consume(server):
    with server() as (http, _):
        path, endpoint, decision = preview(http)
    with server(signer=None) as (http, db):
        assert http.post("/v1/agent/previews", json={"request_key": "new"}).status_code == 503
        assert http.post(endpoint, json=decision).status_code == 503
    other = Ed25519PrivateKey.generate()
    with server(signer=ApprovalKeys(other, other.public_key())) as (http, db):
        assert http.post(endpoint, json=decision).status_code == 409
        assert stop(http, path).status_code == 200
        inert(db)


def test_kill_privacy_and_permission_generation(server, monkeypatch):
    with server() as (http, db):
        path, endpoint, decision = preview(http)
        monkeypatch.setenv("PEBBLE_KILL_SWITCH", "unknown")
        assert http.post(endpoint, json=decision).status_code == 503
        assert stop(http, path).status_code == 200
        monkeypatch.delenv("PEBBLE_KILL_SWITCH")
        _, endpoint, decision = preview(http, "privacy")
        paused = http.patch("/v1/activity", json={"paused": True}).json()
        assert http.post(endpoint, json=decision).status_code == 409
        assert (
            http.patch(
                "/v1/activity", json={"paused": False, "generation": paused["generation"]}
            ).status_code
            == 200
        )
        assert http.post(endpoint, json=decision).status_code == 409
        inert(db)


@pytest.mark.parametrize(
    "damage",
    ["signature", "missing", "record", "proposal", "revision", "step", "float", "key", "revoked"],
)
def test_damaged_or_obsolete_state_fails_closed(server, damage):
    with server() as (http, db):
        path, endpoint, decision = preview(http)
        with db.write() as session:
            row = session.get(Approval, decision["approval_id"])
            if damage == "signature":
                row.record = json.dumps({**json.loads(row.record), "signature": "0" * 128})
            elif damage == "missing":
                row.record = "{}"
            elif damage == "record":
                row.record = b"broken"
            elif damage == "proposal":
                row.proposal_id = "changed"
            elif damage == "revision":
                session.get(Job, row.job_id).version += 1
            elif damage == "step":
                session.delete(session.get(AgentStep, (row.job_id, 1)))
            elif damage == "float":
                step = session.get(AgentStep, (row.job_id, 1))
                step.payload = {**step.payload, "revision": 1.0}
                # Python equality alone cannot distinguish 1.0 from 1.
                flag_modified(step, "payload")
            elif damage == "key":
                row.key_id = "unknown"
            else:
                row.revoked_at = utc()
    with server(1) as (http, db):
        if damage in ("step", "float"):
            assert http.get(path + "/steps", headers={"Last-Event-ID": "2"}).status_code == 409
        assert http.post(endpoint, json=decision).status_code == 409
        with db.read() as session:
            assert session.get(Approval, decision["approval_id"]).consumed_at is None
        inert(db)


@pytest.mark.parametrize("command", ["approve", "stop"])
def test_failed_transaction_never_acknowledges_or_dispatches(server, command):
    with server() as (http, db):
        path, endpoint, decision = preview(http)

        def fail_insert(conn, cursor, statement, parameters, context, executemany):
            if statement.startswith("INSERT INTO agent_steps"):
                raise OperationalError("simulation", {}, RuntimeError())

        event.listen(db.engine, "before_cursor_execute", fail_insert)
        response = stop(http, path) if command == "stop" else http.post(endpoint, json=decision)
        assert response.status_code == 503
        event.remove(db.engine, "before_cursor_execute", fail_insert)
    with server(1) as (http, db):
        with db.read() as session:
            row = session.get(Approval, decision["approval_id"])
            assert row.consumed_at is row.revoked_at is row.simulation_id is None
        assert len(steps(http, path)) == 2
        assert stop(http, path).status_code == 200
        assert http.post(endpoint, json=decision).status_code == 409
        inert(db)


def test_time_rechecked_after_signature(server, monkeypatch):
    from src import agent

    with server() as (http, db):
        _, endpoint, decision = preview(http)
        verify = agent.verify_record

        def advance_clock(*args):
            verify(*args)
            monkeypatch.setattr(agent, "utc", lambda: "2099-01-01T00:00:00Z")

        monkeypatch.setattr(agent, "verify_record", advance_clock)
        assert http.post(endpoint, json=decision).status_code == 409
        inert(db)


def test_migrate_prior_wal_without_losing_jobs(tmp_path):
    from sqlalchemy import create_engine, inspect

    from src.db import Base

    url = f"sqlite:///{tmp_path}/old.sqlite3"
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("agent_")]
        Base.metadata.create_all(conn, tables=tables)
        conn.execute(
            Job.__table__.insert(),
            {
                "id": "original",
                "user_id": "u",
                "workspace_id": "w",
                "request_key": "old",
                "fingerprint": "legacy",
                "scenario": "standard",
            },
        )
    engine.dispose()
    for _ in range(2):
        db = Database(url)
        with db.read() as session:
            assert session.get(Job, "original").request_key == "old"
            assert session.connection().exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
            assert session.connection().exec_driver_sql("PRAGMA synchronous").scalar() == 2
            assert {"agent_steps", "agent_approvals"} <= set(inspect(db.engine).get_table_names())
        db.engine.dispose()


def test_legacy_history_and_approval_routes_stay_separate(server):
    with server() as (http, _):
        regular = http.post("/v1/jobs", json={"request_key": "meeting"}).json()
        url = "/v1/jobs/" + regular["job_id"]
        assert http.get(url + "/approval").status_code == 404
        assert http.get(url + "/steps").status_code == 404
        assert http.post("/v1/agent/previews", json={"request_key": "meeting"}).status_code == 409
        path, endpoint, decision = preview(http)
        for cursor, status in (("-1", 422), ("3", 409)):
            assert (
                http.get(path + "/steps", headers={"Last-Event-ID": cursor}).status_code == status
            )
        for _ in range(2):
            page = http.get("/v1/jobs?limit=1").json()
            assert page["next_offset"] is None
            assert [item["job_id"] for item in page["items"]] == [regular["job_id"]]
            if not _:
                assert http.post(endpoint, json=decision).status_code == 200


@pytest.mark.parametrize("table", ["events", "agent_steps"])
def test_damaged_json_blocks_replay_and_claim_but_not_stop(server, table):
    with server() as (http, db):
        path, endpoint, decision = preview(http)
        with db.write() as session:
            session.connection().exec_driver_sql(f"UPDATE {table} SET payload='[' WHERE sequence=1")
        assert http.get(path + "/steps").status_code == 409
        assert http.post(endpoint, json=decision).status_code == 409
        assert stop(http, path).status_code == 200
        inert(db)


def test_abandoned_preview_discoverable_after_restart_without_keys(server):
    with server(limit=1) as (http, _):
        path, _, _ = preview(http)
    with server(2) as (http, _):
        assert http.get("/v1/agent/previews").json() == []
    with server(1, signer=None, limit=1) as (http, _):
        meeting = {"request_key": "meeting"}
        assert http.post("/v1/jobs", json=meeting).status_code == 429
        previews = http.get("/v1/agent/previews?limit=1").json()
        assert len(previews) == 1
        assert validate("Job", previews[0])["job_id"] == path.split("/")[-1]
        assert stop(http, path).status_code == 200
        assert http.post("/v1/jobs", json=meeting).status_code == 202


def test_failed_signature_issuance_rolls_back(server, monkeypatch):
    from src.contracts import InvalidOutput

    def fail(*args):
        raise InvalidOutput("ApprovalRecord")

    monkeypatch.setattr(ApprovalKeys, "issue", fail)
    with server() as (http, db):
        assert http.post("/v1/agent/previews", json={"request_key": "bad"}).status_code == 503
        with db.read() as session:
            assert session.scalar(select(Job)) is None
            assert session.scalar(select(Approval)) is None
        inert(db)
