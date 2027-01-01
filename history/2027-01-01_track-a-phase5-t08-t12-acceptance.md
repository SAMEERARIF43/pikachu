# Developer A · Phase 5 offline acceptance and T08–T12
Agent: @Codex  ·  Date: 2027-01-01 14:37 PKT

## Done

**GO for offline client and simulation integration only. Phase 5 live execution remains DISABLED.** Phase 4 live recording stays off. This run covers the [roadmap acceptance criteria](../docs/IMPLEMENTATION_PLAN.md#phase-5--general-local-task-agent-do-any-work-asked) that can be tested with fixtures, simulated HTTP and a local browser.

The baseline is `origin/main` at `01fd9cc`. The [team plan](../docs/TEAM_BUILD_PLAN.md#live-status) records Developer A's sign-off and the previously verified work through #60. At #59 (`03ab684`), the reported suites passed 321/321 frontend, 47/47 contract and 31/31 Rust tests. [#60](2027-01-01_track-a-phase5-loopback-03ab684.md) verified 23/23 loopback scenarios with 69 real HTTP responses, including a server restart with `PEBBLE_KILL_SWITCH=1` and another without keys. This run used no backend server or hardware.

| Sequential command at repository root | Result |
|---|---|
| `npm run typecheck` | Exit 0 |
| `npm run build` | Exit 0. Vite reported a minified JavaScript chunk of 816.10 kB above its 500 kB warning threshold. |
| `npm test` | 47/47 contracts in 5 files and 338/338 frontend tests in 28 files. The 17 new cases are included. |

The follow-up run at 23:01 PKT included two additional T09 cases and one T11 case. The team plan incorporates the overlapping documentation from #63 and its unchanged Ubuntu launcher log. The test base remains `01fd9cc`.

## Found

Five targeted cases failed on the baseline. A follow-up at `e0c5237` also reproduced premature memory deletion confirmation on HTTP 202.

- **Approval changes** — While Web Crypto computed the digest, changing the approval ID, inputs hash or proposed effect could still produce a decision POST to the test server. [Simulation](../frontend/src/simulation.ts) now compares the reviewed request before and after hashing, alongside the existing digest, revision, expiry and Stop checks. No client signing keys or execution path were added.
- **Payload size** — The [simulation client](../frontend/src/simulationClient.ts) counted UTF-16 code units after loading the response. A valid multibyte response of 8,193 bytes passed the limit. Successful simulation JSON responses now use a bounded byte buffer and strict UTF-8 decoding.
- **Deletion confirmation** — [Workspace](../frontend/src/workspace.ts) now records a forgotten ID only after the expected HTTP 204. With 200 or 202 the user can still inspect the item and retry. These responses were simulated using the frontend fixtures.
- **Focus** — Leaving the deletion prompt could strand focus when the focused button disappeared. [The panel](../frontend/src/AgentPanel.tsx) keeps Escape local and returns focus to Refresh previews on cancellation or confirmation.

### Regression matrix

The following 40 test declarations cover 66 distinct passing cases selected from the full suites. Names preserve the source templates. `%s` and `%i` expand once per fixture. Each row counts test cases, including parameterized ones, without counting each assertion as a separate pass.

### Route order · 2/2 passed

| File | Test name | Passed | What the fixture verifies |
|---|---|---:|---|
| [`frontend/src/agent.test.ts`](../frontend/src/agent.test.ts) | `routes offline fixtures in order and never uses fallback to bypass a denial` | 1/1 | CLI, file and MCP target shapes. Structured first, then UIA, then eligible opt-in local vision. A blocked surface ends selection. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `routing never falls through a policy block or missing vision consent` | 1/1 | Shared selection policy rejects denied UIA, absent consent and invalid tiers. |

### T08 · 7/7 passed

| File | Test name | Passed | What the fixture verifies |
|---|---|---:|---|
| [`frontend/src/agent.test.ts`](../frontend/src/agent.test.ts) | `T08 %s observations cannot grant decision authority` | 4/4 | Screen, email, web and vision. An injected instruction with authority fields cannot enter the projection. Valid observations confer no decision. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T08 renders instruction-like preview text without links, standing approval or a decision` | 1/1 | Markup in the preview stays text. No decision request or always-allow choice. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `T08 provenance is data only and decisions cannot grant standing authority` | 1/1 | Rejects source text, preapproval, wildcard decisions and reusable authority. |
| [`packages/contracts/src/playbook.test.ts`](../packages/contracts/src/playbook.test.ts) | `dry runs cannot claim execution or preapprove edits` | 1/1 | Saving a procedure never grants future authority. |

### T09 · 8/8 passed

| File | Test name | Passed | What the fixture verifies |
|---|---|---:|---|
| [`frontend/src/Memory.test.tsx`](../frontend/src/Memory.test.tsx) | `T09 forget immediately hides the key and filters the original fixture on a fresh app mount` | 1/1 | Session tombstone contains an ID and time. The value stays absent after remount. |
| [`frontend/src/Memory.test.tsx`](../frontend/src/Memory.test.tsx) | `T09 fails closed on an unreadable purge record instead of reseeding preview data` | 1/1 | Damaged local deletion evidence blocks fixture recovery. |
| [`frontend/src/Workspace.test.tsx`](../frontend/src/Workspace.test.tsx) | `T09 adds and edits explicit memory, rolls back a failed delete and blocks stale reappearance` | 1/1 | A failed DELETE restores the row. A confirmed deletion suppresses a stale list. |
| [`frontend/src/Workspace.test.tsx`](../frontend/src/Workspace.test.tsx) | `T09 keeps memory recoverable after an unconfirmed DELETE (HTTP %i)` | 2/2 | HTTP 200 and 202 restore the item and Edit focus. Retrying with a simulated 204 confirms deletion. |
| [`frontend/src/Workspace.test.tsx`](../frontend/src/Workspace.test.tsx) | `T09 a fresh workspace rejects a forgotten ID from stale reads and edits after reload` | 1/1 | A new client with session storage cleared filters the deleted ID and rejects a stale edit before PATCH. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `replays the authenticated %s simulation and deletes only the finished preview` | 2/2 | Approve and reject paths require a second explicit deletion click and a simulated 204. |

### T10 · 4/4 passed

| File | Test name | Passed | What the fixture verifies |
|---|---|---:|---|
| [`frontend/src/Sprint5.test.tsx`](../frontend/src/Sprint5.test.tsx) | `T10 navigates a hidden, static Northwind run and stops the local agent without approving` | 1/1 | Keyboard-only sample, inspect evidence, edit private draft, stop without approving. |
| [`frontend/src/Sprint5.test.tsx`](../frontend/src/Sprint5.test.tsx) | `T10 persists plain icon independently of reduced motion and labels the skip destination` | 1/1 | Checks the skip link, landmark, motion preference and static icon after remount. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T10 Escape and confirmation return focus to preview discovery without dismissing the workspace` | 1/1 | Cancel gets initial focus. Escape and confirmation both restore focus to Refresh previews. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `keeps the keyboard path back to the Stop receipt available after the launcher stops a preview` | 1/1 | Keyboard users can inspect the Stop result from the launcher. |

### T11 · 23/23 passed

| File | Test name | Passed | What the fixture verifies |
|---|---|---:|---|
| [`frontend/src/runner.test.ts`](../frontend/src/runner.test.ts) | `queues the third job and releases capacity when a slot opens` | 1/1 | Local concurrency is bounded to two active tasks. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T11 rejects oversized decision JSON before sending a request` | 1/1 | Rejects a decision over 8 KiB before fetch. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T11 caps the approval response at 8192 UTF-8 bytes including split multibyte text` | 1/1 | Accepts 8,192 bytes and rejects 8,193, even when a code point spans chunks. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T11 rejects replay over 64 KiB before exposing an approval` | 1/1 | Rejects a large batch of short SSE comments. No approval retrieval. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T11 a timed-out step replay cannot publish late approvals or prevent Stop` | 1/1 | Replay still pending at 9,999 ms times out at 10,000 ms. Late completion cannot restore approval. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `fails closed on HTTP %i during decisions and keeps Stop available` | 5/5 | 401, 403, 409, 422 and 503 block the decision. A separate Stop still gets a receipt and replay. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `discovers and stops an existing preview when issuance and approval keys are unavailable` | 1/1 | 503 on create and approval leaves discovery, Stop and deletion usable. |
| [`frontend/src/Sprint5.test.tsx`](../frontend/src/Sprint5.test.tsx) | `T11 treats %s as incomplete even alongside a completion marker` | 5/5 | Job deadline, step timeout, step limit, provider budget and spend cap override completion. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `approvals require exact binding and bounded presentation data` | 1/1 | Checks schema restrictions on the signed request. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `withholds an invalid approval (%s)` | 6/6 | Invalid digest, expiry, oversized effect, revision, extra field and wrong action all hide the approval and preserve Stop. |

### T12 · 22/22 passed

| File | Test name | Passed | What the fixture verifies |
|---|---|---:|---|
| [`frontend/src/Sprint5.test.tsx`](../frontend/src/Sprint5.test.tsx) | `T12 withholds a seeded unsupported decision (%s) across detail and history` | 5/5 | Unavailable or empty source IDs, a flagged claim, invented statement or altered excerpt cannot appear as verified. |
| [`frontend/src/Sprint5.test.tsx`](../frontend/src/Sprint5.test.tsx) | `T12 identifies an unsupported commitment rejected before sample persistence` | 1/1 | No cached brief or verified completion timestamp. |
| [`packages/contracts/src/northwind.test.ts`](../packages/contracts/src/northwind.test.ts) | `unsupported and self-declared source IDs fail even when structurally valid` | 1/1 | Only authorized evidence can support a claim. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `T06 trusted current intent must match every field, including account, target and digest` | 1/1 | Changes to the exact proposal invalidate authorization. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `approval and rejection both consume the ID once; rejecting never authorizes` | 1/1 | A repeated decision cannot consume an ID twice. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `T12 withholds the decision if %s changes during digest verification` | 3/3 | Changes to approval_id, inputs_hash or proposed_effect during the digest prevent a POST. |
| [`frontend/src/agent.test.ts`](../frontend/src/agent.test.ts) | `binds a single %s to the reviewed revision` | 2/2 | Competing and repeated approve or reject clicks yield one local decision. |
| [`frontend/src/runner.test.ts`](../frontend/src/runner.test.ts) | `stop fences queued work for %s` | 2/2 | Queued standard and changed-intent jobs cannot resume after cancellation. |
| [`frontend/src/agent.test.ts`](../frontend/src/agent.test.ts) | `prevents a pending sample stream from publishing approvals after Stop` | 1/1 | Delayed sample frames cannot recreate a request. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `keeps a lost Stop fenced through replay and discovery until the identical receipt returns` | 1/1 | A snapshot or step cannot acknowledge Stop. Retry uses the same command. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `H1 late SSE, redirects and step events cannot release a pending Stop` | 1/1 | Ordinary replay cannot reverse a pending Stop. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `M1 every step transition is checked including terminal and excluded states` | 1/1 | A terminal state cannot transition to execution or completion. |
| [`packages/contracts/src/agent.test.ts`](../packages/contracts/src/agent.test.ts) | `H3/M2 canonical digest and pinned server signature prevent snapshot substitution` | 1/1 | Trusted verification rejects substituted signed records. The client only computes a digest. |
| [`frontend/src/Simulation.test.tsx`](../frontend/src/Simulation.test.tsx) | `blocks starts on a missed tray stop and preempts a pending decision check on a new stop` | 1/1 | The mocked native stop fence blocks an in-flight decision. |

### T10 browser check

A local Playwright run served the production `frontend/dist` over an ephemeral loopback port. Chromium 156.0.8078.79 used a viewport height of 820 px, reduced motion, hidden pet and plain-icon preferences. At each width the test used Tab and Enter to start the offline sample, inspect evidence, start an agent preview and stop it without approving. It measured the document and horizontally scrollable containers at Welcome, evidence with private draft, one-time approval and stopped preview.

| Widths in CSS pixels | Views checked | Horizontal overflow | Console or page errors | External requests |
|---|---:|---:|---:|---:|
| 320, 375, 768, 900, 1024, 1360 | 24/24 | 0 | 0 | 0 |

The browser observations apply to those four views and six widths. The separate unit run printed three jsdom notices about missing canvas `getContext()`. No test configuration or timeouts changed.

## Next

- **Developer A** — Physical Windows Checks 1–7 on the Dell Inspiron 15 3535 remain **PENDING / UNVERIFIED**. Start with placement and click-through. Trusted human interaction, platform accessibility including VoiceOver and native tray behavior still require hardware evidence.
- **Developer B** — Confirm backend CI. The `backend/api/tests/test_voice.py` conflict was open at `01fd9cc`. [#63](https://github.com/SAMEERARIF43/pikachu/pull/63) subsequently reported a fix at `5bb2aaa`. No backend tests ran in this verification. The T09 tests prove client suppression after reload. Durable deletion on process restart and T11 worker cost and deadline enforcement require backend evidence.
- **Both** — Close Milestone 3.5 before enabling recording. The route checks call the shared selector with fixtures. No CLI, file, MCP, UIA or vision operation ran. The 503 cases verify the client response, and #60 supplies the actual operator-switch evidence. Complete the [joint candidate checks](../docs/TEAM_BUILD_PLAN.md#6-joint-exit-gates-both-owners-sign-off-together), release reviews and separate execution authorization before any live action.
