"""Explicit, volatile Teach Pebble sessions. No execution or background capture."""

from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from itertools import islice
from threading import Lock

from fastapi import APIRouter, Depends, Path, Request, Response
from pydantic import Field
from sqlalchemy import select

from .activity import permitted, require_loopback
from .contracts import VALIDATORS, validate
from .db import Playbook, Tracking, uid
from .limits import require_enabled
from .protocol import Input, Owner, Problem, conflict, unavailable

Snapshot = Callable[[Owner], Iterable[dict]]


class Privacy(Input):
    context: str
    private: bool | None = None
    banking: bool | None = None
    password_manager: bool | None = None
    drm: bool | None = None


class Capture(Input):
    step: dict
    privacy: Privacy


class Name(Input):
    name: str


class Revision(Input):
    expected_version: int = Field(ge=1, le=9007199254740991)


class DryRun(Revision):
    bindings: dict[str, str | int | bool] = Field(default_factory=dict, max_length=100)


class Edit(Revision):
    name: str
    steps: list[dict] = Field(min_length=1, max_length=100)


@dataclass
class Recording:
    owner: Owner
    generation: str | None
    invalidated: bool = False
    recording_id: str = field(default_factory=uid)
    steps: list[dict] = field(default_factory=list)


def invalid():
    return Problem(422, "Invalid playbook or step.", "Check semantic targets and variable slots.")


def ensure_private(session, owner):
    require_enabled()
    tracking = session.get(Tracking, (owner.user_id, owner.workspace_id))
    if tracking and tracking.paused:
        raise Problem(403, "Privacy Pause is active.", "Resume before teaching or previewing.")
    return tracking.generation if tracking else None


def compile_book(book_id, version, name, steps):
    document = {"playbook_id": book_id, "version": version, "name": name, "steps": steps}
    if not VALIDATORS["Playbook"].is_valid(document):
        raise invalid()
    slot_types(steps)
    return document


def slot_types(steps):
    types = {}
    for step in steps:
        slot = step.get("slot")
        if slot and types.setdefault(slot["name"], slot["type"]) != slot["type"]:
            raise invalid()
    return types


def bind_inputs(document, bindings):
    # Bind the exact revision before inspecting the desktop. Repeated slots
    # share one typed value. Neither the saved document nor UIA gets a value.
    slots = slot_types(document["steps"])
    if bindings.keys() != slots.keys():
        raise invalid()
    types = {"string": str, "integer": int, "boolean": bool}
    for name, kind in slots.items():
        value = bindings[name]
        # bool is a subclass of int in Python. Never coerce one to the other.
        if type(value) is not types[kind]:
            raise invalid()
        if kind == "integer" and abs(value) > 9007199254740991:
            raise invalid()
        if kind == "string" and len(value) > 2000:
            raise invalid()


def owned(session, owner, book_id, version=None):
    row = session.get(Playbook, book_id)
    if not row or (row.user_id, row.workspace_id) != (owner.user_id, owner.workspace_id):
        raise unavailable()
    if version is not None and row.document["version"] != version:
        raise conflict()
    return row


def preview(document, targets):
    # Only the read-only adapter sees native nodes. No snapshot text is echoed.
    fields = ("app_id", "automation_id", "control_type", "name_path")
    steps = []
    state = "ready"
    for step in document["steps"]:
        matches = [
            item
            for item in targets
            if isinstance(item, dict)
            and all(item.get(key) == step["target"][key] for key in fields)
        ]
        if len(matches) > 1:
            resolution = "ambiguous"
        elif not matches or not VALIDATORS["UIATarget"].is_valid(matches[0]):
            resolution = "missing"
        else:
            resolution = "resolved"
        if resolution != "resolved":
            state = "needs_review"
        steps.append({"step": step, "resolution": resolution, "requires_approval": True})
    return validate(
        "DryRunPreview",
        {
            "playbook_id": document["playbook_id"],
            "version": document["version"],
            "state": state,
            "steps": steps,
        },
    )


def playbook_routes(app, db, snapshot: Snapshot | None):
    if not db.sqlite:
        return
    router = APIRouter(prefix="/v1/playbooks", dependencies=[Depends(require_loopback)])
    recordings: dict[str, Recording] = {}
    lock = Lock()

    def privacy_changed(owner):
        with lock, db.read() as session:
            tracking = session.get(Tracking, (owner.user_id, owner.workspace_id))
            if tracking:
                for recording in recordings.values():
                    if recording.owner == owner and recording.generation != tracking.generation:
                        # Keep just the ID for cancellation or a stale-stop conflict.
                        recording.steps.clear()
                        recording.invalidated = True

    app.state.invalidate_recordings = privacy_changed

    def current(request, recording_id):
        recording = recordings.get(request.state.session_digest)
        if not recording or recording.recording_id != recording_id:
            raise unavailable()
        return recording

    @router.get("/recordings")
    def status(request: Request):
        with lock:
            recording = recordings.get(request.state.session_digest)
            if not recording or recording.invalidated:
                return {"state": "idle"}
            return {
                "state": "recording",
                "recording_id": recording.recording_id,
                "count": len(recording.steps),
            }

    @router.post("/recordings", status_code=201)
    def teach(request: Request):
        with lock, db.read() as session:
            generation = ensure_private(session, request.state.owner)
            key = request.state.session_digest
            if (
                key in recordings
                and recordings[key].generation == generation
                and not recordings[key].invalidated
            ):
                raise conflict()
            recordings[key] = Recording(request.state.owner, generation)
            return {"recording_id": recordings[key].recording_id}

    @router.post("/recordings/{recording_id}/steps")
    def record_step(request: Request, recording_id: str, body: Capture):
        with lock, db.read() as session:
            generation = ensure_private(session, request.state.owner)
            recording = current(request, recording_id)
            if (
                recording.invalidated
                or recording.generation != generation
                or not permitted(body.privacy)
            ):
                raise Problem(403, "Recording blocked.", "Check privacy and restart teaching.")
            if len(recording.steps) >= 100 or not VALIDATORS["UIAStep"].is_valid(body.step):
                raise invalid()
            recording.steps.append(body.step)
            return {"count": len(recording.steps)}

    @router.delete("/recordings/{recording_id}", status_code=204)
    def cancel_teaching(request: Request, recording_id: str):
        with lock:
            current(request, recording_id)
            del recordings[request.state.session_digest]
        return Response(status_code=204)

    @router.post("/recordings/{recording_id}/stop", status_code=201)
    def finish_teaching(request: Request, recording_id: str, body: Name):
        owner = request.state.owner
        with lock:
            with db.write() as session:
                generation = ensure_private(session, owner)
                recording = current(request, recording_id)
                if recording.invalidated or recording.generation != generation:
                    raise conflict()
                book_id = uid()
                document = compile_book(book_id, 1, body.name, recording.steps)
                session.add(
                    Playbook(
                        id=book_id,
                        user_id=owner.user_id,
                        workspace_id=owner.workspace_id,
                        document=document,
                    )
                )
            del recordings[request.state.session_digest]
            return document

    @router.get("")
    def list_books(request: Request):
        owner = request.state.owner
        with db.read() as session:
            query = select(Playbook.document).filter_by(
                user_id=owner.user_id, workspace_id=owner.workspace_id
            )
            return [validate("Playbook", doc) for doc in session.scalars(query)]

    @router.get("/{book_id}")
    def read_book(request: Request, book_id: str):
        with db.read() as session:
            return validate("Playbook", owned(session, request.state.owner, book_id).document)

    @router.patch("/{book_id}")
    def edit_book(request: Request, book_id: str, body: Edit):
        with db.write() as session:
            require_enabled()
            row = owned(session, request.state.owner, book_id, body.expected_version)
            row.document = compile_book(book_id, body.expected_version + 1, body.name, body.steps)
            return row.document

    # Older servers ignore a body on unversioned DELETE. A distinct path fails
    # closed in both upgrade directions. Delete only the current revision.
    @router.delete("/{book_id}/versions/{expected_version}", status_code=204)
    def delete_book(
        request: Request, book_id: str, expected_version: str = Path(pattern=r"^[1-9][0-9]{0,15}$")
    ):
        with db.write() as session:
            session.delete(owned(session, request.state.owner, book_id, int(expected_version)))
        return Response(status_code=204)

    @router.post("/{book_id}/dry-run")
    def dry_run(request: Request, book_id: str, body: DryRun):
        owner = request.state.owner
        with db.read() as session:
            generation = ensure_private(session, owner)
            row = owned(session, owner, book_id, body.expected_version)
            bind_inputs(validate("Playbook", row.document), body.bindings)
        try:
            # Never resolve against a truncated tree which could hide a duplicate.
            targets = list(islice(snapshot(owner), 4097)) if snapshot else []
            if len(targets) > 4096:
                targets = []
        except Exception:  # noqa: BLE001 - never expose UIA exception text
            targets = []
        with db.read() as session:
            if generation != ensure_private(session, owner):
                raise conflict()
            row = owned(session, owner, book_id, body.expected_version)
            return preview(validate("Playbook", row.document), targets)

    app.include_router(router)
