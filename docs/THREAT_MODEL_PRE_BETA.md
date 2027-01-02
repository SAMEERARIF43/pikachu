# Pre-Beta Threat-Model Map — Track A / Desktop + Track B Backend

**Purpose:** Draft threat model for pre-beta private cohort. Covers IPC, UIA fail-closed boundaries, Privacy Pause, SQLite WAL hygiene, and tray Stop fence.  
**Status:** Draft — for joint review by Developer A (desktop/native) and Developer B (backend/API).  
**Milestone 3.5:** Open at 4/10. This map supports joint acceptance but does not close any gate.

---

## 1. Threat Model Scope

| In scope | Out of scope (pre-beta) |
|---|---|
| Local-first desktop companion (Tauri/Rust + React) | Cloud model providers |
| Backend API + worker (FastAPI + SQLite WAL) | Live Google OAuth provider access |
| Offline Northwind sample + synthetic sessions | macOS app distribution / notarization |
| Local microphone + voice pipeline (disabled by default) | Public release track |
| Tray Stop / emergency kill switch | Windows hardware physical checks (evidence pending) |

---

## 2. Threat Domains and Controls

### 2.1 IPC (Inter-Process Communication) Boundaries

| Threat | Affected component | Owner | Control | Status | Evidence |
|---|---|---|---|---|---|
| Unauthorized process injection into API/worker IPC | Backend API ↔ worker (SQLite WAL) | Track B | File-based SQLite WAL; no network sockets for job queue; loopback-only activity API | Verified (local) | `backend/api/src/db.py` — SQLite WAL; `tests/test_start.py` — private session required |
| Token leakage via IPC | Desktop ↔ API (SSE, events) | Track A + B | Bearer tokens in `PEBBLE_SESSIONS` (min 32 chars); no tokens in logs/stdout; `X-Request-ID` headers only | Pending | `backend/api/src/api.py` — `load_sessions()`; `test_start.py` — session marker redacted |
| Replay of stale SSE events | Desktop job feed | Track B | `Last-Event-ID` cursor validation; expired cursor → 409; sequence monotonicity check | Verified (local) | `backend/api/src/api.py` — `batch()`; `tests/test_core.py` — cursor -1 → 422, 999 → 409 |
| Cross-account job access via IPC | Desktop ↔ API | Track B | Owner derived from bearer token digest; `owned()` checks user_id + workspace_id | Verified (local) | `backend/api/src/ledger.py` — `owned()`; `tests/test_core.py` — 403 for other workspace |

### 2.2 UIA Fail-Closed Boundaries (Windows)

| Threat | Affected component | Owner | Control | Status | Evidence |
|---|---|---|---|---|---|
| UIA capture of protected controls (password, banking, DRM) | Native watcher | Track A | Mandatory blocklist; auto-pause on protected surfaces; missing signals fail closed | Pending (hardware) | `backend/native/src/watcher.rs` — exclusions (design) |
| Raw coordinates / screenshots / entered values recorded | Playbook Studio (Phase 4) | Track A | Read-only UIA; semantic identity only; no raw X/Y; dry-run preview before any action | Pending (hardware) | `frontend/src/PlaybooksPanel.tsx` — preview controls (design) |
| Ambiguous target resolution executes wrong control | Playbook resolver | Track B | Dry-run only; pause on missing/ambiguous matches; no standing approval from recording | Verified (local) | `backend/api/src/playbooks.py` — resolver tests with read-only fixture |
| Teaching grant persists after Stop | Native + backend | Track A + B | Six workspace.json grants limited to `main` window; Stop invalidates consent; no floating companion grants | Verified (local) | `backend/native/capabilities/workspace.json`; `tests/test_approvals.py` |

### 2.3 Privacy Pause

| Threat | Affected component | Owner | Control | Status | Evidence |
|---|---|---|---|---|---|
| Capture continues during Privacy Pause | Native watcher + backend API | Track A + B | `Tracking.paused` blocks `capture()`; `require_enabled()` rejects new opt-ins; pause preserved across deletion | Verified (local) | `backend/api/src/activity.py` — `capture()` checks `row.paused`; `tests/test_activity.py` — pause survives deletion |
| Voice enable during Privacy Pause | Voice pipeline | Track B | `check_privacy()` raises 409 when paused; `pause_on_commit()` cancels capture before commit | Verified (local) | `backend/api/src/voice.py` — `check_privacy()`, `pause_on_commit()`; `tests/test_voice.py` — 409 on pause |
| Resume erases pending pause | Voice + activity | Track B | `pause_on_commit()` match process() lock order; cancel set before yield; resume cannot erase pause before cancellation | Verified (local) | `backend/api/src/voice.py` — `pause_on_commit()`; `tests/test_voice.py` — resume cannot undo cancellation |
| Privacy Pause does not block worker purge | Worker maintenance | Track B | Worker `recap_due()` applies age limit even when paused; operator switch never prevents privacy cleanup | Verified (local) | `backend/api/src/activity.py` — `recap_due()` purge before `blocked()` check |

### 2.4 Local SQLite WAL Hygiene

| Threat | Affected component | Owner | Control | Status | Evidence |
|---|---|---|---|---|---|
| Deleted activity reappears after restart | Activity ledger | Track B | `DELETE /v1/activity` hard-deletes intervals/recaps; new interpreter reopens WAL and confirms deletion persists | Verified (local) | `tests/test_activity.py` — `test_activity_delete_survives_process_restart_and_reconnect` |
| Stale consent generation reactivates tracking | Activity settings | Track B | Generation rotated on every settings change; stale generation rejected with 409 | Verified (local) | `tests/test_activity.py` — stale generation → 409 |
| WAL corruption leaves partial job state | Job queue | Track B | Job + dispatch committed atomically before receipt; savepoint rollback on step failure; pending Stop visible across reconnect | Verified (local) | `backend/api/src/ledger.py` — `submit()`/`apply()`; `tests/test_core.py` |
| Provider spend not refunded on crash | Provider budget | Track B | `ProviderLease` slot cleaned in `finally`; charge retained (no refund); abandoned slot reclaimed after 5s grace | Verified (local) | `backend/api/src/limits.py` — `reserve_provider()`; `tests/test_workspace.py` — crashed worker test |
| Unauthorized deletion via network | Activity API | Track B | `require_loopback()` — only 127.0.0.1/::1; bearer auth required; 401/403 for missing/invalid/remote | Verified (local) | `tests/test_activity.py` — 401/403 for unauthorized DELETE |

### 2.5 Tray Stop Fence

| Threat | Affected component | Owner | Control | Status | Evidence |
|---|---|---|---|---|---|
| Stop does not halt pending work | Native tray + backend | Track A + B | Stop invalidates later work; cannot recall in-flight HTTP request; `ProviderLease` cleaned; no new step after Stop | Verified (local) | `tests/test_workspace.py` — stop fences; `backend/api/src/live.py` — `_fail_if_blocked()` |
| Stop acknowledged but work resumes | Native + backend | Track A + B | Acknowledgement clears notice; fresh consent required for new capture; old approval cannot auto-release | Pending (hardware) | `backend/native/src/emergency.rs` — tray latching (design) |
| Late approval after Stop executed | Approval system | Track B | Approval bound to exact job revision; stale/replayed approvals rejected with 409 | Verified (local) | `backend/api/src/approvals.py`; `tests/test_approvals.py` |
| Kill switch does not block new work | Operator switch | Track B | `PEBBLE_KILL_SWITCH` blocks submissions, capture, coaching, new opt-ins; inspection/pause/deletion remain | Verified (local) | `backend/api/src/limits.py` — `blocked()`/`require_enabled()` |

---

## 3. Data Flow Trust Boundaries

| Boundary | Direction | Data classification | Control |
|---|---|---|---|
| Native watcher → Backend API | Outbound (desktop) | Consented minute observations only; no window titles, URLs, paths, screenshots, keystrokes | `permitted()` + `safe_label()` in `activity.py`; blocklist enforcement |
| Backend API → Desktop (SSE) | Inbound (desktop) | Job events, evidence, artifacts; no provider credentials | SSE cursor validation; bearer auth; `Cache-Control: no-store` |
| Desktop → Backend (commands) | Outbound (desktop) | Job commands (pause/resume/stop/clarify/change/retry) | Command key dedupe; version checks; reject stale results |
| Voice mic → Local STT | In-process (desktop/backend) | Raw PCM16 audio; never persisted; wiped after processing | `wipe()` on all buffers; in-memory bytearray only |
| Provider (Google) → Backend | Inbound (backend) | Calendar/Gmail metadata; read-only scopes | Encrypted server-side vault; revoked grants invalidated before next read |

---

## 4. Fail-Closed Principles

| Principle | Implementation | Verified |
|---|---|---|
| Missing safety signals fail closed | Unknown/mixed/private contexts discarded before labelling | Pending (hardware for native watcher) |
| Operator switch cannot prevent privacy cleanup | Worker `recap_due()` purges before `blocked()` check | Verified (local) |
| Stop cannot be overridden by stale approval | Approval bound to exact revision; 409 on stale | Verified (local) |
| Voice enable rejected during Privacy Pause | `check_privacy()` → 409 when paused | Verified (local) |
| No raw audio persistence | `wipe()` on all PCM buffers; in-memory only | Verified (local) |

---

## 5. Ownership and Verification Status

| Domain | Track A (Desktop/Native) | Track B (Backend/API) |
|---|---|---|
| IPC boundaries | Desktop transport design | SQLite WAL, SSE cursor, bearer auth |
| UIA fail-closed | Native watcher blocklist, read-only UIA | Playbook resolver dry-run, no standing approval |
| Privacy Pause | Native watcher pause, tray integration | `check_privacy()`, `pause_on_commit()`, worker purge |
| SQLite WAL hygiene | N/A (backend-owned) | Atomic job+dispatch, generation rotation, lease cleanup |
| Tray Stop fence | Tray latching, acknowledgement | Stop invalidation, lease cleanup, approval revision binding |

### Verification Status Summary

| Status | Count | Items |
|---|---|---|
| **Verified (local tests)** | 14 | Backend API, worker, voice, activity, approvals, stop fences, WAL hygiene, SSE cursors |
| **Pending (hardware)** | 6 | Windows physical checks 1–7 (Checks 1–2, 4–7 evidenced per TEAM_BUILD_PLAN line 17; Check 3 awaits PR #65) |
| **Pending (CI)** | 1 | macOS backend-startup (run 53182599899 cancelled) |
| **Blocked (no GitHub auth)** | 2 | Push `fix/track-b-backend-finalization`; create PR |

---

## 6. Pre-Beta Conditions (All Must Pass)

- [ ] macOS backend-startup CI rerun passes (GitHub auth required)
- [ ] Developer A Windows Check 3 verification (PR #65 merge + re-run)
- [ ] Developer A `workspace.json` written sign-off
- [ ] Both developers agree on production `PEBBLE_ACTIVITY_RETENTION_DAYS`
- [ ] Both developers sign off on T01–T12 pilot gates
- [ ] Both developers sign off on M1/M4 enforcement before live execution
- [ ] Emergency kill switch tested on integrated candidate

**Milestone 3.5 remains open at 4/10.** This threat model supports but does not close any acceptance gate.

**Phase 4 live recording: Disabled. Phase 5 live execution: Disabled.**
