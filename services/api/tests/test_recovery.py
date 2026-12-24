"""Recovery checks across real worker processes and independent authenticated clients."""

import json
import os
import secrets
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from threading import Barrier

import pytest

from src.api import create_app


@pytest.fixture
def service(tmp_path, serve):
    database_url = f"sqlite:///{tmp_path / 'jobs.db'}"

    def open_client():
        token = secrets.token_urlsafe()
        app = create_app(database_url, sessions={token: ("alice", "work")})
        return serve(app, token)

    return database_url, open_client


@contextmanager
def worker(database_url, delay=0.01):
    process = subprocess.Popen(
        [sys.executable, "-m", "src.worker"],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "PEBBLE_DATABASE_URL": database_url, "PEBBLE_STEP_SECONDS": str(delay)},
    )
    try:
        yield process
    finally:
        # No graceful shutdown or checkpoint handler can hide a lost write.
        process.kill()
        process.wait(timeout=5)


def submit(client, key, scenario="standard"):
    response = client.post("/v1/jobs", json={"request_key": key, "scenario": scenario})
    assert response.status_code in (200, 202), response.text
    return response.json()["job_id"]


def snapshot(client, job_id):
    return client.get(f"/v1/jobs/{job_id}").raise_for_status().json()


def wait_for(client, process, job_id, ready):
    deadline = time.monotonic() + 30
    while True:
        job = snapshot(client, job_id)
        if ready(job):
            return job
        assert process.poll() is None, f"Worker exited with code {process.returncode}"
        assert time.monotonic() < deadline, f"Timed out at {job['state']} #{job['last_sequence']}"
        time.sleep(0.025)


def assert_single_result(client, job):
    assert sorted(item["kind"] for item in job["artifacts"]) == ["brief", "draft"]
    payloads = {}
    for item in job["artifacts"]:
        response = client.get(f"/v1/artifacts/{item['artifact_id']}")
        payloads[item["kind"]] = response.raise_for_status().json()
    assert payloads["brief"]["job_id"] == payloads["draft"]["job_id"] == job["job_id"]
    assert payloads["brief"]["meeting"]["event_id"] == "northwind"
    assert payloads["draft"]["kind"] == "private"
    assert "message_id" not in payloads["draft"]


def replay(client, job_id, cursor):
    response = client.get(f"/v1/jobs/{job_id}/events", headers={"Last-Event-ID": str(cursor)})
    response.raise_for_status()
    assert response.headers["content-type"].startswith("text/event-stream")
    events = []
    for frame in response.text.replace("\r\n", "\n").split("\n\n"):
        fields = dict(line.split(":", 1) for line in frame.splitlines() if ":" in line)
        if "data" in fields:
            event = json.loads(fields["data"])
            assert int(fields["id"]) == event["sequence"]
            assert event["job_id"] == job_id
            events.append(event)
    return events


def test_t01_simultaneous_retries_produce_one_job_and_one_draft(service):
    database_url, open_client = service
    barrier = Barrier(2)

    def retry(client):
        barrier.wait(timeout=5)
        return submit(client, "same-request")

    with open_client() as first, open_client() as second:
        with ThreadPoolExecutor(max_workers=2) as pool:
            job_id, duplicate = pool.map(retry, (first, second))
        assert job_id == duplicate
        with worker(database_url) as process:
            job = wait_for(first, process, job_id, lambda j: j["state"] == "completed")
        items = second.get("/v1/jobs").raise_for_status().json()["items"]
        assert [item["job_id"] for item in items] == [job_id]
        assert_single_result(second, job)


def test_t05_replay_after_crash_and_fresh_api_session(service):
    database_url, open_client = service
    with open_client() as client:
        job_id = submit(client, "interrupted")
        with client.stream("GET", f"/v1/jobs/{job_id}/events") as response:
            response.raise_for_status()
            live = (
                json.loads(line[6:]) for line in response.iter_lines() if line.startswith("data: ")
            )
            first = next(live)
            assert first["type"] == "queued"
            with worker(database_url, delay=0.5) as process:
                second = next(live)
                assert second["type"] == "step_started"
                cursor = second["sequence"]
                assert process.poll() is None
            assert process.returncode != 0
        assert 2 <= cursor <= snapshot(client, job_id)["last_sequence"] < 6

    with open_client() as reopened, worker(database_url) as restarted:
        job = wait_for(reopened, restarted, job_id, lambda j: j["state"] == "completed")
        assert job["last_sequence"] == 6
        events = replay(reopened, job_id, 0)
        assert [event["sequence"] for event in events] == [1, 2, 3, 4, 5, 6]
        assert events[:2] == [first, second]
        assert events[-1]["type"] == "completed"
        assert replay(reopened, job_id, cursor) == events[cursor:]
        assert_single_result(reopened, job)


def stop(client, job_id, version):
    return client.post(
        f"/v1/jobs/{job_id}/commands",
        json={"command": "stop", "command_key": "stop-on-reconnect", "expected_version": version},
    )


def test_t07_stop_before_pickup_survives_reconnect(service):
    database_url, open_client = service
    with open_client() as client:
        job_id = submit(client, "offline")
        queued = snapshot(client, job_id)
        assert queued["state"] == "queued"

    with open_client() as reopened:
        response = stop(reopened, job_id, queued["version"])
        assert response.status_code == 200
        stopped = response.json()
        assert stopped["state"] == "stopped"
        # Prove that the worker actually had an opportunity to process queued work.
        witness = submit(reopened, "later-job")
        with worker(database_url) as process:
            wait_for(reopened, process, witness, lambda j: j["state"] == "completed")
        final = snapshot(reopened, job_id)
        assert final["state"] == "stopped"
        assert final["last_sequence"] == stopped["last_sequence"]
        assert final["artifacts"] == []
        assert replay(reopened, job_id, stopped["last_sequence"]) == []


def test_t07_old_stop_cannot_cancel_replacement_revision(service):
    database_url, open_client = service
    with open_client() as client:
        job_id = submit(client, "redirect", scenario="changed-intent")
        with worker(database_url, delay=0.4) as process:
            wait_for(client, process, job_id, lambda j: j["version"] == 2)
            assert stop(client, job_id, 1).status_code == 409
            completed = wait_for(client, process, job_id, lambda j: j["state"] == "completed")
        assert completed["version"] == 2
