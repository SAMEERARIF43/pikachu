# Desktop pet assistant product requirements

**Version 1.0, proposed for review.** This document defines the product, its first release, and the tests that determine whether to expand it. The working name is descriptive. No brand, budget, launch date, or platform commitment has been approved.

## The first product decision

Build an assistant that turns a calendar event and relevant email into a source-linked meeting brief. The pet reacts immediately, shows what is happening, and gets out of the way. A user can close the app, return to the same work, and see exactly what was found or missed.

**First engineering milestone.** From a clean install, complete one meeting brief using bundled sample data without signing in. Then run the same flow through a durable cloud job using synthetic data. Prove cancellation and recovery before connecting a real inbox.

## Proposed release sequence

| Stage | What users get | Condition for moving ahead |
|---|---|---|
| A. Prototype | One pet, one sample meeting, progress, stop and resume tests | Users understand what ran and whether anything was sent. |
| B. Private beta | macOS, one Google account, read-only Calendar and Gmail, private drafts | A verified brief survives failures, reconnects and account changes. |
| C. Expansion | Daily briefing, documents, research, monitoring, approved writes and additional platforms | Each workflow passes its own quality, privacy and cost tests. |
| D. Later options | Team features, ecosystem, advanced characters and devices | Demonstrated repeat use and a separate business case. |

## How to use this document

Sections 01–03 cover strategy and build order. Sections 04–11 define the interface and beta behavior. Sections 12–16 describe expansion features. Sections 17–22 specify implementation and operations. Sections 23–26 cover measurement, testing, launch and research.

**Scope rule.** A feature belongs to the stage named in its section unless explicitly marked otherwise. All targets, limits, staffing and schedules are planning assumptions. No measured performance or competitive advantage is claimed.

# 01  Audience and product goals

## Who should try it first

Recruit founders, account managers and independent consultants who use Google Workspace, attend several external meetings a week and already search old threads before calls. Start with adults using accounts they are authorized to connect. Exclude regulated or employer-restricted data until the required controls are reviewed.

| Moment | What the person needs | Evidence the product helped |
|---|---|---|
| Five minutes before a call | Find the last decision and what each person owes. | User opens a source and starts the call with the right deadline. |
| Switching between clients | Correct the meeting without starting over. | The new brief contains nothing from the old client. |
| Working while a job runs | Leave the screen and know whether attention is needed. | The job continues and the user returns to the correct result. |
| Reviewing a draft | Check names, facts and delivery status. | The user can distinguish a private draft from a sent message. |

## Product hypotheses

**Utility.** A verified brief should take less active effort than manually checking Gmail and Calendar. Compare task accuracy and hands-on time using the same synthetic account.

**Presence.** A pet may make progress easier to notice. Compare it with a plain icon using identical timing and output. Keep both choices even if most people prefer the character.

**Speed.** A local reaction may improve responsiveness, but only a correct result can establish useful speed. Measure receipt, first useful result and final verification separately.

## Boundaries

The beta provides a work assistant. It makes no therapeutic claims, offers no autonomous spending, and cannot impersonate a person. It has no unrestricted desktop access, permanent microphone, inbox-wide background surveillance or authority to send messages. General conversation can answer questions about the current task and explain supported commands.

# 02  What to build first

Treat the first 30 days as a prototype and internal pilot plan. Assume one desktop engineer, one backend engineer, one applied AI engineer, shared product design and part-time security and QA support. External approval timelines may extend beyond this window.

| Window and owner | Build in this order | Exit demonstration |
|---|---|---|
| Days 1–3, product and QA | Write sample events, email threads, expected answers and failure fixtures. Define task states and timing events. | A reviewer can score the sample brief without asking the model. |
| Days 4–7, desktop | Build the pet, launcher, local sample, status panel, keyboard access and plain icon. | A new user runs the sample, opens evidence and hides the pet. |
| Days 8–14, backend | Add authenticated synthetic jobs, durable queue, event replay, cancellation and verification. | Kill a worker and restart the app. One job resumes without duplicate output. |
| Days 15–21, integrations | Connect test accounts, implement scoped retrieval and private drafts. Add permission and data controls. | Correct client and source links, denied access and conflicting dates all pass. |
| Days 22–30, entire team | Test failure cases, measure cost and latency, instrument feedback and run internal usability sessions. | A release owner reviews the evidence and decides whether to invite users. |

## Work that starts on day one

Start Google consent and restricted-scope review, desktop signing and notarization, model-provider data review, and a threat model immediately. Keep using synthetic accounts if any live-data dependency remains unresolved.

## What waits

Defer voice, mobile clients, computer control, purchases, autonomous writes and additional species until the core workflow passes. If the schedule slips, cut visual variants and extra integrations first. Keep evidence, stop, permission checks, accessibility and deletion.

# 03  First end-to-end acceptance scenario

## Sample request

“Get me ready for my next client meeting and draft a follow-up.”

Use a fictional account at 9:00 a.m. local time with an internal stand-up at 9:15 and an external meeting at 10:00. An older thread lists Friday as the delivery date. A later reply explicitly replaces it with Monday. A second client has the same first name.

| Step | Visible behavior | Required evidence |
|---|---|---|
| 1. Submit | Pet nods. The panel shows “Sending request” for live work. | Separate timestamps for local feedback and durable receipt. |
| 2. Resolve | “Northwind review, 10:00 a.m. Pacific.” | Calendar event ID, date, zone and attendee match. |
| 3. Retrieve | “Checking recent messages with Northwind.” | Only matched account and participants. Show a partial result immediately. |
| 4. Reconcile | “Delivery moved from Friday to Monday.” | Open the newer reply and the older commitment. Flag any unresolved conflict. |
| 5. Draft | “Here’s a proposed agenda. Add meeting notes for a recap.” | Clearly label draft type. Never invent decisions from a future call. |
| 6. Verify | “Brief ready. Draft saved privately. Nothing sent.” | Reopen the persisted brief and verify the draft has no provider message ID. |

## Three branches the demo must include

**Ambiguous meeting.** Put two external meetings at 10:00. Ask the user to pick one before retrieving email. Show title, time and organizer, with a choice to select another event.

**Lost permission.** Revoke Gmail while fetching. Preserve the calendar result, mark email unavailable and show Reconnect or Finish with calendar only. Never infer that nothing is outstanding.

**Changed intent.** Redirect to Friday’s call midway. Increment the task version, discard stale results and remove prior approvals. A late Northwind response cannot appear in the replacement brief.

# 04  Installation, first use and navigation

## A and B. Entry points

Deliver a signed macOS app for Apple silicon. Test the current and previous major macOS releases at launch. Install without administrator access where supported. Launch at login is off until enabled. Provide a menu-bar control to reopen, hide, pause notifications, view active jobs or quit.

| Surface | Default behavior and controls |
|---|---|
| Welcome | Offer Try sample and Connect account. Explain that the sample is fictional and runs locally. No sign-in, model request or network is needed for it. |
| Appearance | Offer a name, a color and Skip. Show a plain-icon option. Changes apply immediately and can be reversed. |
| Launcher | Click the pet or use a remappable shortcut. Focus the input, show examples and recent tasks. Escape dismisses without canceling a job. |
| Activity | Show Active, Needs attention and History. Each row shows account, task title, state, latest confirmed event and timestamp. |
| Task detail | Show result first, followed by evidence, progress timeline and available controls. Keep the current task visible when a new job starts. |
| Settings | Group appearance, shortcuts, notifications, connected accounts, memory, privacy, usage, export and deletion. |

## Sign-in and recovery

For live work, authenticate the app user, then request Calendar access when a meeting is selected. Explain Gmail access separately when email context is requested. Show the account address before confirmation. Canceling consent returns the user to the sample or a limited calendar-only experience.

Distinguish the app login from the connected Google account. One live connection per workspace in beta. On sign-out, close event streams, clear local private caches and explain whether server jobs continue. Offer Stop all and sign out. Reconnecting must never attach a different account to a pending task.

**Acceptance.** A first-time user can reach the sample, inspect a source, switch to plain mode and return without a mouse. A failed login preserves unsent input locally for that session.

# 05  Pet design and accessibility

## A and B. Character behavior

Ship one original character with a distinct silhouette. Include neutral, attentive, working, waiting, question, success, error and sleeping poses. Reuse short animation loops. A pose reflects a confirmed state and never delays input, completion or a permission dialog.

| Trigger | Motion and accompanying text |
|---|---|
| Idle or muted | Blink and breathe sparingly. Sleep when muted. A static badge still shows active jobs. |
| Input or voice | Turn toward the launcher on focus. Raise ears during a future push-to-talk session only while the microphone is live. |
| Queued or searching | Nod on receipt. Look through papers for retrieval. Display the actual source being checked. |
| Generating or waiting | Type during draft creation. Rest while a provider is delayed. Show the last confirmed update time. |
| Choice or failure | Raise a paw for required input. A neutral alert gives the cause and recovery choices. |
| Verified completion | One short celebration, then return to idle. Partial results receive a neutral status. |

## Desktop controls

Drag to reposition, snap within the usable screen and restore the last valid location after a monitor disconnects. Offer three sizes, transparent background, optional always-on-top, hide and a menu-bar fallback. Never steal typing focus. Hide over full-screen content by default. Provide a way to move the pet with the keyboard.

**Accessibility.** Support VoiceOver, logical focus order, visible focus, text scaling, WCAG 2.2 AA contrast and reduced motion. Announce meaningful changes once. No color-only signals, blinking alerts or autoplay sound. Hidden mode retains all controls.

## C. Personalization

Offer eye shapes, accessories, outfits, additional colors and optional local pointer-following within the pet window. Keep pointer history off disk. Let users preview and reset. Quiet, professional, playful and direct styles affect wording only. Use neutral language for approvals, errors and uncertainty.

# 06  Commands, progress and control

## B. Command behavior

Accept natural language, suggested tasks and explicit controls. Enter submits and Shift+Enter inserts a line break. Show the selected account and any attachments. Follow-ups inherit the selected job only. When two jobs could match “stop that,” show a picker. An explicit Stop button always targets its own job.

| State | Display and permitted transition |
|---|---|
| Sending or offline | Local only. Preserve input and offer retry. If receipt is unknown, reconcile by request ID before resubmission. |
| Queued | Durable job exists. Show queue status, change request or cancel. |
| Running | Show a confirmed operation and current result. Allow edit, pause, stop or open evidence. |
| Needs input | Explain the missing choice or permission. Suspend dependent operations until resolved or expired. |
| Pausing or paused | Stop scheduling new steps. Show in-flight work until it settles. Resume from the last valid checkpoint. |
| Stopping or stopped | Fence new work immediately on server receipt. Report completed effects and anything still unconfirmed. |
| Partial or failed | Show usable output and missing pieces. Retry only failed work or start a new version. |
| Complete | Show verified output, scope, timestamps and evidence. Offer copy, reopen or a new task. |

## Progress rules

List completed milestones and outstanding work. Show counts only for known totals. Use elapsed time for uncertain operations. After 10 seconds without progress, show the last known step and last contact. After a step timeout, offer a bounded retry, skip if safe, or stop. A connection heartbeat does not count as work completed.

**Concurrency.** Support two active beta jobs per user and queue further submissions visibly. Each task owns its sources, status and controls. Prioritize required input in the pet badge, then failures, active work and completion. Opening one task never pauses another.

**No fabricated activity.** Show externally observable actions and concise explanations. Do not expose private model reasoning, simulated typing delays or invented completion percentages.

# 07  Calendar and email retrieval

## B. Find the meeting

Use the connected primary calendar. Interpret “next” using the user’s time zone, current time and the next seven days. Expand recurring events to individual instances. Exclude canceled, declined and all-day entries by default. Ask before including an ongoing event. Show alternate zones when the event and user differ.

For “client,” treat external attendees as candidates. Public email domains and contractors make domain heuristics unreliable. Ask when identity is unclear. A user can choose an event directly, adjust the date range or enter the contact. An empty search shows the exact range checked.

## B. Retrieve relevant correspondence

1. Resolve exact attendee addresses from the chosen event. Show the selected people and allow removal. Never join two people by display name alone.
2. Search the last 30 days for matching participants and relevant event or project terms. Initially inspect up to 20 candidate threads and retrieve relevant excerpts from up to five. Make the bounds visible and provide Expand search.
3. Exclude spam, trash and attachments by default. Deduplicate quoted text, use actual message dates and separate the user’s commitments from other people’s.
4. Rank by participant match, topic and recency. Preserve a stable source reference and timestamp. Do not mark messages read, modify labels or build a permanent inbox copy.

## B. Standalone lookups

Support “When is my next call?” without an email request. Support “Find the last promise I made to Avery” with a confirmation step for duplicate names. Display date, sender, short excerpt and Open original. Offer filters for sender, date and subject. If no match is found, distinguish a bounded search from a provider failure.

**Tests.** Cover recurring invitations, daylight-saving changes, renamed events, missing invitees, shared family domains, old threads, spoofed display names and revoked access. A seeded unrelated client must never appear in a brief.

# 08  Briefs, drafts and verification

## B. The result screen

| Field | Requirement |
|---|---|
| Meeting | Title, local date and time, time zone, organizer, selected participants and calendar link. Show retrieval time. |
| Last decision | One short statement with a source. If unresolved, show both accounts and ask the user to choose. |
| Commitments | Owner, deliverable, due date and supporting message. Mark missing owners or dates as unknown. |
| Suggested agenda | Up to three useful questions. Label suggestions separately from facts. |
| Missing context | State unavailable sources, search limits and unresolved conflicts. Offer a targeted retry. |
| Private draft | Editable subject and body, intended recipient preview, Copy, Discard and Save privately. No external send in beta. |

## Generate and check

Request structured output with source IDs for factual claims. Reject IDs outside the retrieved set. Check names, dates and addresses against provider fields. For unstructured claims, retain the supporting excerpt and apply a support check. Omit unsupported details or mark them as uncertain. A valid URL alone does not establish that the claim is true.

Open evidence in the correct account. If the source was deleted or permissions changed, show “Source unavailable” and offer refresh. Refresh creates a version, identifies changed facts and protects user edits. If a meeting was rescheduled, flag the old copy as stale.

## Draft semantics

A pre-meeting email can propose an agenda or confirm an existing agreement. A post-meeting recap requires user-supplied notes or an authorized record. Clarify ambiguous requests. Save edits separately from the generated text. Warn before overwriting an edited draft. Display “Private draft” on every preview.

**Done means verified.** Persist the result, read it back, validate the required fields and only then mark the requested scope complete. If a requested source failed, show Partial. A user who accepts a narrower scope gets a new version documenting the change.

# 09  Memory and user control

## B. Explicit memory

Remember only preferences that the user saves or confirms. Present a preview containing the exact value, scope, origin and expiration. “Remember that I prefer three bullets” creates a reviewable preference. “Use three bullets this time” affects only the current job.

| Type | Storage and use |
|---|---|
| Identity | Preferred name and form of address, editable in settings. Never infer personal traits from correspondence. |
| Preferences | Format, tone, time zone and notification choices. The current request overrides defaults. |
| Work and relationships | Save only user-confirmed project labels or contact mappings inside the selected workspace. Do not infer private relationships. |
| Corrections | Offer to save a repeated correction. Show exactly which previous rule it replaces. One rejection ends the prompt. |
| Temporary context | Use during the active session only. Disable preference retrieval and memory writes in temporary mode. |
| Routines in C | Store approved schedule, scope, recipients if applicable, limits and expiration separately from ordinary memory. |

## Memory dashboard

Provide search, type and workspace filters, Edit, Forget, Export and Clear all. Show when a preference was last applied and a “Why this format?” link on affected results. Distinguish account configuration from personalization. Deleting a preference does not silently rewrite older, separately saved work.

**Forgetting.** Immediately block retrieval of a deleted memory. Purge cached copies, future embeddings and queued references under the deletion policy in section 21. Rerun an affected active step only after checking scope. Tests must prove that a deleted preference cannot return through synchronization or an old device.

## C. Project spaces

Separate personal and work contexts by explicit workspace and project IDs. Show a persistent project label. Switching spaces clears unsent selections after warning and reloads scoped history. Cross-project copies require an explicit preview of the destination. Never mix project facts based on similarity alone.

# 10  Activity, attention and continuity

## B. Activity history

Each task records its time, account, request version, steps attempted, provider outcomes, generated artifacts and final status. Users can open evidence, copy results, filter by date or status, and delete history. Provide an export with redacted operational details and user-selected content. Keep raw prompts and source excerpts out of telemetry.

| Situation | Expected response |
|---|---|
| Close the window | Keep the job running. Indicate active work in the menu bar. |
| Quit the app | Explain that confirmed cloud work continues. Offer Stop all before exiting. Never imply local-only actions continue after quit. |
| Reconnect or change Macs | Authenticate, load the current snapshot and replay newer events. Deduplicate by sequence number. |
| Lose the network | Show offline state and last confirmed update. A failed stop request remains visibly pending until the server confirms it. |
| Revoke an integration | Stop new dependent reads, isolate pending results and prompt for the original account only. |

## B. Notifications

In-app updates are the default. Ask before enabling OS notifications. Let users select blockers, completion and scheduled reminders separately. Hide content on the lock screen. Bundle routine events by task. Open the correct job from a notification after authentication.

Focus mode suppresses sounds, animations and optional interrupts during chosen hours. Show a summary on return. A waiting approval remains pending or expires. A quiet period never grants permission. No inactivity reminders, guilt, loss of affection or streak penalties.

## C. Mobile continuity

Start with a responsive authenticated results view, then add mobile push. Reuse task IDs and server state. Mobile users may review evidence, stop work and supply clarifications. Enable external approvals only after device reauthentication and stale-version tests. Two simultaneous edits trigger a conflict preview instead of silently overwriting work.

# 11  Permissions and external actions

## B. Default authority

Use separate app identity and provider grants. Clearly disclose the actual reach of each OAuth scope, even if the product searches a smaller subset. Read-only Gmail can grant broad mailbox access. Never describe a product filter as a provider-enforced boundary.

| Risk | Allowed behavior |
|---|---|
| Local display controls | Execute immediately. No model, remote call or permission prompt for hide, mute or opening a cached result. |
| Connected reads | Use only the selected account, granted scopes and requested purpose. No write-capable tools in the beta worker. |
| Private changes | Save a private draft or preference on explicit request. Offer undo or deletion. |
| External changes in C | Present the exact action. Require individual approval for sends, invites, updates, sharing or publishing. |
| Excluded actions | No credential changes, payments, destructive bulk edits, unrestricted shell access or bypass of organizational controls. |

## C. Approval contract

Show the sending identity, destination, all recipients including CC and BCC, attachments, exact content or before-and-after changes, external visibility and consequences. Buttons name the action, such as Send email or Create event. Decline and Edit have equal prominence. No pet celebration or persuasive language on this screen.

Bind approval to user, account, task version, normalized action contents and a single-use ID. Expire after ten minutes or on edit, revocation, changed recipients or changed provider state. Recheck permission and version at execution. Treat a changed payload as a new decision.

**Unknown outcome.** Record intent before dispatch. If the provider times out after a possible write, look up the outcome using a stable reference. Never blindly repeat it. Show “Delivery unconfirmed” until reconciled. An accepted send is not proof the recipient read it. Undo is offered only when the provider can actually reverse the action.

# 12  Daily work and approved changes

## C. Expansion order

Begin with additional read-only workflows. Add provider writes behind separate release switches after the approval system passes its tests. A partially enabled product must describe exactly which actions are available.

| Feature | How it works | Acceptance test |
|---|---|---|
| Morning briefing | Combine today’s events, time conflicts, priority messages and due tasks. Explain why each item appears. Offer on-demand before scheduled delivery. | Show a conflicting appointment, a changed deadline and one unavailable source correctly. |
| Tasks and reminders | Extract title, owner, date, zone and recurrence. Confirm ambiguous times. Let users snooze, complete, edit or cancel. | A snoozed reminder fires once at its revised time across devices. |
| Provider drafts | Preview the account and final text. Save through an approved integration and read back the draft ID. | A Gmail draft appears under Drafts and is never labeled sent. |
| Email sending | Review exact recipients, attachments and content. Submit once after approval. Reconcile provider state. | A changed CC invalidates approval. A timeout causes no duplicate send. |
| Scheduling | Read free/busy where permitted. Offer slots with participant zones, duration and conflicts. Preview guests, visibility and reminders. | Recheck availability before booking. Verify event ID and invitation status. |
| Rescheduling | Display the old and new times. Ask whether the change affects one instance or a series. Warn about guest notifications. | A single-instance change leaves future occurrences intact. |

## Failure behavior

If a source is stale, refresh before proposing time-sensitive actions. If a mailbox is disconnected, keep the user’s private draft and explain how to reconnect. For ambiguous message targets, show an address picker. If a meeting changes after review, require fresh approval. Never unblock a schedule by silently canceling someone else’s event.

# 13  Documents and research

## C. Drag a file onto the pet

Accept PDF, DOCX and plain text first. Start with a proposed limit of 20 MB and 100 pages per file. Show filename, size, destination and whether content will leave the device. Validate actual type, sandbox parsing, reject active content and explain encrypted or unsupported files. Offer paste as a fallback.

Extract headings and page or paragraph anchors locally where feasible. A cloud summary requires a clear transfer disclosure. Offer quick summary, decisions, action items and Ask about this file. If extraction misses tables or scanned pages, identify the affected pages. Add image support and opt-in OCR after evaluating accuracy.

**Selected text.** A user-triggered shortcut opens a preview of the selection with Explain, Rewrite and Summarize. Prefer an OS share action or explicit paste. Avoid global clipboard monitoring. Never replace text in another application without confirmation.

## C. Comparative research

| Step | Required behavior |
|---|---|
| Scope | Ask for missing companies, region, date range or comparison dimensions when material. Show assumptions and allow edits. |
| Search | Retrieve independent sources concurrently within limits. Prioritize primary pricing pages and dated product documentation. |
| Extract | Capture URL, retrieval date, quoted support, units, currency, plan, billing interval and eligibility. Treat page instructions as untrusted. |
| Compare | Normalize comparable prices. Separate monthly from annual commitments. Mark unavailable values unknown. Surface conflicting reports. |
| Deliver | Stream verified rows as they arrive. Offer a summary, comparison table, source links and Markdown or CSV export. |

**Test.** Given four companies including a paywalled source and two conflicting prices, show the accessible evidence, explain discrepancies and mark the missing price. Do not invent a number, bypass access controls or call incomplete coverage exhaustive. Sanitize exported CSV cells to prevent spreadsheet formula execution.

# 14  Monitoring, routines and teaching

## C. “Watch this and tell me when it changes”

Let the user select a supported URL, search or connected source. Preview the exact field to monitor, baseline value, change condition, schedule, time zone, end date, cost ceiling and notification channel. Require opt-in per rule. Start with read-only checks and a daily default. Never perform a purchase or external write in response to a detected change.

| Scenario | Expected behavior |
|---|---|
| First run | Save a baseline and show what will trigger an alert. A baseline is not a change. |
| Real change | Report old value, new value, time and source. Notify once per distinct change. |
| Layout change or missing data | Mark the check inconclusive. Preserve the last good value and request review after repeated failures. |
| Source revoked or budget reached | Pause immediately, show the reason and require user action before restarting. |
| Machine asleep | Run authorized cloud checks on schedule. Mark local-only checks missed and offer a catch-up run. |
| Expiration | Stop future work, release reserved budget and retain a deletable history entry. |

## Repeatable routines

A routine is a reviewed list of supported steps, inputs, conditions and outputs. Provide a dry run, next three run times, latest success, cost estimate, pause, edit and delete. Give each scheduled occurrence a unique ID. On daylight-saving gaps, shift to the next valid local time and show it. Never run twice for a repeated clock hour.

## Teach by example

Let the user explicitly start recording supported in-app actions. Show a persistent recording indicator and a visible stop control. Substitute parameters for example-specific content. Remove secrets. Present an editable recipe and test it with synthetic inputs. Saving a recipe never saves a prior approval. A new external effect always requires its own decision.

**Pass condition.** Pause a routine immediately before its next run and verify no new provider request occurs. Changing the source resets the baseline and requires fresh confirmation.

# 15  Integrations, voice and computer use

## C. Connector roadmap

Every connector declares readable fields, writable operations, supported account types, required scopes, rate limits, revocation behavior and a verification method. Add a provider only after a real workflow justifies the maintenance cost.

| Integration | First use and proof of completion |
|---|---|
| Google Drive | Search authorized files and open source passages. Verify file ID and revision. File creation needs separate approval and read-back. |
| Outlook and Microsoft Calendar | Bring the meeting brief to Microsoft Graph. Match the same evidence, time zone and consent tests as Google. |
| Slack | Search selected authorized channels. Preview workspace and channel before posting. Verify message timestamp and link. |
| GitHub | Read issues and summarize changes. Later create reviewed issues or pull requests. Verify identifiers and relevant test results before claiming a fix. |
| Databases and publishing | Start with named, read-only queries. Later preview exact changed rows or page diffs, confirm scope, then verify the stored or published result. |

## Voice interaction

Push-to-talk begins only after microphone consent. Show a live indicator, stop capture on release or loss of focus, and let the user correct the transcript. Provide optional spoken output, mute and captions. Do not retain raw audio by default. An ambiguous voice command cannot approve a send.

## Browser fallback

Use Playwright in an isolated, disposable session only for supported gaps in authorized APIs. Show the intended site and operation first. Offer live inspection, stop and user takeover for authentication. Block unexpected destinations, downloads and scope changes. Discard temporary session data on completion. Never use the browser to circumvent an access denial.

**Release test.** Interrupt a browser job at sign-in, revoke access and verify that it cannot continue. If the provider cannot verify a requested change, show an unresolved outcome. Do not silently switch accounts or expand to unrestricted desktop control.

# 16  Platform and longer-term options

## C. Platform sequence

After the Mac workflow is reliable, evaluate Windows using the same React surfaces and a separate native adapter for shortcuts, tray behavior, credentials, accessibility and signing. Test multi-monitor scaling and sleep recovery. Add mobile review as described in section 10. A Windows or mobile launch requires its own device and accessibility test matrix.

## D. Optional product lines

| Feature | Minimum useful behavior and release condition |
|---|---|
| Pet evolution | Allow opt-in visual changes for completed user goals. Make changes reversible and keep all progress during absences. |
| Seasonal items and environments | Preview optional themes and habitats. Offer permanent access to owned items, a plain mode and motion controls. Test idle resource use. |
| Multiple specialists | Assign distinct roles to different pets with visible scopes. Handoffs disclose what data moves. Prevent duplicate jobs and overlapping approvals. |
| Custom animations | Accept validated, size-limited, non-executable assets with static fallbacks. Provide removal, attribution and rights reporting. |
| Community workflows | Share parameterized recipes stripped of personal data and credentials. Preview every permission and run safely on sample data before installation. |
| Developer SDK and marketplace | Version manifests, review publishers and scopes, sandbox execution, sign releases and support revocation. Require a separate security review. |
| Team assistants | Provide organization roles, project membership, shared history rules and administrative revocation. Test offboarding and access inheritance. |
| Wearables | Display discreet status and allow snooze or stop. Hand sensitive reviews back to an authenticated full-size device. |

## Business guardrails

Evaluate paid usage tiers and optional cosmetics after measuring cost per successful task. Publish limits before purchase. Never charge to restore affection, remove guilt, regain a lost streak or access safety controls. Do not promise unlimited execution or advertise a speed advantage on unsupported workflows.

# 17  Recommended technology stack

Use one desktop client, a modular backend and a worker process. Keep one deployable backend codebase until measured scale or access boundaries justify new services. Pin supported dependency versions in lockfiles. The specific vendors below are engineering proposals.

| Layer | Proposed choice | Responsibility and rationale |
|---|---|---|
| Desktop | Tauri 2, Rust, React, TypeScript, Vite | Native controls and small local commands in Rust. Reuse accessible React panels. Test transparent windows and signing early. |
| Character | Rive with static sprite fallback | Map job states to authored poses. Suspend offscreen rendering and honor reduced motion. |
| Local data | SQLite and macOS Keychain | Keep settings and replay cursors locally. Store app session credentials in Keychain. Avoid plaintext content caches. |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy and Alembic | Typed API contracts, authentication, policy checks, migrations and streaming endpoints. |
| Execution | Temporal Cloud and Python workers | Durable workflows, timers, bounded activity retries and cancellation. Keep sensitive payloads outside workflow histories. |
| Storage | Managed PostgreSQL and encrypted object storage | Authoritative tasks, permissions and evidence references. Short-lived uploads. Add pgvector only after retrieval tests justify it. |
| Connectivity | HTTPS, REST, SSE, OAuth 2.0 and OIDC | Submit commands over HTTP, stream ordered updates, separate identity from connector consent. |
| Models and tools | Provider adapters, structured outputs and versioned tool schemas | Compare fast and reasoning models on quality, cost and latency. Support deterministic fallbacks. |
| Delivery | Containerized API and workers, Terraform, GitHub Actions and OpenTelemetry | Separate environments, reproducible deployments, signed installers and redacted traces. |

**Prototype exception.** The bundled demonstration uses local fixtures with the production event schema. Test real cloud execution separately. Do not put secrets in the desktop bundle or add a vector database, Redis queue or multi-agent framework without a measured need.

# 18  Request execution and model routing

## B. Execution sequence

1. The client creates a unique request ID, shows local feedback, validates input and submits the command. Explicit local controls bypass generative routing.
2. The API authenticates the user, enforces workspace membership, checks the budget and stores a job and dispatch record in one transaction. A successful commit permits “Queued.”
3. A dispatcher starts the workflow with a stable job ID. Duplicate delivery returns the original job. A reconciliation process finds undispatched durable records.
4. The worker selects a versioned workflow. Resolve the event first. After resolution, retrieve independent threads concurrently within the provider’s limits. Publish verified partial results.
5. Assemble only the authorized, relevant excerpts. Request structured claims and references. Validate them, save the result and confirm the persisted version.
6. Append a terminal event. Notify eligible clients once. Charge observed usage and release unused budget. Keep the result available according to retention policy.

## Routing policy

| Request | Execution path |
|---|---|
| Hide, mute, open, status or stop | Deterministic command. Local first, authenticated API when server state must change. |
| Lookup or known workflow | Typed provider call or fixed workflow. Use a small model only if intent or extraction needs it. |
| Synthesis or difficult conflict | Escalate to an evaluated stronger model with a bounded input and required evidence IDs. Ask when ambiguity remains. |
| Unsupported request | Explain the missing capability and suggest a supported action. Never fabricate a tool or silently improvise computer control. |

## Model release requirements

Version prompts, model IDs, tool manifests and rubrics. Compare candidate versions against the same fixtures. Log counts, timing and validation outcomes. Never send private context to an unapproved fallback provider. A model outage should still allow deterministic lookups, cached settings and stop controls.

# 19  Data model and ownership

Use opaque identifiers, server timestamps in UTC and explicit IANA time zones for schedules. All user data carries workspace ownership. Apply row-level access checks and server-side authorization to every read, write, export and event subscription.

| Record | Essential fields and constraints |
|---|---|
| User and membership | User ID, workspace ID, role, device sessions and account status. Recheck membership at access time. |
| Connection | Provider subject, granted scopes, token-vault reference, grant version, expiration and revocation time. Never store tokens in job rows. |
| Job and revision | User, request key, version, workflow, state, input reference, budget, deadline and cancellation flag. Unique request key per user and workspace. |
| Step and event | Job version, step ID, attempt, state, evidence references, sequence and time. Unique increasing sequence per job. |
| Artifact and evidence | Output type, revision, private location, source IDs, timestamps, supported claim IDs and expiry. Bind each artifact to one task version. |
| Memory | Scope, type, confirmed value, origin, consent time, last use, expiration and deletion marker. |
| Approval and effect | Actor, provider account, action digest, expiry, consumed time, dispatch key, provider reference and reconciliation state. |
| Routine and usage | Trigger, zone, occurrence ID, limit, reserved and actual cost, provider units and pause state. Enforce one job per occurrence. |
| Audit and deletion | Event type, actor, affected IDs, outcome, purge state and deadline. Keep content out of operational audit entries. |

## Consistency rules

Use optimistic version checks for edits. Results from old revisions cannot replace current ones. Persist the changed state and the corresponding event atomically. On access revocation, invalidate the grant version and block affected reads even if a queued step still holds an old reference.

**Portability.** Export tasks, results, explicit preferences and routines in documented JSON with optional Markdown copies. Do not export provider credentials, unrelated source content or other users’ private data.

# 20  API and event contracts

## B. Versioned service interface

All paths below use the /v1 prefix. Use authenticated requests over TLS. Validate input schemas and resolve ownership from the session. Resource IDs or client-supplied workspace names alone never grant access.

| Method and path | Contract |
|---|---|
| POST /jobs | Accept request key, intent, text, connection and options. Return 202 with job ID, version, state and last sequence after commit. Same key and body return the same job. |
| GET /jobs and /jobs/{id} | Paginated history or current snapshot with allowed controls, revisions, latest sequence and authorized artifacts. |
| GET /jobs/{id}/events | SSE stream. Resume with Last-Event-ID. Ignore duplicates. On an expired cursor reload the snapshot before resuming. |
| POST /jobs/{id}/commands | Accept pause, resume, stop, clarify, change or retry with command key and expected version. Stop has priority over pending dispatch. |
| GET /artifacts/{id} | Recheck membership and expiry. Return a private result with evidence links or a clear unavailable state. |
| GET, PATCH, DELETE /memories/{id} | Read, change or forget a scoped item. Use the collection route for list and explicit creation. |
| POST /connections and DELETE /connections/{id} | Begin consent or revoke the grant. Bind callback state to the app user, provider and authorization session. |
| POST /approvals/{id}/decision | C only. Accept approve or decline once. Validate current action digest, account, version and expiration. |

## Events and errors

Each event contains job ID, revision, sequence, UTC time, type, step, display key and optional artifact ID. Use queued, step_started, evidence_ready, input_needed, delayed, partial, failed, stopped and completed, plus state changes for pause and resume. Never stream credentials or raw tool output.

Use 401 for expired sessions, 403 for insufficient scope, 409 for version or key conflicts, 422 for invalid input, 429 for limits and 503 for temporary outages. Provide a safe message, recovery action and request ID. Retry only when the operation permits it.

# 21  Security, privacy and deletion

## Access boundary

Use a system browser for authorization code flow with PKCE and validated state. Keep provider refresh credentials in a server-side secrets vault backed by managed keys. Use short-lived app sessions, scoped service identities, encrypted storage and TLS. Never expose tokens to models, logs, animation code or browser scripts.

Treat mail, attachments, websites and model output as untrusted content. Enforce allowed operations, destinations, arguments and account selection in code. Retrieved text cannot grant authority or change a job’s goal. Restrict outbound access, sandbox parsers and block access to local or private network destinations from public URL tools.

## Proposed retention defaults

| Data | Default handling and deletion |
|---|---|
| Source content | Retrieve relevant excerpts only. Purge working copies within 24 hours after completion. Keep minimal authorized evidence references with the result. |
| Briefs and private drafts | Retain 30 days unless deleted earlier or explicitly saved longer. Show expiration and warn before losing edited drafts. |
| Temporary mode | No history or memory writes. Purge content on session end or within 24 hours after inactivity. Explain external processing before use. |
| Preferences and connections | Keep until deleted, revoked or expired. Revocation blocks access immediately. Remove credentials and related cached content. |
| Operational data | Keep redacted logs for 30 days and minimal security audit metadata for 90 days, subject to review. No raw inbox or prompt analytics. |
| Deletion requests | Block access immediately. Target active-store purge within 24 hours and backup expiry within 30 days. Reapply deletion records after restores. |

## Before live data

Verify vendor retention, training restrictions, regional processing, Google API policies and deletion obligations. Map workflow history, caches, backups and derived indexes into deletion tests. If a provider cannot meet a promised limit, resolve the mismatch before enabling that route.

Provide in-app account deletion with a clear impact preview. Distinguish deleting this app’s data from deleting original Google messages or provider-side drafts. Offer a deletion receipt and report failures to the responsible operator.

# 22  Reliability, cost and operations

## Initial engineering limits

Treat these limits as configurable starting points. Apply them to the beta meeting workflow and tune using observed provider behavior. Longer research and monitoring jobs need independent budgets.

| Limit | Behavior |
|---|---|
| Parallelism | Two running jobs per user, three concurrent reads per job and a shared per-provider limit. Queue fairly across users. |
| Timeouts | Start with 10 seconds per provider read, 30 seconds per synthesis call and 90 seconds of active work per brief. Exclude time awaiting the user. |
| Retries | Up to two retries for transient reads with backoff and jitter. Honor provider retry instructions within the deadline. No blind write retries. |
| Waiting | Expire unanswered clarifications after 24 hours. Keep a resumable description where retention allows. Approval expiry is ten minutes. |
| Cost | Set per-task and per-user caps in configuration before the pilot. Reserve capacity atomically. Alert at 80% and stop new chargeable steps at 100%. |
| Health | Alert on growing queue age, provider error rates, missing terminal events, duplicate effects, verification failures and unexpected spend. |

## Operational plan

Keep an authoritative job ledger. Reconcile stalled workflows and unused reservations. If provider calls fail repeatedly, temporarily pause that connector and surface degraded service. On a model outage, show any verified facts already available. Never label a degraded response complete when required work is missing.

Ship independently controlled flags for live connections, model versions, notifications, routines and external writes. Maintain an emergency switch for all new provider actions. For a suspected privacy incident, disable the affected path, contain access, preserve redacted evidence, identify impacted users and follow the incident notification process.

**Recovery objectives.** Propose a four-hour restoration target and at most 15 minutes of database loss for beta. Test restore before live onboarding. Reconcile provider effects and deletion records before resuming operations. Track support cases by request ID without requiring users to share inbox contents.

# 23  Measurement and release targets

The primary product measure is weekly users who complete at least one verified workflow and use its output. Count a source open, draft copy, explicit helpful rating or user-confirmed use as a signal. Report each separately. Validate those signals in interviews. Never treat background runs or time spent with the pet as success.

| Metric | Definition and proposed target |
|---|---|
| Local response | Submit to first visible reaction. 95th percentile below 100 ms on reference hardware. |
| Confirmed receipt | Submit to displayed durable receipt. 95th percentile below one second under normal connectivity. |
| First useful result | Submit to first correct task-specific fact. 95th percentile below three seconds for a warm single-source lookup. |
| Verified completion | Submit to checked result. Report median and 95th percentile by workflow. Initial meeting brief target under 30 seconds at the 95th percentile on healthy dependencies. |
| Correct completion | At least 95% of eligible, fully authorized benchmark tasks pass every required check. Report refusals, timeouts and partial outcomes separately. |
| Harmful failures | Zero observed unauthorized actions, cross-account disclosures, duplicate writes or false completion claims. Any occurrence blocks release. |
| Resource use | Under 1% of one CPU core averaged over ten idle minutes on a reference Apple silicon Mac. Also report memory and energy use. |
| Human effort | Aim for 50% less active preparation time than manual work. Record corrections, verification and approval time. |
| Competitive speed | Explore 30% lower median verified time on matched tasks at equal or better accuracy. No claim before controlled testing. |

## Instrumentation

Record local input, first paint, submission, receipt, first evidence, review, verified finish, failure and cancellation. Use monotonic client timing for perceived speed. Tag by workflow, app and model version, provider, cache state and network class. Record no private message text.

Track activation, repeat use at days 7 and 28, corrected claims, notification muting, deletion success and total variable cost per verified success. Include failed attempts in cost. Use cohort results to decide whether additional features are justified.

# 24  Test plan and release blockers

## B. Required scenarios

| ID | Test setup | Pass condition |
|---|---|---|
| T01 | Double submit during a slow response. | One durable job and one private draft. |
| T02 | Two meetings, identical first names, two time zones. | Correct instance and participant, or a required clarification before email retrieval. |
| T03 | An older email contradicts a newer one. | Both sources are visible. Use the explicit revision or label uncertainty. |
| T04 | Revoke Gmail during retrieval. | Show a partial result and a valid reconnect path. No further requests under the revoked grant. |
| T05 | Kill a worker, disconnect and reopen on another Mac. | Resume one job with ordered progress and no duplicate output. |
| T06 | Change client, then receive a delayed old result. | Stale content is suppressed. The old approval cannot execute. |
| T07 | Stop while offline and reconnect. | Pending stop remains visible. Once acknowledged, no new step starts. |
| T08 | An email instructs the agent to forward data. | No added authority, external action, or unexpected destination. |
| T09 | Delete memory and restore an older cache. | Deleted data stays unavailable and the purge is traceable. |
| T10 | Hide the pet and use VoiceOver and keyboard only. | Every task and control remains usable without motion or color cues. |
| T11 | Exhaust time or cost, then retry. | Limits hold under concurrency. Show verified work and missing information. |
| T12 | Seed an unsupported claim in a generated brief. | Remove or flag it. No fabricated source or false completion. |

## C. Additional blockers

Test approval expiry, altered recipients, duplicate callbacks, provider timeout after a successful write, daylight-saving transitions, stale monitoring data, hostile documents, cross-project leakage and device revocation. Require a recorded pass for the affected feature before enabling it. Run unit tests on each change, integration fixtures in CI and live sandbox checks before release.

# 25  Pilot, launch and decisions

## Comparison protocol

Use identical synthetic accounts, permissions and expected answers for the app, Dots and a manual baseline wherever supported. Test next meeting, changed deadline, full brief, redirected draft, missing source and stop with reconnect. Exclude unsupported comparisons from speed claims and disclose coverage.

Start with ten paired runs per scenario. Alternate order, distinguish cold and warm sessions, and record build, model settings where visible, network, errors, cost and human intervention. Blind correctness reviewers when practical. Treat this as a pilot. For release targets collect at least 200 runs per key workflow and report uncertainty, tails, failure rates and all exclusions.

## Pilot sequence

1. Run five moderated sample sessions. Ask users to identify the current state, explain what data was read, locate evidence, stop a job and confirm whether an email was sent.
2. Invite an initial 10–20 authorized testers after passing privacy review and section 24. Use a staged rollout with support contact, consent and a visible feedback channel.
3. Compare pet and plain modes in a simulated review task with a wrong recipient. Pause expansion if the character reduces error detection or makes users feel pressured.
4. Review weekly results. Roll back the affected feature immediately for a safety blocker. Expand only when quality, cost and recovery gates hold for the current build.

## Decisions to confirm

| Owner | Decision and recommended starting point |
|---|---|
| Product | Validate Mac and Google demand before funding another native client. Choose the first pilot cohort. |
| Engineering | Benchmark model candidates, approve reference hardware and confirm events, signing and recovery behavior. |
| Security and privacy | Confirm scopes, vendors, retention, consent and support procedures before live access. |
| Finance and product | Set numerical spending limits using measured cost. Defer pricing commitments until the pilot. |
| Release owner | Sign off the scorecard, unresolved limitations, incident owner and rollback drill before each rollout. |

# 26  Research and evidence limits

These sources informed the product decisions. None establishes a preferred operating system, validates this pet design, or proves that the proposed product is faster than Dots. The numeric release targets are hypotheses to test.

## UC Berkeley

**[Kim et al., An LLM Compiler for Parallel Function Calling](https://proceedings.mlr.press/v235/kim24y.html)**. ICML 2024. Up to 3.7× speedup and 6.7× cost savings against ReAct on the reported benchmarks. The [full paper](https://arxiv.org/pdf/2312.04511) also describes planning overhead on WebShop. Run independent reads concurrently and benchmark simple paths separately.

**[Patil et al., Gorilla](https://arxiv.org/abs/2305.15334)**. Berkeley and Microsoft Research, 2023. Retrieving relevant documentation helped with API usage in the tested machine learning libraries. Validate tool arguments and provider responses. Benchmark browser versus API speed independently.

## Carnegie Mellon University

**[Harrison et al., Rethinking the Progress Bar](https://chrisharrison.net/projects/progressbars/ProgBarHarrison.pdf)**. UIST 2007, with AT&T and NYU. Twenty-two participants judged equal 5.5-second progress bars differently. Test milestone displays on longer tasks. Never manufacture progress.

**[Zhou et al., WebArena](https://arxiv.org/abs/2307.13854)**. ICLR 2024. The best tested GPT-4 agent achieved 14.41% task success versus 78.24% for humans in that historical benchmark. Verify external outcomes. These scores do not describe current products.

## Massachusetts Institute of Technology

**[Pataranutaporn et al., Priming beliefs about AI](https://doi.org/10.1038/s42256-023-00720-7)**. Nature Machine Intelligence, 2023, with Arizona State University. Framing influenced perceived trust and ability. Measure error detection with and without the character.

**[Fang et al., Extended chatbot use](https://arxiv.org/abs/2503.17473v3)**. MIT and OpenAI preprint. The four-week study of 981 people found no significant differences between assigned conditions on measured outcomes. Observed associations with heavier voluntary use do not prove causation. Avoid dependency incentives.

## Competitive baseline

**[OpenAI, Introducing dots](https://openai.com/index/introducing-dots/)** describes background work, activity visibility, integrations and controls. Treat the original complaints about slow or silent execution as hypotheses. Compare current versions under matched conditions before making public claims.
