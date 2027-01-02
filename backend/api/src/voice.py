"""One local microphone, one authenticated owner. No audio crosses HTTP."""

import time
from collections import Counter
from collections.abc import Callable
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from threading import Condition, Event, Lock, Thread
from typing import Protocol

from fastapi import APIRouter, Depends, Request

from .activity import require_loopback
from .audit import audit, request_deadline
from .db import Tracking, uid
from .ledger import submit
from .limits import blocked, require_enabled
from .protocol import Owner, Problem, Submit
from .voice_models import FRAME_BYTES, valid_score

MAX_BLOCKS = 63
CLOSE_WAIT_SECONDS = 0.5

# V3 pre-roll buffering: keep the last N frames before speech starts so the
# utterance beginning is not clipped. 3 blocks ≈ 480 ms of pre-roll audio.
PRE_ROLL_BLOCKS = 3
PRE_ROLL_BYTES = PRE_ROLL_BLOCKS * FRAME_BYTES

# V7 TTS cooldown: suppress wake detection briefly after speaking so
# Pebble's own speech cannot trigger its wake-word detector. 2 blocks
# ≈ 320 ms of suppression after TTS playback ends.
TTS_COOLDOWN_BLOCKS = 2

# V2 voice state machine states.
# A wake event alone never creates a job; a job is only submitted after
# transcript validation at the commit boundary.
DISABLED = "off"  # Voice disabled; no factory configured
INITIALIZING = "starting"  # Opening device, loading models
LISTENING = "waiting"  # Waiting for wake word
WAKE_DETECTED = "listening"  # Wake detected, listening for speech
CAPTURING = "capturing"  # Capturing speech frames
PROCESSING = "processing"  # Transcribing and validating
SPEAKING = "speaking"  # TTS playback
MUTED = "muted"  # User-initiated mute
STOPPING = "stop_unconfirmed"  # Closing device, cleaning up
ERROR = "error"  # Error state; requires fresh enable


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


def check_start_deadline():
    deadline = request_deadline.get()
    if deadline is not None and time.monotonic() >= deadline:
        raise Problem(503, "Voice startup timed out.", "Check offline assets.")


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
    if not valid_score(score, 0.90) or not isinstance(text, str) or len(text) > 2000:
        return None
    if text.strip().lower().rstrip(".?!") not in phrases:
        return None
    return Submit(request_key="voice-" + uid(), text=text.strip(), connection="northwind")


class Voice:
    def __init__(self, db, limit, factory):
        self.db = db
        self.limit = limit
        self.factory = factory
        self.lock = Lock()
        self.release = Condition(self.lock)
        self.closer = None
        self.releasing = False
        self.after_close = DISABLED
        self.owner = None
        self.stopped_at: dict[Owner, float] = {}
        self.pauses: Counter[Owner] = Counter()
        self.thread = None
        self.monitor = None
        self.cancel = Event()
        self.audio = bytearray()
        self.frame = None
        self.voiced = self.silent = self.elapsed = 0
        self.state = DISABLED
        self.adapters = None
        self.startup_done = Event()
        self.startup_done.set()
        self.closing = False
        self.pre_roll: bytearray = bytearray()
        self.tts_cooldown: int = 0

    def status(self, owner):
        with self.lock:
            state = self.state if owner == self.owner else DISABLED
            return {"state": state, "available": self.factory is not None and not self.closing}

    def enable(self, owner, received_at):
        # A mute can arrive while the initial privacy check waits on SQLite.
        # Register startup first so stop() can cancel it before any device opens.
        require_enabled()
        with self.lock:
            if self.closing:
                raise Problem(503, "Voice is shutting down.", "Wait for the API to restart.")
            # An authenticated enable may still be queued for a worker when mute wins.
            if self.pauses[owner] or received_at <= self.stopped_at.get(owner, -1):
                raise Problem(409, "Voice request superseded.", "Enable voice again to resume.")
            starting = not self.startup_done.is_set()
            if starting or self.adapters or (self.thread and self.thread.is_alive()):
                if self.owner == owner and not self.cancel.is_set() and not starting:
                    return
                raise Problem(409, "Microphone busy.", "Wait for capture to stop.")
            self.owner = owner
            self.startup_done.clear()
            self.state = INITIALIZING
            self.cancel = Event()

        started = False
        try:
            with self.db.read() as session:
                check_privacy(session, owner)
            if self.cancel.is_set():
                return
            check_start_deadline()
            if not self.factory:
                raise Problem(503, "Local voice unavailable.", "Configure offline voice assets.")
            with self.lock:
                if self.cancel.is_set():
                    return
                require_enabled()
                self.monitor = self._start_thread(self._watch_block, self.cancel)
            # Factory constructs an inactive device. Mute must never wait for model loading.
            try:
                devices = self.factory()
            except Exception:  # noqa: BLE001 - redact vendor errors
                raise Problem(
                    503, "Local voice unavailable.", "Check local models and microphone."
                ) from None
            with self.lock:
                self.adapters = devices
                if self.cancel.is_set():
                    return
            with self.db.read() as session:
                check_privacy(session, owner)
            with self.lock:
                if self.cancel.is_set():
                    return
                check_start_deadline()
                require_enabled()
                self.thread = self._start_thread(self.run)
                self.state = LISTENING
                started = True
        finally:
            with self.lock:
                if not started:
                    self.close_locked(self.state if self.cancel.is_set() else DISABLED)
                self.startup_done.set()
        audit("voice.enable", owner=owner)

    @staticmethod
    def _start_thread(target, *args):
        # Never publish an unstarted thread that shutdown cannot join.
        try:
            thread = Thread(target=target, args=args, daemon=True)
            thread.start()
            return thread
        except (RuntimeError, OSError):
            raise Problem(503, "Voice worker unavailable.", "Retry voice startup.") from None

    def _watch_block(self, cancel):
        # Slow initialization, reads and recognition cannot poll the operator switch.
        # A previous monitor can never stop a later capture session.
        while not cancel.wait(0.1):
            if blocked():
                with self.lock:
                    if cancel is self.cancel and not cancel.is_set():
                        self._stop_locked(self.owner, STOPPING)
                return

    def close_locked(self, state):
        self.cancel.set()
        if self.frame is not None:
            wipe(self.frame)
        wipe(self.audio)
        self.audio = bytearray()
        if state != STOPPING:
            self.after_close = state
        if self.adapters is None:
            self.state = self.after_close
            return

        # Never report silence while the driver has yet to confirm closure.
        # One closer owns this adapter until it returns. Waiters release the
        # control lock so a stalled driver cannot stall status or queue admission.
        self.state = STOPPING
        if not self.releasing:
            self.releasing = True
            try:
                self.closer = self._start_thread(self._release_device, self.adapters)
            except Problem:
                # No spare thread. Keep ownership reserved, but allow status
                # and redundant Stop requests while this caller closes it.
                devices = self.adapters
                self.lock.release()
                try:
                    success = self._try_close(devices)
                finally:
                    self.lock.acquire()
                self._finish_release(success)
                return
        pending = self.closer
        self.release.wait_for(
            lambda: not self.releasing or self.closer is not pending, timeout=CLOSE_WAIT_SECONDS
        )

    @staticmethod
    def _try_close(devices):
        try:
            devices.mic.close()
        except Exception:  # noqa: BLE001 - never expose native device details
            return False
        return True

    def _release_device(self, devices):
        success = self._try_close(devices)
        with self.lock:
            self._finish_release(success)

    def _finish_release(self, success):
        self.releasing = False
        if success:
            self.adapters = None
            self.state = self.after_close
        else:
            audit("voice.close", owner=self.owner, outcome="failed")
        self.release.notify_all()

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
    def pausing(self, owner):
        # Hold no voice lock while waiting for SQLite. A counter also covers
        # overlapping pause requests and a racing resume in another client.
        with self.lock:
            self.pauses[owner] += 1
            self._stop_locked(owner, STOPPING)
        try:
            yield
        finally:
            with self.lock:
                self.stopped_at[owner] = time.monotonic()
                self.pauses[owner] -= 1
                if not self.pauses[owner]:
                    del self.pauses[owner]

    def shutdown(self):
        with self.lock:
            self.closing = True
            if self.owner is not None:
                self._stop_locked(self.owner, STOPPING)
        if not self.join(2):
            audit("voice.shutdown", owner=self.owner, outcome="unconfirmed")

    def join(self, timeout):
        deadline = time.monotonic() + timeout
        if not self.startup_done.wait(timeout):
            return False
        for thread in (self.thread, self.monitor, self.closer):
            if thread is not None:
                thread.join(max(0, deadline - time.monotonic()))
                if thread.is_alive():
                    return False
        return self.adapters is None

    def _consume_frame(self, devices, frame):
        # Lend the detector a mutable frame without holding the control lock.
        # Stop can erase it even while inference is still running.
        if not isinstance(frame, bytearray):
            raise TypeError("A writable microphone block is required")
        try:
            with self.lock:
                if self.cancel.is_set():
                    return None
                if len(frame) != FRAME_BYTES:
                    raise ValueError("Invalid microphone block size")
                self.frame = frame
                waiting = self.state == LISTENING
                # Maintain pre-roll buffer while listening for wake.
                # Frames are evicted oldest-first; only speech-triggered
                # capture consumes them.
                if waiting:
                    # TTS cooldown: suppress wake detection after speaking so
                    # Pebble's own speech cannot trigger its wake-word detector.
                    if self.tts_cooldown > 0:
                        self.tts_cooldown -= 1
                        return None
                    self.pre_roll.extend(frame)
                    if len(self.pre_roll) > PRE_ROLL_BYTES:
                        del self.pre_roll[: len(self.pre_roll) - PRE_ROLL_BYTES]
            require_enabled()
            result = devices.wake(frame) if waiting else devices.speech(frame)
            with self.lock:
                if self.cancel.is_set():
                    return None
                require_enabled()
                if waiting:
                    if valid_score(result, 0.85):
                        self.state = WAKE_DETECTED
                        self.voiced = self.silent = self.elapsed = 0
                    return None
                if not isinstance(result, bool):
                    raise TypeError("Invalid speech flag")
                return self._append_speech(frame, result)
        finally:
            with self.lock:
                wipe(frame)
                self.frame = None

    def _append_speech(self, frame, speaking):
        self.elapsed += 1
        if speaking:
            self.voiced += 1
            self.silent = 0
        else:
            self.silent += 1
        if self.elapsed >= MAX_BLOCKS or (not self.voiced and self.elapsed >= 19):
            self.reset()
            return None
        if self.voiced:
            self.audio.extend(frame)
        if not self.voiced or self.silent < 4:
            return None
        if self.voiced < 2:
            self.reset()
            return None
        # Prepend pre-roll audio so the utterance beginning is not clipped.
        if self.pre_roll:
            self.audio = bytearray(self.pre_roll) + self.audio
            self.pre_roll = bytearray()
        self.state = CAPTURING
        return self.audio

    def run(self):
        devices = self.adapters
        try:
            while not self.cancel.is_set():
                with self.db.read() as session:
                    check_privacy(session, self.owner)
                if self.cancel.is_set():
                    return
                frame = devices.mic.read()
                if frame is None:
                    break
                audio = self._consume_frame(devices, frame)
                if audio is None or self.cancel.is_set():
                    continue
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
            with self.lock:
                if not self.cancel.is_set():
                    self._stop_locked(self.owner, STOPPING)

    def reset(self):
        wipe(self.audio)
        self.audio = bytearray()
        wipe(self.pre_roll)
        self.pre_roll = bytearray()
        self.tts_cooldown = 0
        self.state = LISTENING

    def process(self, devices, audio):
        try:
            if self.cancel.is_set():
                return
            require_enabled()
            self.state = PROCESSING
            text, score = devices.transcribe(audio, self.cancel)
        finally:
            wipe(audio)
        if self.cancel.is_set():
            return
        body = validated_request(text, score)
        if body is None:
            audit("voice.reject", owner=self.owner, outcome="rejected")
            self.state = LISTENING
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
            self.state = SPEAKING
            devices.speak("Meeting brief queued.", self.cancel)
            # Suppress wake detection after TTS so Pebble's own speech
            # cannot trigger its wake-word detector.
            self.tts_cooldown = TTS_COOLDOWN_BLOCKS
        self.state = LISTENING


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
        voice.stop(request.state.owner, MUTED)
        return voice.status(request.state.owner)

    @router.post("/disable")
    def disable_voice(request: Request):
        voice.stop(request.state.owner, DISABLED)
        return voice.status(request.state.owner)

    app.include_router(router)
