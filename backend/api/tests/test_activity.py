import asyncio
import multiprocessing
import socket
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from src.api import create_app

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def local_client(app, host):
    return AsyncClient(
        transport=ASGITransport(app=app, client=(host, 50000)),
        base_url="http://127.0.0.1",
        headers={"Authorization": "Bearer one"},
    )


ROOT = "/v1/activity"
SESSIONS = {"one": ("u", "w"), "other": ("u", "other")}
SAFE = {
    "context": "browser",
    "private": False,
    "banking": False,
    "password_manager": False,
    "drm": False,
    "afk": False,
}


@pytest.fixture
async def tracker(tmp_path, monkeypatch):
    def deny(*args):
        pytest.fail("unexpected network call")

    for method in ("connect", "connect_ex", "sendto"):
        monkeypatch.setattr(socket.socket, method, deny)
    monkeypatch.setattr(socket, "getaddrinfo", deny)
    url = f"sqlite:///{tmp_path}/local.db"
    app = create_app(url, sessions=SESSIONS)
    async with local_client(app, "127.0.0.1") as client:
        client.app = app
        yield client
    app.state.db.engine.dispose()


async def test_default_off(tracker):
    state = (await tracker.get(ROOT)).json()
    assert state == {
        "enabled": False,
        "paused": False,
        "labels": False,
        "generation": None,
        "kill_switch": False,
        "preserves_pause_on_delete": True,
    }
    assert ((await tracker.get(ROOT + "/intervals")).json()) == []


async def set_state(client, **changes):
    changes["generation"] = ((await client.get(ROOT)).json())["generation"]
    response = await client.patch(ROOT, json=changes)
    assert response.status_code == 200
    return response.json()["generation"]


@pytest.fixture
def clock(monkeypatch):
    from src import activity

    now = [int(datetime(2026, 2, 1, 12).timestamp())]
    monkeypatch.setattr(activity, "now_seconds", lambda: now[0])
    return now


async def record(client, clock, generation, **values):
    start = clock[0]
    clock[0] += 60
    return await client.post(
        ROOT + "/intervals", json={**SAFE, "generation": generation, "start": start, **values}
    )


async def test_pauses_before_labels(tracker, clock, monkeypatch):
    from src import activity

    monkeypatch.setattr(
        activity, "safe_label", lambda *_: pytest.fail("derived label during pause")
    )
    gen = await set_state(tracker, enabled=True, labels=True)
    for case in [
        {"private": True},
        {"drm": True},
        {"banking": True},
        {"password_manager": True},
        {"context": "unknown"},
        {"context": "unlisted"},
        {"private": None},
        {"drm": True, "afk": True},
    ]:
        assert (await record(tracker, clock, gen, domain="github.com", **case)).json() == {
            "recorded": False
        }
    for change in [{"paused": True}, {"enabled": False, "paused": False}]:
        gen = await set_state(tracker, **change)
        assert (await record(tracker, clock, gen)).json() == {"recorded": False}
    assert ((await tracker.get(ROOT + "/intervals")).json()) == []


async def test_labels_and_recaps(tracker, clock, tmp_path, caplog):
    from src.db import Database
    from src.worker import recap_due

    db = tracker.app.state.db
    gen = await set_state(tracker, enabled=True)
    assert (await record(tracker, clock, gen, domain="github.com")).json() == {"recorded": True}
    gen = await set_state(tracker, labels=True)
    for fields in [
        {"domain": "canary.github.com"},
        {"domain": "github.com/canary?q=canary"},
        {"domain": "github.com.canary"},
        {"context": "editor", "project": "Pebble"},
        {"context": "editor", "project": "canary"},
        {"afk": True, "domain": "youtube.com"},
    ]:
        assert (await record(tracker, clock, gen, **fields)).json() == {"recorded": True}
    assert (
        await record(tracker, clock, gen, title="canary", url="https://canary/")
    ).status_code == 422
    gen = await set_state(tracker, labels=False)
    await record(tracker, clock, gen, domain="github.com")
    rows = (await tracker.get(ROOT + "/intervals")).json()
    assert [r["label"] for r in rows] == [
        None,
        "github.com",
        None,
        None,
        "Pebble",
        None,
        None,
        None,
    ]
    assert rows[-2]["kind"] == "afk"
    assert (
        (await tracker.get(ROOT + "/intervals", headers={"Authorization": "Bearer other"})).json()
    ) == []
    recap_due(db)
    assert ((await tracker.get(ROOT + "/recaps")).json()) == []
    clock[0] += 86400
    recap_due(db)
    db.engine.dispose()
    reopened = Database(str(db.engine.url))
    recap_due(reopened)
    reopened.engine.dispose()
    assert not ((await tracker.get(ROOT)).json())["labels"]
    recaps = (await tracker.get(ROOT + "/recaps")).json()
    assert len(recaps) == 1 and recaps[0]["active_minutes"] == 7 and recaps[0]["afk_minutes"] == 1
    assert recaps[0]["suggestion"]
    assert "canary" not in str(recaps) + caplog.text
    for file in tmp_path.glob("local.db*"):
        assert b"canary" not in file.read_bytes()
    assert (await tracker.delete(ROOT)).status_code == 204
    db.engine.dispose()
    reopened = Database(str(db.engine.url))
    recap_due(reopened)
    reopened.engine.dispose()
    assert ((await tracker.get(ROOT + "/recaps")).json()) == []
    assert ((await tracker.get(ROOT + "/intervals")).json()) == []
    fresh = await set_state(tracker, enabled=True)
    assert (await record(tracker, clock, gen)).json() == {"recorded": False}
    assert (await record(tracker, clock, fresh, afk=True)).json()["recorded"]
    clock[0] += 86400
    recap_due(db)
    (later,) = (await tracker.get(ROOT + "/recaps")).json()
    assert later["active_minutes"] == 0 and later["afk_minutes"] == 1


async def test_kill_switch(tracker, clock, monkeypatch):
    from src.worker import recap_due

    gen = await set_state(tracker, enabled=True)
    await record(tracker, clock, gen)
    monkeypatch.setenv("PEBBLE_KILL_SWITCH", "1")
    for path in (ROOT, "/api/activity/consent"):
        assert (await tracker.get(path)).json()["kill_switch"] is True
    assert (await tracker.patch(ROOT, json={"paused": True})).json()["kill_switch"] is True
    assert (await tracker.patch(ROOT, json={"enabled": False, "paused": False})).status_code == 503
    assert (await record(tracker, clock, gen)).status_code == 503
    assert (await tracker.patch(ROOT, json={"labels": True})).status_code == 503
    await set_state(tracker, paused=True)
    clock[0] += 86400
    recap_due(tracker.app.state.db)
    assert ((await tracker.get(ROOT + "/recaps")).json()) == []
    assert (await tracker.delete(ROOT)).status_code == 204


async def test_midnight_pause_and_replay(tracker, clock):
    from src.worker import recap_due

    db = tracker.app.state.db
    clock[0] = int(datetime(2026, 2, 1, 23, 59).timestamp())
    gen = await set_state(tracker, enabled=True)
    assert (await record(tracker, clock, gen, afk=True)).json()["recorded"]
    clock[0] -= 60
    assert not (await record(tracker, clock, gen)).json()["recorded"]
    recap_due(db)
    assert ((await tracker.get(ROOT + "/recaps")).json()) == []
    await set_state(tracker, paused=True)
    clock[0] += 60
    recap_due(db)
    assert ((await tracker.get(ROOT + "/recaps")).json()) == []
    await set_state(tracker, paused=False)
    recap_due(db)
    (recap,) = (await tracker.get(ROOT + "/recaps")).json()
    assert recap["active_minutes"] == 0 and recap["afk_minutes"] == 1
    assert recap["day"] == "2026-02-01"


async def test_missing_signals_and_owner_isolation(tracker, clock):
    assert (await tracker.get(ROOT, headers={"Authorization": ""})).status_code == 401
    gen = await set_state(tracker, enabled=True, labels=True)
    clock[0] += 60
    payload = {**SAFE, "generation": gen, "start": clock[0] - 60}
    del payload["drm"]
    assert ((await tracker.post(ROOT + "/intervals", json=payload)).json()) == {"recorded": False}
    assert (await record(tracker, clock, gen, domain="www.youtube.com")).json()["recorded"]
    assert (
        await tracker.delete(ROOT, headers={"Authorization": "Bearer other"})
    ).status_code == 204
    assert ((await tracker.get(ROOT + "/intervals")).json())[0]["label"] == "youtube.com"


async def test_remote_peer_and_stale_consent(tracker, clock):
    async with local_client(tracker.app, "192.0.2.1") as remote:
        assert (await remote.get(ROOT)).status_code == 403
        assert (await remote.patch(ROOT, json={"enabled": True})).status_code == 403
    gen = await set_state(tracker, enabled=True)
    await set_state(tracker, paused=True)
    assert (await tracker.patch(ROOT, json={"paused": False, "generation": gen})).status_code == 409
    assert (await tracker.delete(ROOT)).status_code == 204
    assert (await tracker.patch(ROOT, json={"enabled": True})).status_code == 409
    assert not ((await tracker.get(ROOT)).json())["enabled"]
    assert (await set_state(tracker, enabled=True)) != gen


async def test_rolling_summary_windows_and_workspace_isolation(tracker, clock):
    short = "/api/activity/12h-summary"
    long = "/api/activity/24h-summary"
    assert (await tracker.get(short, headers={"Authorization": ""})).status_code == 401
    assert (await tracker.get("/api/activity/consent")).json()["enabled"] is False
    assert (await tracker.get(long)).json()["total_active_seconds"] == 0
    gen = await set_state(tracker, enabled=True)
    assert (await record(tracker, clock, gen)).json()["recorded"]
    clock[0] += 12 * 3600
    assert (await record(tracker, clock, gen, afk=True)).json()["recorded"]
    recent = (await tracker.get(short)).json()
    assert recent["category_usage"] == []
    assert recent["total_active_seconds"] == 0 and recent["total_idle_seconds"] == 60
    day = (await tracker.get(long)).json()
    assert day["total_active_seconds"] == day["total_idle_seconds"] == 60
    assert day["category_usage"] == [{"category": "browser", "seconds": 60}]
    assert "app_usage" not in day
    assert day["focus_time_seconds"] is None and day["meeting_count"] is None
    other = (await tracker.get(long, headers={"Authorization": "Bearer other"})).json()
    assert other["category_usage"] == []
    assert other["total_active_seconds"] == other["total_idle_seconds"] == 0


def test_no_unscoped_activity_writer():
    from src import db

    assert not hasattr(db, "ActivityDB")
    assert not (Path(db.__file__).parents[1] / "init_db.py").exists()
    assert "activity_events" not in db.Base.metadata.tables


@pytest.mark.parametrize("hours", [12, 24])
async def test_summary_groups_categories_without_labels(tracker, clock, hours):
    generation = await set_state(tracker, enabled=True, labels=True)
    for context in ("editor", "browser", "editor"):
        result = await record(
            tracker, clock, generation, context=context, project="Pebble", domain="github.com"
        )
        assert result.json()["recorded"]
    response = await tracker.get(f"/api/activity/{hours}h-summary")
    assert response.json()["category_usage"] == [
        {"category": "browser", "seconds": 60},
        {"category": "editor", "seconds": 120},
    ]
    assert "github.com" not in response.text and "Pebble" not in response.text


async def test_delete_preserves_pause_across_restart(tracker, clock):
    gen = await set_state(tracker, enabled=True, labels=True)
    assert (await record(tracker, clock, gen)).json()["recorded"]
    paused = await set_state(tracker, paused=True)
    assert (await tracker.delete(ROOT)).status_code == 204
    db = tracker.app.state.db
    db.engine.dispose()
    app = create_app(str(db.engine.url), sessions=SESSIONS)
    async with local_client(app, "127.0.0.1") as client:
        state = (await client.get(ROOT)).json()
        assert state["paused"] and not state["enabled"] and not state["labels"]
        assert state["generation"] not in (gen, paused, None)
        assert (await client.get(ROOT + "/intervals")).json() == []
        assert (await client.post("/v1/playbooks/recordings")).status_code == 403
        assert (await client.post("/v1/voice/enable")).status_code == 409
        stale = {"enabled": False, "paused": False, "generation": paused}
        assert (await client.patch(ROOT, json=stale)).status_code == 409
        await set_state(client, paused=False)
        assert (await client.post("/v1/playbooks/recordings")).status_code == 201
    app.state.db.engine.dispose()


async def check_activity_totals(client, seconds):
    for hours in (12, 24):
        response = await client.get(f"/api/activity/{hours}h-summary")
        summary = response.raise_for_status().json()
        assert summary["total_active_seconds"] == summary["total_idle_seconds"] == seconds
        assert summary["idle_time_seconds"] == seconds
        assert summary["category_usage"] == (
            [{"category": "browser", "seconds": seconds}] if seconds else []
        )


def verify_activity_restart(url, now, stale_generation):
    """A new interpreter has no access to the old app or its connection pool."""
    from sqlalchemy import select

    from src import activity
    from src.db import Interval, Recap

    async def reconnect(app):
        db = app.state.db
        activity.recap_due(db)
        with db.read() as session:
            assert session.scalars(select(Interval.workspace_id)).all() == ["other"]
            assert session.scalars(select(Recap.workspace_id)).all() == ["other"]
        async with local_client(app, "127.0.0.1") as client:
            client.headers["Authorization"] = "Bearer reconnected"
            state = (await client.get(ROOT)).json()
            assert state["paused"] and not state["enabled"] and not state["labels"]
            assert state["generation"] not in (stale_generation, None)
            stale = {"generation": stale_generation, "paused": False, "enabled": True}
            assert (await client.patch(ROOT, json=stale)).status_code == 409
            await check_activity_totals(client, 0)
            await set_state(client, enabled=True, paused=False)
            patch.setattr(activity, "now_seconds", lambda: now + 60)
            sample = {**SAFE, "generation": stale_generation, "start": now}
            assert (await client.post(ROOT + "/intervals", json=sample)).json() == {
                "recorded": False
            }
            activity.recap_due(db)
            for path in ("/intervals", "/recaps"):
                assert (await client.get(ROOT + path)).json() == []
            await check_activity_totals(client, 0)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(activity, "now_seconds", lambda: now)
        app = create_app(url, sessions={"reconnected": ("u", "w")})
        try:
            asyncio.run(reconnect(app))
        finally:
            app.state.db.engine.dispose()


async def test_activity_delete_survives_process_restart_and_reconnect(tracker, clock, monkeypatch):
    from sqlalchemy import select

    from src.db import Interval, Recap
    from src.worker import recap_due

    # Keep the previous local day inside both windows and rule out automatic expiry.
    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "0")
    clock[0] = int(datetime(2026, 2, 1, 23, 54).timestamp())
    db = tracker.app.state.db
    gen = await set_state(tracker, enabled=True, labels=True)
    for idle in (False, True):
        assert (await record(tracker, clock, gen, afk=idle)).json()["recorded"]
    async with local_client(tracker.app, "127.0.0.1") as other:
        other.headers["Authorization"] = "Bearer other"
        witness = await set_state(other, enabled=True)
        assert (await record(other, clock, witness)).json()["recorded"]
    clock[0] += 300
    recap_due(db)
    paused = await set_state(tracker, paused=True)
    for auth in ("", "Bearer invalid"):
        assert (await tracker.delete(ROOT, headers={"Authorization": auth})).status_code == 401
    async with local_client(tracker.app, "192.0.2.1") as remote:
        assert (await remote.delete(ROOT)).status_code == 403
    with db.read() as session:
        assert session.connection().exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
        assert sorted(session.scalars(select(Interval.workspace_id))) == ["other", "w", "w"]
        assert sorted(session.scalars(select(Recap.workspace_id))) == ["other", "w"]
    await check_activity_totals(tracker, 60)
    assert (await tracker.delete(ROOT)).status_code == 204
    await check_activity_totals(tracker, 0)
    db.engine.dispose()
    with ProcessPoolExecutor(
        max_workers=1, mp_context=multiprocessing.get_context("spawn")
    ) as pool:
        pool.submit(verify_activity_restart, str(db.engine.url), clock[0], paused).result(
            timeout=30
        )


async def test_retention_preserves_boundary_and_purges_while_blocked(tracker, clock, monkeypatch):
    from sqlalchemy import select

    from src.activity import recap_due
    from src.db import Interval, Recap

    monkeypatch.delenv("PEBBLE_ACTIVITY_RETENTION_DAYS", raising=False)
    db = tracker.app.state.db
    gen = await set_state(tracker, enabled=True)
    assert (await record(tracker, clock, gen)).json()["recorded"]
    clock[0] += 86400
    recap_due(db)
    assert (await record(tracker, clock, gen)).json()["recorded"]
    assert len((await tracker.get(ROOT + "/recaps")).json()) == 1
    await set_state(tracker, paused=True)
    clock[0] += 86400
    monkeypatch.setenv("PEBBLE_KILL_SWITCH", "1")
    recap_due(db)
    assert len((await tracker.get(ROOT + "/recaps")).json()) == 1
    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "1")
    # Expired records are hidden even if the worker is offline.
    assert (await tracker.get(ROOT + "/recaps")).json() == []
    assert [r["day"] for r in (await tracker.get(ROOT + "/intervals")).json()] == ["2026-02-02"]
    recap_due(db)
    with db.read() as session:
        assert session.scalar(select(Recap)) is None
        assert session.scalars(select(Interval.day)).all() == ["2026-02-02"]
    assert (await tracker.get(ROOT)).json()["paused"]
    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "30")
    assert (await tracker.get(ROOT + "/recaps")).json() == []


def test_invalid_retention_values_are_rejected(monkeypatch):
    from src import limits

    for bad in ("abc", "-1", "3651", "1.5", ""):
        monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", bad)
        with pytest.raises(RuntimeError, match="Invalid PEBBLE_ACTIVITY_RETENTION_DAYS"):
            limits.bound("PEBBLE_ACTIVITY_RETENTION_DAYS")
    # Unset or 0 is valid; default is 30 days.
    monkeypatch.delenv("PEBBLE_ACTIVITY_RETENTION_DAYS", raising=False)
    assert limits.bound("PEBBLE_ACTIVITY_RETENTION_DAYS") == 30
    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "0")
    assert limits.bound("PEBBLE_ACTIVITY_RETENTION_DAYS") == 0
    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "3650")
    assert limits.bound("PEBBLE_ACTIVITY_RETENTION_DAYS") == 3650


def test_validate_limits_catches_bad_retention_at_startup(monkeypatch):
    from src import limits

    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "not-a-number")
    with pytest.raises(RuntimeError):
        limits.validate_limits()


async def test_retention_preserves_non_expired_activity(tracker, clock, monkeypatch):
    from src.worker import recap_due

    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "1")
    db = tracker.app.state.db
    gen = await set_state(tracker, enabled=True)
    # Record on day 1 (2026-02-01).
    assert (await record(tracker, clock, gen)).json()["recorded"]
    # Advance to day 2 (2026-02-02) and record again.
    clock[0] += 86400
    assert (await record(tracker, clock, gen)).json()["recorded"]
    # Cutoff = today - 1 day = 2026-02-01. Both days are kept.
    recap_due(db)
    days = [r["day"] for r in (await tracker.get(ROOT + "/intervals")).json()]
    assert days == ["2026-02-01", "2026-02-02"]
    # Advance to day 3. Day 1 is now expired; day 2 must be preserved.
    clock[0] += 86400
    recap_due(db)
    days = [r["day"] for r in (await tracker.get(ROOT + "/intervals")).json()]
    assert "2026-02-01" not in days
    assert "2026-02-02" in days
    # Non-expired recap for day 2 is preserved.
    recaps = (await tracker.get(ROOT + "/recaps")).json()
    assert [r["day"] for r in recaps] == ["2026-02-02"]


async def test_retention_purge_survives_database_restart(tracker, clock, monkeypatch):
    from sqlalchemy import select

    from src.db import Database, Interval, Recap
    from src.worker import recap_due

    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "1")
    db = tracker.app.state.db
    gen = await set_state(tracker, enabled=True)
    # Record on day 1 (2026-02-01).
    assert (await record(tracker, clock, gen)).json()["recorded"]  # 2026-02-01
    # Advance to day 3 (2026-02-03). Cutoff = day 2. Day 1 < day 2, gets purged.
    clock[0] += 86400 * 2
    recap_due(db)
    with db.read() as session:
        # Day 1 expired and purged.
        assert session.scalars(select(Interval.day)).all() == []
        assert session.scalar(select(Recap)) is None
    # Simulate a worker/API restart: reopen with retention disabled.
    db.engine.dispose()
    reopened = Database(str(db.engine.url))
    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "0")
    recap_due(reopened)
    with reopened.read() as session:
        # Expired day 1 stayed absent; no new rows created.
        assert session.scalars(select(Interval.day)).all() == []
        assert session.scalar(select(Recap)) is None
    reopened.engine.dispose()


async def test_retention_cutoff_is_identical_for_api_and_worker(tracker, clock, monkeypatch):
    from datetime import datetime

    from sqlalchemy import select

    from src.db import Interval
    from src.worker import recap_due

    monkeypatch.setenv("PEBBLE_ACTIVITY_RETENTION_DAYS", "10")
    db = tracker.app.state.db

    # Enable tracking at day 1 noon.
    clock[0] = int(datetime(2026, 2, 1, 12).timestamp())
    gen = await set_state(tracker, enabled=True)

    # Record on day 1 (within 10-day window when today is day 11).
    clock[0] = int(datetime(2026, 2, 1, 12).timestamp())
    assert (await record(tracker, clock, gen)).json()["recorded"]  # 2026-02-01

    # Record on day 11 (today).
    clock[0] = int(datetime(2026, 2, 11, 12).timestamp())
    assert (await record(tracker, clock, gen)).json()["recorded"]  # 2026-02-11

    # API read filter: cutoff = day 11 - 10 = day 1. Day >= day 1 shown.
    clock[0] = int(datetime(2026, 2, 11, 12).timestamp())
    intervals = (await tracker.get(ROOT + "/intervals")).json()
    days = [r["day"] for r in intervals]
    assert "2026-02-01" in days
    assert "2026-02-11" in days

    # Worker maintenance: delete where day < cutoff = day < day 1. Nothing deleted.
    recap_due(db)
    with db.read() as session:
        days = session.scalars(select(Interval.day)).all()
        assert "2026-02-01" in days
        assert "2026-02-11" in days

    # Advance to day 12. cutoff = day 2. Day 1 < day 2, gets purged.
    clock[0] = int(datetime(2026, 2, 12, 12).timestamp())
    recap_due(db)

    # API should no longer show day 1.
    clock[0] = int(datetime(2026, 2, 12, 12).timestamp())
    intervals = (await tracker.get(ROOT + "/intervals")).json()
    days = [r["day"] for r in intervals]
    assert "2026-02-01" not in days
    assert "2026-02-11" in days

    # DB should also not have day 1.
    with db.read() as session:
        days = session.scalars(select(Interval.day)).all()
        assert "2026-02-01" not in days
        assert "2026-02-11" in days
