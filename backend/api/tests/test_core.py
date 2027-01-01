import json
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError

from src.api import create_app
from src.contracts import FIXTURES, STATES, InvalidOutput, validate
from src.db import Artifact, Dispatch, Event, Job
from src.verification import verify
from src.worker import advance, ready


@pytest.fixture
def api(tmp_path, serve):
    tokens = [secrets.token_urlsafe() for _ in range(3)]
    sessions = dict(zip(tokens, [("same", "one"), ("same", "two"), ("other", "one")], strict=True))
    app = create_app(f"sqlite:///{tmp_path}/ledger.db", sessions=sessions, active_limit=4)
    with serve(app, tokens[0]) as client:
        yield client, app.state.db, [{"Authorization": "Bearer " + t} for t in tokens]


def create(client, key="start", scenario="standard", **kwargs):
    response = client.post("/v1/jobs", json={"request_key": key, "scenario": scenario}, **kwargs)
    assert response.status_code == 202, response.text
    validate("Job", response.json())
    return "/v1/jobs/" + response.json()["job_id"]


def command(client, url, name, version, key=None, **kwargs):
    return client.post(
        url + "/commands",
        json={"command": name, "expected_version": version, "command_key": key or name, **kwargs},
    )


def run(db):
    for _ in range(30):
        tickets = ready(db)
        if not tickets:
            return
        for ticket in tickets:
            advance(db, ticket)
    pytest.fail("Queue did not drain")


def events(client, url):
    events = [
        json.loads(s[6:])
        for s in client.get(url + "/events").text.splitlines()
        if s.startswith("data: ")
    ]
    for item in events:
        validate("JobEvent", item)
    return events


def problem(response, status):
    assert response.status_code == status
    assert response.json()["request_id"] == response.headers["X-Request-ID"]
    assert set(response.json()) == {"message", "recovery", "request_id"}


def test_new_receipt_commits_first_event_before_replay(api):
    client, db, _ = api
    response = client.post("/v1/jobs", json={"request_key": "cursor"})
    assert response.status_code == 202
    receipt = response.json()
    assert receipt["last_sequence"] == 1
    with db.read() as session:
        queued = session.get(Event, (receipt["job_id"], 1)).payload
    assert queued["type"] == "queued" and queued["sequence"] == 1

    run(db)
    url = f"/v1/jobs/{receipt['job_id']}/events"
    replay = client.get(url, headers={"Last-Event-ID": "0"}).raise_for_status()
    first, rest = replay.text.split("\n\n", 1)
    assert first.startswith("id: 1\ndata: ")
    assert json.loads(first.split("data: ", 1)[1]) == queued
    resumed = client.get(url, headers={"Last-Event-ID": "1"}).raise_for_status()
    assert resumed.text == rest and rest.startswith("id: 2\n")


def test_shared_definitions():
    assert len(STATES) == 12
    for state in STATES:
        assert validate("JobState", state) == state
    with pytest.raises(InvalidOutput):
        validate("JobState", "done")
    case = FIXTURES["standard"]["expected"]
    for field in ("message_id", "provider_message_id"):
        with pytest.raises(InvalidOutput):
            validate("PrivateDraft", {**case["brief"]["draft"], field: None})
    for patch in [{"timestamp_utc": "invalidZ"}, {"sequence": 0}, {"extra": True}]:
        with pytest.raises(InvalidOutput):
            validate("JobEvent", {**case["events"][0], **patch})


@pytest.mark.parametrize("scenario", FIXTURES)
def test_fixture_outcomes_and_event_order(api, scenario, monkeypatch):
    client, db, _ = api
    expected = FIXTURES[scenario]["expected"]
    monkeypatch.delitem(FIXTURES[scenario], "expected")
    url = create(client, scenario=scenario)
    run(db)
    job = client.get(url).json()
    for key in ("version", "state", "last_sequence"):
        assert job[key] == expected["job"][key]
    assert job["choices"] == expected["choices"]

    def signature(row):
        return tuple(row[k] for k in ("sequence", "revision", "type", "step", "display_key"))

    actual = events(client, url)
    assert list(map(signature, actual)) == list(map(signature, expected["events"]))
    if not expected["brief"]:
        assert job["artifacts"] == []
        assert all(event["step"] != "gmail" for event in actual)
        return
    brief = client.get("/v1/artifacts/" + actual[-1]["artifact_id"]).raise_for_status().json()
    validate("MeetingBrief", brief)
    for key in ("last_decision", "meeting", "commitments", "suggested_agenda", "missing_context"):
        assert brief[key] == expected["brief"][key]
    assert [e["source_id"] for e in brief["evidence"]] == [
        e["source_id"] for e in expected["brief"]["evidence"]
    ]
    if job["state"] == "partial":
        assert brief["draft"] is None and len(job["artifacts"]) == 1


def test_t06_change_rejects_delayed_output_even_at_same_checkpoint(api):
    client, db, _ = api
    url = create(client)
    for _ in range(4):
        assert advance(db, ready(db)[0])
    old = ready(db)[0]
    assert old.step == "verify" and old.revision == 1
    result = command(client, url, "change", 1, meeting_id="alpine").raise_for_status().json()
    assert result["version"] == 2
    for _ in range(3):
        assert advance(db, ready(db)[0])
    new = ready(db)[0]
    assert new.step == old.step and new.revision == 2
    before = client.get(url).json()
    assert not advance(db, old)
    assert client.get(url).json() == before
    assert advance(db, new) and not advance(db, new)
    job = client.get(url).json()
    assert job["version"] == 2 and job["state"] == "completed"
    assert len(job["artifacts"]) == 2
    for ref in job["artifacts"]:
        response = client.get("/v1/artifacts/" + ref["artifact_id"]).raise_for_status()
        assert response.json()["revision"] == 2
        assert "alpine" in response.text.lower()
        assert "northwind" not in response.text.lower()
    assert all(e["revision"] == 2 for e in events(client, url)[5:])


def test_pause_resume_command_keys_and_inflight_stop(api):
    client, db, _ = api
    url = create(client)
    assert advance(db, ready(db)[0])
    inflight = ready(db)[0]
    pause = command(client, url, "pause", 1)
    assert pause.json()["state"] == "paused" and not ready(db)
    assert not advance(db, inflight)
    problem(command(client, url, "resume", 2, key="pause"), 409)
    problem(command(client, url, "resume", 1), 409)
    assert command(client, url, "resume", 2).json()["version"] == 3
    assert command(client, url, "pause", 1).json() == pause.json()
    resumed = ready(db)[0]
    assert resumed.step == inflight.step
    assert not advance(db, inflight)
    assert advance(db, resumed)
    late = ready(db)[0]
    assert command(client, url, "stop", 3).json()["state"] == "stopped"
    assert not advance(db, late)
    assert [e["type"] for e in events(client, url)][-2:] == ["stopping", "stopped"]


@pytest.mark.parametrize(
    "meeting,state", [("northwind", "completed"), ("alpine-tuesday", "partial")]
)
def test_clarification_is_scoped(api, meeting, state):
    client, db, _ = api
    url = create(client, scenario="ambiguous-meeting")
    run(db)
    problem(command(client, url, "clarify", 1, meeting_id="alpine"), 422)
    assert command(client, url, "clarify", 1, meeting_id=meeting).json()["version"] == 2
    run(db)
    result = client.get(url).json()
    assert result["state"] == state
    assert result["meeting_id"] == meeting
    if state == "partial":
        assert len(result["artifacts"]) == 1


def test_missing_required_source_retry_and_expiry(api, monkeypatch):
    client, db, _ = api
    url = create(client)
    with monkeypatch.context() as patch:
        patch.setitem(FIXTURES["standard"], "messages", FIXTURES["standard"]["messages"][1:])
        run(db)
        first = client.get(url).json()
        assert first["state"] == "partial" and len(first["artifacts"]) == 1
        path = "/v1/artifacts/" + first["artifacts"][0]["artifact_id"]
        assert client.get(path).json()["draft"] is None
    assert command(client, url, "retry", 1).json()["version"] == 2
    problem(client.get(path), 404)
    run(db)
    assert client.get(url).json()["state"] == "completed"
    with db.write() as session:
        row = session.scalar(select(Artifact).filter_by(revision=2, kind="draft"))
        row.expires = time.time() - 1
    problem(client.get("/v1/artifacts/" + row.id), 404)


def test_queue_limit_across_workspaces_with_racing_workers(api):
    client, db, headers = api
    urls = [create(client, str(i), headers=headers[i % 2]) for i in range(4)]
    problem(client.post("/v1/jobs", json={"request_key": "excess"}), 429)
    assert create(client, "0") == urls[0]
    other = create(client, "0", headers=headers[2])
    pending = ready(db)
    with ThreadPoolExecutor(6) as pool:
        accepted = list(pool.map(lambda t: advance(db, t), pending * 2))
    assert sum(accepted) == 3
    assert client.get(other, headers=headers[2]).json()["state"] == "running"
    states = [client.get(url, headers=headers[i % 2]).json()["state"] for i, url in enumerate(urls)]
    assert states.count("running") == states.count("queued") == 2
    run(db)
    assert all(
        client.get(url, headers=headers[i % 2]).json()["state"] == "completed"
        for i, url in enumerate(urls)
    )


def test_bearer_ownership_history_cors_and_safe_errors(api):
    client, db, headers = api
    url = create(client)
    run(db)
    artifact = "/v1/artifacts/" + client.get(url).json()["artifacts"][0]["artifact_id"]
    problem(client.get("/v1/jobs", headers={"Authorization": ""}), 401)
    for method, path, data in [
        ("GET", url, None),
        ("GET", url + "/events", None),
        ("GET", artifact, None),
        ("POST", url + "/commands", {"command_key": "a", "expected_version": 1, "command": "stop"}),
    ]:
        for header in headers[1:]:
            problem(client.request(method, path, json=data, headers=header), 403)
        problem(
            client.request(method, path, json=data, headers={"Authorization": "Bearer invalid"}),
            401,
        )
    problem(client.post("/v1/jobs", json={}, headers={"Authorization": ""}), 401)
    assert client.get("/v1/jobs", headers=headers[1]).json()["items"] == []
    assert create(client, headers=headers[1]) != url
    problem(client.post("/v1/jobs", json={"request_key": "start", "text": "different"}), 409)
    bad = client.post("/v1/jobs", json={"request_key": "spoof", "workspace_id": "do-not-echo"})
    problem(bad, 422)
    assert "do-not-echo" not in bad.text
    problem(client.get(url + "/events", headers={"Last-Event-ID": "-1"}), 422)
    problem(client.get(url + "/events", headers={"Last-Event-ID": "999"}), 409)
    problem(client.get("/v1/artifacts/missing"), 404)
    for origin, ok in [
        ("http://localhost:1420", True),
        ("tauri://localhost", True),
        ("https://untrusted.example", False),
    ]:
        preflight = client.options(
            url + "/events",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "Authorization,Last-Event-ID",
            },
        )
        assert (preflight.headers.get("access-control-allow-origin") == origin) == ok


def test_atomic_rollback_and_503(api):
    client, db, _ = api

    def fail(*_):
        raise OperationalError("internal statement", None, RuntimeError("do-not-echo"))

    event.listen(Dispatch, "before_insert", fail)
    try:
        response = client.post("/v1/jobs", json={"request_key": "start"})
        problem(response, 503)
        assert "do-not-echo" not in response.text
    finally:
        event.remove(Dispatch, "before_insert", fail)
    with db.read() as session:
        assert session.connection().exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
        for table in (Job, Dispatch, Event):
            assert session.scalar(select(table)) is None
    create(client)
    assert len(ready(db)) == 1


def test_unsupported_source_and_wrong_recipient(api):
    client, db, _ = api
    create(client)
    run(db)
    with db.read() as session:
        job = session.scalar(select(Job))
        row = session.scalar(select(Artifact).filter_by(kind="brief"))
        forged = deepcopy(row.payload)
        forged["commitments"][0]["source_ids"] = ["al-plan"]
        with pytest.raises(InvalidOutput, match="Unsupported source"):
            verify(job, forged, row.id)
        wrong = deepcopy(row.payload)
        wrong["draft"]["recipient"] = "other@example.com"
        with pytest.raises(InvalidOutput):
            verify(job, wrong, row.id)


def test_readback_blocks_provider_id_before_completion(api):
    client, db, _ = api
    url = create(client)

    def corrupt(mapper, connection, row):
        if row.kind == "draft":
            connection.execute(
                Artifact.__table__.update()
                .where(Artifact.id == row.id)
                .values(provider_message_id="invalid")
            )

    event.listen(Artifact, "after_insert", corrupt)
    try:
        run(db)
    finally:
        event.remove(Artifact, "after_insert", corrupt)
    assert client.get(url).json()["state"] == "failed"
    assert events(client, url)[-1]["type"] == "failed"
    with db.read() as session:
        assert session.scalar(select(Artifact)) is None


def test_pause_resume_does_not_skip_the_synthetic_redirect(api):
    client, db, _ = api
    url = create(client, scenario="changed-intent")
    assert advance(db, ready(db)[0])
    command(client, url, "pause", 1).raise_for_status()
    resume = command(client, url, "resume", 2).raise_for_status().json()
    assert resume["state"] == "queued"
    run(db)
    assert events(client, url)[resume["last_sequence"] - 1]["type"] == "queued"
    final = client.get(url).json()
    assert final["state"] == "completed" and final["meeting_id"] == "alpine"


def test_expired_cursor_and_unanswered_choice(api):
    client, db, _ = api
    url = create(client, scenario="ambiguous-meeting")
    run(db)
    with db.write() as session:
        session.scalar(select(Dispatch)).due = time.time() - 1
        session.delete(session.scalar(select(Event).filter_by(sequence=1)))
    run(db)
    problem(client.get(url + "/events"), 409)
    assert client.get(url).json()["state"] == "failed"
    assert client.get(url + "/events", headers={"Last-Event-ID": "1"}).status_code == 200


def test_retry_budget_survives_restart_and_rolls_back_step_effects(api, monkeypatch):
    from src import worker
    from src.db import Database

    client, db, _ = api
    url = create(client)
    initial = worker.execute

    def transient(session, job, pending):
        initial(session, job, pending)
        raise TimeoutError

    monkeypatch.setattr(worker, "execute", transient)
    for count in (1, 2):
        assert advance(db, ready(db)[0])
        # Reopen a fresh engine and skip the wall-clock delay.
        db = Database(str(db.engine.url))
        with db.write() as session:
            pending = session.scalar(select(Dispatch))
            assert pending.attempts == count and pending.step == "search"
            pending.due = time.time() - 1
    assert advance(db, ready(db)[0])
    assert not ready(db)
    assert [e["type"] for e in events(client, url)] == ["queued", "delayed", "delayed", "failed"]
    monkeypatch.setattr(worker, "execute", initial)
    assert command(client, url, "retry", 1).json()["version"] == 2
    run(db)
    assert client.get(url).json()["state"] == "completed"


def test_options_and_paged_history(api):
    client, _db, _ = api
    response = client.post(
        "/v1/jobs", json={"request_key": "first", "options": {"scenario": "revoked-gmail"}}
    )
    assert response.status_code == 202
    assert create(client, "first", "revoked-gmail").endswith(response.json()["job_id"])
    problem(
        client.post("/v1/jobs", json={"request_key": "bad", "options": {"workspace_id": "two"}}),
        422,
    )
    newest = create(client, "second")
    page = client.get("/v1/jobs?limit=1").json()
    assert page["next_offset"] == 1 and newest.endswith(page["items"][0]["job_id"])
    last = client.get("/v1/jobs?offset=1&limit=1").json()
    assert last["next_offset"] is None and last["items"][0]["scenario"] == "revoked-gmail"


def test_changed_excerpt_cannot_publish_unsupported_claims(api, monkeypatch):
    client, db, _ = api
    url = create(client)
    monkeypatch.setitem(FIXTURES["standard"]["messages"][1], "body", "Delivery cancelled.")
    run(db)
    job = client.get(url).json()
    assert job["state"] == "failed" and not job["artifacts"]


def test_t11_expiry_cleans_paused_job_without_waiting_for_dispatch(api, monkeypatch):
    client, db, _ = api
    url = create(client)
    assert advance(db, ready(db)[0])
    assert command(client, url, "pause", 1).status_code == 200
    monkeypatch.setenv("PEBBLE_JOB_TIMEOUT_SECONDS", "1")
    with db.write() as session:
        session.scalar(select(Job)).created = time.time() - 2
        session.scalar(select(Dispatch)).due = time.time() + 100
    assert advance(db, ready(db)[0])
    assert client.get(url).json()["state"] == "failed"
    assert events(client, url)[-1]["display_key"] == "job.job_deadline"
    assert not ready(db)


def test_t11_concurrent_steps_cross_job_deadline(api, monkeypatch):
    from types import SimpleNamespace

    from src import ledger, worker

    client, db, _ = api
    urls = [create(client, f"expires-{i}") for i in range(2)]
    original = worker.execute
    now = time.time()
    clock = SimpleNamespace(time=lambda: now)
    monkeypatch.setattr(worker, "time", clock)
    monkeypatch.setattr(ledger, "time", clock)
    monkeypatch.setenv("PEBBLE_JOB_TIMEOUT_SECONDS", "10")

    def delayed(*args):
        nonlocal now
        original(*args)
        now += 11

    monkeypatch.setattr(worker, "execute", delayed)
    tickets = ready(db)
    assert len(tickets) == 2
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(lambda ticket: advance(db, ticket), tickets)) == [True, True]
    for url in urls:
        assert [e["display_key"] for e in events(client, url)] == ["job.queued", "job.job_deadline"]
        assert client.get(url).json()["artifacts"] == []
        problem(command(client, url, "retry", 1), 409)
    assert not ready(db)


def test_t11_default_unfinished_and_daily_job_budgets(tmp_path, serve, monkeypatch):
    app = create_app(f"sqlite:///{tmp_path}/caps.db", sessions={"local": ("u", "w")})
    with serve(app, "local") as client:
        for i in range(20):
            create(client, f"queued-{i}")
        problem(client.post("/v1/jobs", json={"request_key": "over-limit"}), 429)
        assert len(client.get("/v1/jobs").json()["items"]) == 20
        monkeypatch.setenv("PEBBLE_DAILY_JOB_LIMIT", "20")
        url = create(client, "queued-0")  # Idempotent replay costs nothing.
        assert command(client, url, "stop", 1).status_code == 200
        assert client.delete(url).status_code == 204
        response = client.post("/v1/jobs", json={"request_key": "after-delete"})
        problem(response, 429)
        assert response.headers["X-Request-ID"] == response.json()["request_id"]
        assert "midnight" in response.json()["recovery"]


@pytest.mark.parametrize("field", ["attendee", "timestamp", "wrong_source", "message_id", "claim"])
def test_t12_synthetic_seeded_candidate_is_never_persisted(api, monkeypatch, field):
    from src import verification

    client, db, _ = api
    url = create(client, "valid")
    run(db)
    good_id = next(
        x["artifact_id"] for x in client.get(url).json()["artifacts"] if x["kind"] == "brief"
    )
    endpoint = "/v1/artifacts/" + good_id
    original = client.get(endpoint).json()
    compose = verification.compose

    def corrupt(job, artifact_id, timestamp):
        brief = compose(job, artifact_id, timestamp)
        if field == "attendee":
            brief["meeting"]["participants"].append("fabricated@example.com")
        elif field == "timestamp":
            brief["retrieved_at_utc"] = "2040-12-25T10:10:00Z"
        elif field == "wrong_source":
            brief["evidence"][0]["source_id"] = "wrong_source"
        elif field == "message_id":
            brief["draft"]["message_id"] = None
        else:
            brief["last_decision"]["statement"] = "Unsupported seeded claim"
        return brief

    monkeypatch.setattr(verification, "compose", corrupt)
    bad = create(client, "bad")
    run(db)
    assert client.get(bad).json()["state"] == "failed"
    assert not client.get(bad).json()["artifacts"]
    assert client.get(endpoint).json() == original
    assert events(client, bad)[-1]["display_key"] == "brief.invalid"


def test_t12_readback_rejects_tampered_stored_artifact(api):
    client, db, _ = api
    url = create(client)
    run(db)
    job_id = url.rsplit("/", 1)[-1]
    with db.write() as session:
        brief = session.scalar(
            select(Artifact).where(Artifact.job_id == job_id, Artifact.kind == "brief")
        )
        artifact_id = brief.id
        brief.payload = {**brief.payload, "retrieved_at_utc": "2040-12-25T10:10:00Z"}
    problem(client.get("/v1/artifacts/" + artifact_id), 404)
