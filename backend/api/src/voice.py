"""One local microphone, one authenticated owner. No audio crosses HTTP."""

import time
from collections.abc import Callable
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from threading import Event, Lock, Thread
from typing import Protocol

from fastapi import APIRouter, Depends, Request

from .activity import require_loopback
from .audit import audit, request_deadline
from .db import Tracking, uid
from .ledger import submit
from .limits import blocked, require_enabled
from .protocol import Owner, Problem, Submit


class Microphone(Protocol):
    def read(self) -> bytearray | None:
        """One owned 160 ms block of 16 kHz mono signed PCM16."""
        ...

    def suspend(self) -> None:
        """Discard microphone input until the next read."""
        ...

    def close(self) -> None:
        """Abort pending reads and discard device buffers."""
        ...


class LocalSTT(Protocol):
    def __call__(self, pcm: bytearray, cancel: Event) -> tuple[str, float]:
        """Borrow RAM only. Interrupt inference on cancel and return text, confidence."""
        ...


@dataclass
class Adapters:
    mic: Microphone
    wake: Callable[[bytearray], float]
    speech: Callable[[bytearray], bool]
    transcribe: LocalSTT
    speak: Callable[[str, Event], None] | None = None


def wipe(data):
    data[:] = bytes(len(data))


def check_privacy(session, owner):
    require_enabled()
    tracking = session.get(Tracking, (owner.user_id, owner.workspace_id))
    if tracking and tracking.paused:
        raise Problem(409, "Privacy Pause is active.", "Resume before enabling voice.")


def validated_request(text, score):
    # The current offline queue has just one read-only intent. Speech can
    # neither select a provider nor authorize a tool, send, or command.
    phrases = {
        "meeting brief",
        "prepare my meeting brief",
        "prepare a meeting brief",
        "prepare my northwind meeting brief",
    }
    if not 0.90 <= score <= 1 or text.strip().lower().rstrip(".?!") not in phrases:
        return None
    return Submit(request_key="voice-" + uid(), text=text.strip(), connection="northwind")


class Voice:
    def __init__(self, db, limit, factory):
        self.db = db
        self.limit = limit
        self.factory = factory
        self.lock = Lock()
        self.owner = None
        self.stopped_at: dict[Owner, float] = {}
        self.thread = None
        self.cancel = Event()
        self.audio = bytearray()
        self.state = "off"
        self.adapters = None
        self.starting = False

    def status(self, owner):
        with self.lock:
            state = self.state if owner == self.owner else "off"
            return {"state": state, "available": self.factory is not None}

    def enable(self, owner, received_at):
        # A mute can arrive while the initial privacy check waits on SQLite.
        # Register startup first so stop() can cancel it before any device opens.
        require_enabled()
        with self.lock:
            # An authenticated enable may still be queued for a worker when mute wins.
            if owner in self.stopped_at and received_at <= self.stopped_at[owner]:
                raise Problem(409, "Voice request superseded.", "Enable voice again to resume.")
            if self.starting or self.adapters or (self.thread and self.thread.is_alive()):
                if self.owner == owner and not self.cancel.is_set() and not self.starting:
                    return
                raise Problem(409, "Microphone busy.", "Wait for capture to stop.")
            self.owner = owner
            self.starting = True
            self.state = "starting"
            self.cancel = Event()

        started = False
        try:
            with self.db.read() as session:
                check_privacy(session, owner)
            if self.cancel.is_set():
                return
            if not self.factory:
                raise Problem(503, "Local voice unavailable.", "Configure offline voice assets.")
            # Factory constructs an inactive device. Mute must never wait for model loading.
            try:
                devices = self.factory()
            except Exception:  # noqa: BLE001 - redact vendor errors
                raise Problem(
                    503, "Local voice unavailable.", "Check local models and microphone."
                ) from None
            with self.lock:
                self.adapters = devices
            with self.db.read() as session:
                check_privacy(session, owner)
            with self.lock:
                deadline = request_deadline.get()
                if self.cancel.is_set():
                    return
                if deadline is not None and time.monotonic() >= deadline:
                    raise Problem(503, "Voice startup timed out.", "Check offline assets.")
                self.state = "waiting"
                self.thread = Thread(target=self.run, daemon=True)
                self.thread.start()
                started = True
        finally:
            with self.lock:
                if not started:
                    self.close_locked(self.state if self.cancel.is_set() else "off")
                self.starting = False
        audit("voice.enable", owner=owner)

    def close_locked(self, state):
        self.cancel.set()
        wipe(self.audio)
        self.audio = bytearray()
        self.state = state
        if self.adapters:
            try:
                self.adapters.mic.close()
            except Exception:  # noqa: BLE001 - redact device errors and retain for retry
                self.state = "stop_unconfirmed"
                audit("voice.close", owner=self.owner, outcome="failed")
            else:
                self.adapters = None

    def stop(self, owner, state):
        with self.lock:
            self._stop_locked(owner, state)

    def _stop_locked(self, owner, state):
        # Record even when this owner has no open device yet. Owners come
        # from the fixed session map, never from client-supplied identifiers.
        self.stopped_at[owner] = time.monotonic()
        if owner != self.owner:
            return
        self.close_locked(state)
        audit("voice.stop", owner=owner, outcome=self.state)

    @contextmanager
    def pause_on_commit(self, owner):
        # Match process() lock order (writer, then microphone). A concurrent
        # resume must never erase the pause before capture is cancelled.
        with self.lock:
            if owner == self.owner:
                self.cancel.set()
            try:
                yield
            finally:
                # Close outside the transaction, even if the commit failed.
                self._stop_locked(owner, "off")

    def join(self, timeout):
        if self.thread:
            self.thread.join(timeout)

    def run(self):
        devices = self.adapters
        try:
            while not self.cancel.is_set():
                with self.db.read() as session:
                    check_privacy(session, self.owner)
                frame = devices.mic.read()
                if frame is None:
                    break
                try:
                    if self.cancel.is_set() or len(frame) != 5120:
                        break
                    if self.state == "waiting":
                        if not 0.85 <= devices.wake(frame) <= 1:
                            continue
                        with self.lock:
                            if self.cancel.is_set():
                                return
                            self.state = "listening"
                        voiced = silent = elapsed = 0
                        continue
                    speaking = devices.speech(frame)
                    with self.lock:
                        if self.cancel.is_set():
                            return
                        elapsed += 1
                        if speaking:
                            voiced += 1
                            silent = 0
                        else:
                            silent += 1
                        if voiced:
                            self.audio.extend(frame)
                        if elapsed >= 63 or (not voiced and elapsed >= 19):
                            self.reset()
                            continue
                        if not voiced or silent < 4:
                            continue
                        if voiced < 2:
                            self.reset()
                            continue
                        self.state = "processing"
                        audio = self.audio
                finally:
                    wipe(frame)
                devices.mic.suspend()
                self.process(devices, audio)
                with self.lock:
                    if not self.cancel.is_set():
                        self.reset()
        except Exception:  # noqa: BLE001 - never expose third-party device or model errors
            # Device and inference errors can include user data.
            if not self.cancel.is_set():
                audit("voice.capture", owner=self.owner, outcome="failed")
        finally:
            if not self.cancel.is_set():
                self.stop(self.owner, "off")

    def reset(self):
        wipe(self.audio)
        self.audio = bytearray()
        self.state = "waiting"

    def process(self, devices, audio):
        try:
            if self.cancel.is_set():
                return
            text, score = devices.transcribe(audio, self.cancel)
        finally:
            wipe(audio)
        if self.cancel.is_set():
            return
        body = validated_request(text, score)
        if body is None:
            audit("voice.reject", owner=self.owner, outcome="rejected")
            return
        # Acquire the mute lock only at the commit boundary. An earlier mute
        # rolls back admission. A later mute observes an already submitted job.
        with ExitStack() as commit_guard, self.db.write() as session:
            check_privacy(session, self.owner)
            if self.cancel.is_set():
                return
            submit(session, self.owner, body, self.limit)
            commit_guard.enter_context(self.lock)
            require_enabled()
            if self.cancel.is_set():
                raise Problem(409, "Recognition cancelled.", "Start again.")
        audit("voice.queued", owner=self.owner)
        if devices.speak and not self.cancel.is_set() and not blocked():
            devices.speak("Meeting brief queued.", self.cancel)


def voice_routes(app, db, limit, factory):
    voice = Voice(db, limit, factory)
    app.state.voice = voice
    if not db.sqlite:
        return
    router = APIRouter(prefix="/v1/voice", dependencies=[Depends(require_loopback)])

    @router.get("")
    def voice_status(request: Request):
        return voice.status(request.state.owner)

    @router.post("/enable")
    def enable_voice(request: Request):
        voice.enable(request.state.owner, request.state.received_at)
        return voice.status(request.state.owner)

    @router.post("/mute")
    def mute_voice(request: Request):
        voice.stop(request.state.owner, "muted")
        return voice.status(request.state.owner)

    @router.post("/disable")
    def disable_voice(request: Request):
        voice.stop(request.state.owner, "off")
        return voice.status(request.state.owner)

    app.include_router(router)
