from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from src.api import create_app
from src.db import Dispatch, Job

pytestmark = pytest.mark.anyio
ROOT = "/v1/playbooks"
TEACH = ROOT + "/recordings"
SAFE = {
    "context": "editor",
    "private": False,
    "banking": False,
    "password_manager": False,
    "drm": False,
}
TARGET = {
    "app_id": "Example.Editor",
    "control_type": "Edit",
    "automation_id": "queryBox",
    "name_path": ["Toolbar", "Search"],
    "is_password": False,
    "protected": False,
}
STEP = {"target": TARGET, "action": "set_value", "slot": {"name": "query", "type": "string"}}
OTHER = {"Authorization": "Bearer other"}


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
def scene(tmp_path):
    window = SimpleNamespace(position=(1, 2), controls=[TARGET], observed=[])

    def snapshot(owner):
        assert owner.workspace_id == "w"
        window.observed.append(window.position)
        return window.controls

    window.adapter = Mock(side_effect=snapshot)

    def client(host="127.0.0.1"):
        app = create_app(
            f"sqlite:///{tmp_path}/books.db",
            sessions={"one": ("u", "w"), "other": ("u", "w2")},
            uia_snapshot=window.adapter,
        )
        window.db = app.state.db
        return AsyncClient(
            transport=ASGITransport(app=app, client=(host, 1)),
            base_url="http://127.0.0.1",
            headers={"Authorization": "Bearer one"},
        )

    window.client = client
    return window


async def start(c):
    r = await c.post(TEACH)
    assert r.status_code == 201
    return TEACH + "/" + r.json()["recording_id"]


async def compile_book(c):
    session = await start(c)
    assert (
        await c.post(session + "/steps", json={"privacy": SAFE, "step": STEP})
    ).status_code == 200
    r = await c.post(session + "/stop", json={"name": "Local canary"})
    assert r.status_code == 201
    assert (await c.get(TEACH)).json() == {"state": "idle"}
    return ROOT + "/" + r.json()["playbook_id"]


async def test_compile_edit_restart_dry_run_delete(scene, caplog):
    async with scene.client() as c:
        assert (await c.get(TEACH)).json() == {"state": "idle"}
        path = await compile_book(c)
        assert (await c.get(path, headers=OTHER)).status_code == 404
        assert (await c.get(ROOT, headers=OTHER)).json() == []
        assert (await c.delete(path + "/versions/1", headers=OTHER)).status_code == 404
        edit = {"expected_version": 1, "name": "Edited", "steps": [STEP]}
        updated = (await c.patch(path, json=edit)).json()
        assert updated["version"] == 2
        assert (await c.patch(path, json=edit)).status_code == 409
        assert (
            await c.patch(path, json={**edit, "expected_version": 2, "steps": [{**STEP, "x": 42}]})
        ).status_code == 422
    scene.db.engine.dispose()
    async with scene.client() as c:
        assert (await c.get(path)).json() == updated

        async def preview():
            return (
                await c.post(
                    path + "/dry-run", json={"expected_version": 2, "bindings": {"query": "Sample"}}
                )
            ).json()

        before = await preview()
        scene.position = (999, 700)
        assert await preview() == before
        assert scene.observed == [(1, 2), (999, 700)]
        assert before["state"] == "ready"
        assert before["steps"] == [
            {"step": STEP, "resolution": "resolved", "requires_approval": True}
        ]
        for nodes, reason in [
            ([], "missing"),
            ([TARGET, TARGET], "ambiguous"),
            ([{**TARGET, "protected": True}], "missing"),
        ]:
            scene.controls = nodes
            result = await preview()
            assert result["state"] == "needs_review"
            assert result["steps"][0]["resolution"] == reason
        assert all(call[0] == "" for call in scene.adapter.mock_calls)
        with scene.db.read() as ledger:
            assert ledger.scalar(select(Job)) is None
            assert ledger.scalar(select(Dispatch)) is None
        assert (await c.delete(path + "/versions/2")).status_code == 204
    scene.db.engine.dispose()
    async with scene.client() as c:
        assert (await c.get(path)).status_code == 404
        assert (await c.get(ROOT)).json() == []
    assert "Local canary" not in caplog.text
    assert "playbook.compile" in caplog.text


async def test_privacy_and_cancel(scene):
    async with scene.client() as c:
        path = await start(c)

        async def ingest(privacy=SAFE, step=STEP):
            return (
                await c.post(path + "/steps", json={"privacy": privacy, "step": step})
            ).status_code

        for flag in ("password_manager", "drm", "private", "banking"):
            assert await ingest({**SAFE, flag: True}) == 403
        assert await ingest({**SAFE, "context": "unknown"}) == 403
        assert await ingest({**SAFE, "private": None}) == 403
        for target in [
            {"x": 1, "y": 2},
            {**TARGET, "is_password": True},
            {**TARGET, "protected": True},
        ]:
            assert await ingest(step={**STEP, "target": target}) == 422
        assert await ingest(step={**STEP, "value": "secret"}) == 422
        assert await ingest(step={"action": "toggle", "target": TARGET}) == 422
        assert (await c.post(path + "/stop", json={"name": "Empty"})).status_code == 422
        assert (await c.delete(path, headers=OTHER)).status_code == 404
        await c.patch("/v1/activity", json={"paused": True})
        assert await ingest() == 403
        assert (await c.get(TEACH)).json() == {"state": "idle"}
        assert (await c.post(TEACH)).status_code == 403
        assert (await c.delete(path)).status_code == 204
        assert (await c.get(ROOT)).json() == []


async def test_switch_and_loopback(scene, monkeypatch):
    async with scene.client("192.0.2.10") as remote:
        assert (await remote.post(TEACH)).status_code == 403
    async with scene.client() as c:
        path = await compile_book(c)
        session = await start(c)
        monkeypatch.setenv("PEBBLE_KILL_SWITCH", "1")
        assert (await c.post(TEACH)).status_code == 503
        assert (
            await c.post(session + "/steps", json={"privacy": SAFE, "step": STEP})
        ).status_code == 503
        assert (
            await c.post(
                path + "/dry-run", json={"expected_version": 1, "bindings": {"query": "Sample"}}
            )
        ).status_code == 503
        assert (await c.delete(session)).status_code == 204
        assert (await c.delete(path + "/versions/1")).status_code == 204


async def test_invalid_or_incomplete_snapshot_never_resolves(scene):
    async with scene.client() as c:
        path = await compile_book(c)
        for unsafe in ({**TARGET, "is_password": True}, {**TARGET, "protected": None}):
            scene.controls = [TARGET, unsafe]
            result = (
                await c.post(
                    path + "/dry-run", json={"expected_version": 1, "bindings": {"query": "Sample"}}
                )
            ).json()
            assert result["state"] == "needs_review"


async def test_slot_conflicts_stale_replay_and_redaction(scene, caplog):
    async with scene.client() as c:
        session = await start(c)
        body = {"step": STEP, "privacy": SAFE}
        assert (await c.post(session + "/steps", json=body, headers=OTHER)).status_code == 404
        assert (await c.post(session + "/steps", json=body)).status_code == 200
        blocked = {**STEP, "value": "canary-private-value"}
        failure = await c.post(session + "/steps", json={**body, "step": blocked})
        assert failure.status_code == 422
        assert "canary-private-value" not in caplog.text + failure.text
        await c.patch("/v1/activity", json={"paused": True})
        generation = (await c.get("/v1/activity")).json()["generation"]
        await c.patch("/v1/activity", json={"paused": False, "generation": generation})
        assert (await c.post(session + "/stop", json={"name": "Late"})).status_code == 409
        assert (await c.delete(session)).status_code == 204
        path = await compile_book(c)
        conflict = {**STEP, "slot": {"name": "query", "type": "boolean"}}
        assert (
            await c.patch(
                path, json={"expected_version": 1, "name": "Edit", "steps": [STEP, conflict]}
            )
        ).status_code == 422
        assert (
            await c.post(
                path + "/dry-run", json={"expected_version": 2, "bindings": {"query": "Sample"}}
            )
        ).status_code == 409
        assert (await c.get(path)).json()["version"] == 1


async def test_no_partial_tree_or_snapshot_errors(scene, caplog):
    async with scene.client() as c:
        path = await compile_book(c)
        scene.controls = [TARGET] + [{**TARGET, "app_id": "Other"}] * 4096 + [TARGET]
        for error in (False, True):
            if error:
                scene.adapter.side_effect = RuntimeError("private-snapshot-canary")
            result = await c.post(
                path + "/dry-run", json={"expected_version": 1, "bindings": {"query": "Sample"}}
            )
            assert result.json()["state"] == "needs_review"
            assert "private-snapshot-canary" not in result.text + caplog.text


async def test_multiple_steps_and_volatile_session(scene):
    async with scene.client() as c:
        path = await compile_book(c)
        button = {
            **TARGET,
            "control_type": "Button",
            "automation_id": "save",
            "name_path": ["Save"],
        }
        steps = [STEP, {"target": button, "action": "invoke"}]
        edit = {"name": "Review changes", "expected_version": 1, "steps": steps}
        assert (await c.patch(path, json=edit)).status_code == 200
        result = (
            await c.post(
                path + "/dry-run", json={"expected_version": 2, "bindings": {"query": "Sample"}}
            )
        ).json()
        assert [item["resolution"] for item in result["steps"]] == ["resolved", "missing"]
        assert all(item["requires_approval"] for item in result["steps"])
        session = await start(c)
        assert (
            await c.post(session + "/steps", json={"step": STEP, "privacy": SAFE})
        ).status_code == 200
    scene.db.engine.dispose()
    async with scene.client() as c:
        assert (await c.get(TEACH)).json() == {"state": "idle"}
        assert (await c.post(session + "/stop", json={"name": "Stale"})).status_code == 404
        assert (await c.get(path)).json()["steps"] == steps


async def test_delete_requires_current_owned_version(scene):
    async with scene.client() as c:
        path = await compile_book(c)
        assert (await c.delete(path)).status_code == 405
        for version in ["true", "01", "0", "-1", "1.5"]:
            result = await c.delete(path + "/versions/" + version)
            assert result.status_code == 422
        revision = {"expected_version": 1}
        assert (
            await c.patch(path, json={**revision, "name": "New", "steps": [STEP]})
        ).status_code == 200
        assert (await c.delete(path + "/versions/1", headers=OTHER)).status_code == 404
        assert (await c.delete(path + "/versions/1")).status_code == 409
        assert (await c.get(path)).json()["version"] == 2
        assert (await c.delete(path + "/versions/2")).status_code == 204
        assert (await c.get(path)).status_code == 404


async def test_preview_binds_each_typed_slot_once_before_snapshot(scene, caplog):
    async with scene.client() as c:
        path = await compile_book(c)
        steps = [
            STEP,
            {**STEP, "slot": {"name": "count", "type": "integer"}},
            {**STEP, "slot": {"name": "enabled", "type": "boolean"}},
            STEP,
        ]
        edit = {"expected_version": 1, "name": "Typed", "steps": steps}
        saved = (await c.patch(path, json=edit)).json()
        inputs = {"query": "private-binding-canary", "count": 0, "enabled": False}
        preview = path + "/dry-run"
        assert (await c.post(preview, json={"expected_version": 2})).status_code == 422
        for bad in [
            {},
            {**inputs, "extra": 2},
            {**inputs, "query": 2},
            {**inputs, "query": "x" * 2001},
            {**inputs, "count": True},
            {**inputs, "count": "2"},
            {**inputs, "count": 1.0},
            {**inputs, "count": 2**53},
            {**inputs, "enabled": 1},
            {**inputs, "enabled": "true"},
            {**inputs, "enabled": None},
            {**inputs, "query": {"raw": 1}},
        ]:
            response = await c.post(preview, json={"expected_version": 2, "bindings": bad})
            assert response.status_code == 422
            assert inputs["query"] not in response.text
        scene.adapter.assert_not_called()
        response = await c.post(preview, json={"expected_version": 2, "bindings": inputs})
        assert response.status_code == 200
        assert [item["step"] for item in response.json()["steps"]] == steps
        assert all(item["requires_approval"] for item in response.json()["steps"])
        assert inputs["query"] not in response.text + caplog.text
        assert (await c.get(path)).json() == saved
        scene.adapter.assert_called_once()
        assert len(scene.adapter.call_args.args) == 1
        with scene.db.read() as ledger:
            assert ledger.scalar(select(Job)) is None
            assert ledger.scalar(select(Dispatch)) is None


async def test_slotless_preview_and_revision_change_during_snapshot(scene):
    from src.db import Playbook

    async with scene.client() as c:
        path = await compile_book(c)
        focus = {"action": "focus", "target": TARGET}
        edit = {"expected_version": 1, "name": "Focus", "steps": [focus]}
        updated = (await c.patch(path, json=edit)).json()
        revision = {"expected_version": 2}
        bad = {**revision, "bindings": {"query": "Sample"}}
        assert (await c.post(path + "/dry-run", json=bad)).status_code == 422
        scene.adapter.assert_not_called()
        assert (await c.post(path + "/dry-run", json=revision)).json()["state"] == "ready"

        def concurrent_edit(owner):
            with scene.db.write() as session:
                row = session.get(Playbook, updated["playbook_id"])
                row.document = {**updated, "version": 3}
            return [TARGET]

        scene.adapter.side_effect = concurrent_edit
        assert (await c.post(path + "/dry-run", json=revision)).status_code == 409
        assert (await c.delete(path + "/versions/2")).status_code == 409
        assert (await c.get(path)).json()["version"] == 3
