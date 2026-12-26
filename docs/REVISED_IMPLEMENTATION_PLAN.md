# AI Desktop Pet — Revised Product Implementation and Integration

**Document precedence** (highest first) — [PRD](PRD.md) for product requirements and non-negotiable safety → [v2 roadmap](IMPLEMENTATION_PLAN.md) for phases and dependencies → [companion design](REVISED_IMPLEMENTATION_PLAN.md) for UX and integration architecture → [team plan](TEAM_BUILD_PLAN.md) for ownership, milestone order and live status. Earlier documents govern conflicts.

## 1. Companion-first experience

Our goal is to build a small, intelligent desktop companion that:

- Lives directly on the user's desktop.
- Sits on the right side of the screen.
- Observes permitted user activity.
- Understands basic work context.
- Provides useful feedback and suggestions.
- Helps users perform selected tasks.
- Generates daily activity summaries.
- Interacts through a simple, attractive interface.

The application must feel like a personal desktop companion, not another traditional chatbot or full-screen productivity dashboard.

Preserve all previously implemented and planned functionality.

## 2. Review the Existing Repository

Before making changes, read:

- AGENTS.md
- PRD.md
- IMPLEMENTATION_PLAN.md
- REVISED_IMPLEMENTATION_PLAN.md
- README.md
- Existing frontend implementation.
- Existing backend implementation.
- Shared contracts and fixtures.
- Existing tests and Git history.

Identify:

- Completed functionality.
- Partially implemented functionality.
- Missing functionality.
- Existing architectural problems.
- Disconnected frontend and backend components.
- Features that require modification to match the revised product direction.

Do not rebuild working components.

Resolve conflicts using the document hierarchy above. Record implementation evidence in the team plan.

Create an internal implementation checklist and proceed with actual development.
Do not stop after producing a plan.

## 3. Preserve the Technology Stack

Continue using the existing technologies:

### Frontend

- React.
- TypeScript.
- Vite.
- Existing styling and component architecture.

### Native Desktop

- Tauri 2.
- Rust.
- Native window management.
- Operating-system activity APIs.

### Backend

- Python.
- FastAPI.
- Pydantic.
- SQLAlchemy.
- Alembic.
- PostgreSQL for backend persistence where required.

### Local Storage

- SQLite for local activity history and preferences.
- Secure operating-system credential storage.

### Communication

- REST APIs.
- Server-Sent Events for live updates.
- Existing shared TypeBox and JSON Schema contracts.

Keep frontend and backend responsibilities clearly separated.

Preserve the existing repository structure wherever possible. Make structural changes only when necessary and document them.

## 4. Build the Native Desktop Pet

The desktop pet is the primary interface of the application.

Implement or improve:

- A small transparent desktop window.
- Frameless window appearance.
- Default placement on the right side of the screen.
- Configurable always-on-top behavior.
- Dragging and repositioning.
- Screen boundary detection.
- Position persistence.
- Multi-monitor compatibility.
- Hide and restore functionality.
- System tray integration.
- Optional startup on system login.
- Clean application shutdown.

The pet should not unnecessarily steal keyboard focus or interrupt the user's work.

Support click-through behavior where appropriate without making the pet inaccessible.

Test actual native window behavior rather than relying only on browser previews.

## 5. Improve Pet Design and User Experience

Create a polished, friendly, minimal desktop companion.

Support the following visual states:

- Idle.
- Active.
- Working.
- Thinking.
- Sleeping.
- Listening to user interaction.
- Task completed.
- Notification.
- Error.
- Tracking paused.

Connect these states to actual application events.

Do not display random working animations when no task is running.

Preserve existing pet assets and user-selected character designs.

Use lightweight animations and avoid unnecessary CPU or memory consumption.

Support reduced-motion settings and a static icon mode.

Keep the interface clean, modern, responsive, and consistent.

## 6. Implement Pet Interaction

When the user clicks the pet, open a compact interaction panel.

Include:

- Chat input.
- Current activity.
- Recent feedback.
- Active tasks.
- Daily summary.
- Settings.
- Pause and resume tracking.
- Close or minimize controls.

Keep the panel compact by default. Open the Phase 0 workspace for detailed evidence review and private draft editing. Hide/Remove immediately clears only the companion. Restore it from the tray or with `Ctrl+Shift+P` without interrupting active jobs.

Allow users to interact with the AI companion through natural language.

Example requests:

- What have I done today?
- How much time did I spend coding?
- Summarize my recent activity.
- What was I working on earlier?
- Help me organize my tasks.
- Prepare a summary of today's meetings.

Use real available activity data rather than fabricated information.

## 7. Implement User Activity Tracking

Build a privacy-conscious native activity tracking system.

Track supported and explicitly permitted information, including:

- Active application.
- Application switching.
- Time spent in applications.
- Work sessions.
- Idle and active periods.
- Session start and end times.
- Application categories.
- Optional project context when explicitly available and authorized.

Example:

If the user spends 45 minutes in VS Code, record the application and active duration.

Do not claim to understand the actual code written unless authorized project context is available.

Implement:

- Activity collection service.
- Activity event normalization.
- Session aggregation.
- Idle detection.
- Duplicate event prevention.
- Accurate duration calculation.
- Local persistence.
- Tracking pause and resume.
- Application exclusion rules.

### Activity privacy boundary

Activity tracking starts off. Before observing an interval or deriving any label, require explicit tracking consent, check Privacy Pause and app exclusions, then apply the mandatory blocklist. Auto-pause for password managers, banking, private or incognito browsing, DRM-protected surfaces and any unknown, mixed or unclassifiable context. Missing safety signals fail closed. Discard the affected interval without deriving a label.

**Activity tracking must never collect raw window titles, full URLs, paths, query strings, fragments, screenshots, keystrokes, clipboard contents, credentials, private messages or document content.** Consent cannot override this prohibition. It applies to buffers, storage, logs, summaries and feedback.

Sanitized labels require a separate opt-in, off by default. Only after all gates pass may structured metadata yield an approved base domain such as `github.com` or `youtube.com`, or an exact allowlisted project or workspace name. Never parse a title or URL to get a label. Leave safe activity unlabeled if no permitted label exists. Do not backfill earlier intervals or label AFK time.

Make activity tracking transparent and user-controlled.

If the operating system restricts activity collection, report the limitation and provide a supported fallback. Do not bypass operating-system security restrictions.

## 8. Implement Local Activity Storage

Use the authenticated, user- and workspace-scoped SQLite WAL ledger in `backend/api/` for activity, consent and derived recaps. The separate legacy `activity.db` must never become a second writer or consent authority.

Support appropriate records for:

- Activity events.
- Application sessions.
- Daily activity totals.
- User preferences.
- Excluded applications.
- Tracking consent.
- Generated summaries.
- Synchronization state where required.

Implement:

- Database initialization.
- Schema migrations.
- Reliable writes.
- Duplicate prevention.
- Date and time handling.
- History retrieval.
- Configurable retention.
- Activity history deletion.
- Recovery after application restart.

Keep activity capture, aggregation and coaching local. Send only sanitized observations to the authenticated loopback API. No external provider or feedback upload may receive tracking data. Hard deletion clears intervals, derived recaps and pending observations and fences stale writes across restarts.

## 9. Build and Integrate the FastAPI Backend

Review and complete the existing FastAPI backend.

Organize the backend around clear responsibilities:

- API routes.
- Configuration.
- Authentication.
- Database models.
- Request and response schemas.
- Activity services.
- AI services.
- Summary services.
- Feedback services.
- Task execution.
- External integrations.
- Background workers.
- Automated tests.

Implement or integrate APIs for:

- Health checks.
- User settings.
- Authorized activity ingestion.
- Activity aggregation.
- Daily summaries.
- AI conversations.
- Feedback generation.
- Task submission.
- Task status.
- Task cancellation.
- Task event streaming.
- Integration management.

Use existing shared contracts wherever possible.

Validate incoming requests and outgoing responses.

Implement consistent error handling, structured logging, database migrations, and environment configuration.

Do not hardcode secrets or credentials.

## 10. Implement the AI Companion Intelligence

Build a shared AI service layer using the existing provider architecture.

Support:

- AI conversations.
- Activity-based questions.
- Context-aware feedback.
- Daily summaries.
- Task assistance.
- Structured AI responses.
- Streaming responses where appropriate.
- Provider failure handling.
- Cancellation.
- Context management.

The AI should receive only the information necessary for the user's request.

Ensure the AI distinguishes between:

- Observed activity.
- User-provided information.
- Inferred activity.
- Unavailable information.

Do not fabricate user activity or completed tasks.

Use deterministic mock AI responses during initial integration testing.

Keep provider selection configurable and preserve existing provider integrations.

## 11. Implement Daily Activity Summaries

Daily summaries are a core feature of the application.

Generate summaries containing available information such as:

- Total tracked active time.
- Idle time.
- Most-used applications.
- Time spent in each application.
- Work session breakdown.
- Available project activity.
- Completed assistant tasks.
- Relevant meetings where authorized.
- Useful observations.
- Optional improvement suggestions.

Support:

- Today's summary.
- Previous daily summaries.
- On-demand summary generation.
- Optional end-of-day notifications.
- Local summary history.
- Summary deletion.

Clearly distinguish measured information from AI-generated interpretations.

Do not calculate unsupported productivity scores or make misleading claims about the user's performance.

## 12. Implement Useful Feedback

The pet should provide useful, concise, and non-intrusive feedback.

Examples:

- You have been working in VS Code for 50 minutes.
- Your daily activity summary is ready.
- Your requested task has completed.
- You have an upcoming meeting.
- Activity tracking is currently paused.

Implement:

- Context-aware feedback.
- Notification preferences.
- Configurable feedback frequency.
- Notification cooldowns.
- Quiet mode.
- Do-not-disturb behavior.
- Feedback dismissal.

Avoid excessive notifications and repetitive suggestions.

Allow users to disable proactive feedback.

## 13. Preserve Existing Assistant Functionality

Do not remove previously planned functionality.

Preserve and integrate:

- Northwind offline meeting sample.
- Gmail integration.
- Calendar integration.
- Meeting preparation.
- Source references and citations.
- Private in-app drafts.
- Ambiguous request clarification.
- Changed-intent handling.
- Revoked-access handling.
- Task cancellation.
- Event replay.
- Durable background execution.
- Account ownership.
- Authentication and consent.

These features should become capabilities available through the desktop companion rather than defining the entire application.

The offline Northwind sample must continue working without credentials or network access.

Keep external message sending and autonomous writes disabled unless separately approved and implemented according to the existing PRD.

## 14. Complete Durable Task Execution

Preserve the existing durable job architecture.

Implement or complete:

- Task submission.
- Unique request identifiers.
- Task status.
- Task progress.
- Ordered job events.
- Revision handling.
- Task cancellation.
- Bounded retries.
- Deadlines.
- Worker recovery.
- Event replay.
- Duplicate prevention.
- Account ownership validation.

Connect actual job events to pet animations and the interaction panel.

Verify that interrupted jobs recover correctly without producing duplicate results.

Preserve the existing evaluation of Temporal and other worker infrastructure.

Do not introduce unnecessary infrastructure before the basic execution flow works.

## 15. Frontend and Backend Integration

Connect the React frontend, Tauri native layer, local storage, and FastAPI backend.

Implement complete data flows for:

- Activity collection.
- Activity display.
- User preferences.
- AI conversations.
- Daily summaries.
- Feedback.
- Task execution.
- Task progress.
- Cancellation.
- Gmail and Calendar capabilities.

Handle:

- Backend unavailable.
- Network disconnection.
- Reconnection.
- Invalid responses.
- Authentication failures.
- Duplicate events.
- Stale events.
- Application restart.

Keep the pet and Northwind sample usable during outages. Continue permitted local tracking only while consent, privacy checks and immediate pause remain enforceable. Otherwise pause, discard uncertain intervals and report the gap. Revalidate the consent generation before accepting any pending observation.

Clearly indicate unavailable AI or integration functionality.

Do not use fake production data to hide missing backend functionality.

## 16. Privacy and Security

Implement privacy and security throughout the application.

Ensure:

- Explicit activity-tracking consent.
- Visible tracking status.
- Pause and resume controls.
- Application exclusions.
- Local data deletion.
- Configurable retention.
- Secure credential storage.
- Minimum necessary data collection.
- Secure API communication.
- Account isolation.
- Restricted native permissions.
- Redacted logging.
- Input validation.
- Safe external integrations.

Never expose API keys, OAuth tokens, private activity records, or account credentials.

Preserve all existing PRD security requirements.

Do not weaken privacy controls to make activity tracking easier.

## 17. Settings and Customization

Provide a clean settings interface.

Include:

- Pet appearance.
- Pet size.
- Pet position.
- Animation preferences.
- Always-on-top behavior.
- Tracking preferences.
- Excluded applications.
- Notification preferences.
- Quiet mode.
- Daily summary preferences.
- AI provider settings.
- Integration settings.
- Data retention.
- Activity history deletion.
- Startup behavior.

Persist settings correctly across application restarts.

Preserve existing customization functionality.

## 18. User Feedback and Product Improvement

Provide a simple way for users to submit voluntary feedback about the application.

Collect feedback about:

- Pet appearance.
- Desktop behavior.
- Activity tracking accuracy.
- Daily summary usefulness.
- Notification frequency.
- Application performance.
- Bugs and usability problems.

Do not automatically upload private activity records with feedback.

Use feedback to identify improvements without expanding the product unnecessarily.

Keep the core desktop companion experience simple.

## 19. Testing and Verification

Add automated tests using the existing repository testing infrastructure.

### Frontend Testing

Verify:

- Pet rendering.
- Pet state transitions.
- Interaction panel.
- Settings.
- Activity display.
- Daily summary display.
- Task progress.
- Error handling.
- Accessibility.

### Native Desktop Testing

Verify:

- Transparent window.
- Desktop positioning.
- Dragging.
- Always-on-top behavior.
- Hide and restore.
- System tray.
- Activity collection.
- Idle detection.
- Tracking pause.
- Application exclusions.
- Application restart.

### Backend Testing

Verify:

- API endpoints.
- Request validation.
- Database operations.
- Activity aggregation.
- Summary generation.
- AI services.
- Job execution.
- Cancellation.
- Event replay.
- Authentication.
- Account isolation.

### Integration Testing

Verify complete workflows across the frontend, native layer, database, and backend.

Use synthetic activity records and mocked AI providers before testing live integrations.

Do not require real credentials for the default automated test suite.

Test Ubuntu/Linux first where available.

Preserve macOS as the proposed beta target unless the project owner changes that requirement.

Document platform-specific restrictions, including Linux Wayland limitations.

Do not claim native Windows or macOS verification unless actually performed.

## 20. Required End-to-End Scenarios

Verify the following complete user experiences.

### Scenario A — Desktop Companion

1. Launch the application.
2. Verify the pet appears on the desktop.
3. Move the pet.
4. Open the interaction panel.
5. Close the panel.
6. Restart the application.
7. Verify saved preferences.

### Scenario B — Activity Tracking

1. Enable activity tracking.
2. Switch between supported applications.
3. Verify recorded activity.
4. Become idle.
5. Verify idle detection.
6. Pause tracking.
7. Verify no new activity is collected.
8. Resume tracking.

### Scenario C — Daily Summary

1. Generate controlled activity records.
2. Aggregate the activity.
3. Request a daily summary.
4. Verify the summary matches the recorded data.
5. Display the summary in the interaction panel.

### Scenario D — AI Task Execution

1. Assign a task to the pet.
2. Verify working state.
3. Verify task progress.
4. Verify completion feedback.
5. Inspect the actual result.
6. Test cancellation.

### Scenario E — Existing Meeting Assistant

1. Run the offline Northwind sample.
2. Verify the meeting result.
3. Inspect evidence and citations.
4. Verify the private draft.
5. Test ambiguous requests.
6. Test revoked access.
7. Test changed intent.
8. Test cancellation and recovery.

### Scenario F — Privacy

1. Exclude an application.
2. Verify its activity is not collected.
3. Pause tracking.
4. Delete activity history.
5. Verify the relevant data is removed.
6. Verify no unauthorized information is transmitted.

### Scenario G — Offline Recovery

1. Disconnect the backend.
2. Verify the desktop pet remains available.
3. Verify safe local tracking continues only with valid privacy controls. Simulate unavailable consent and verify capture pauses.
4. Reconnect the backend.
5. Verify supported services recover without duplicate records.

### Scenarios H–J — v2 capability checks

- **H · Offline voice** — Disconnect the network. Verify wake, segmentation, recognition and local queue admission. Mute or pause during recognition and confirm no late job, retained audio or spoken acknowledgment. Reject false wakes.
- **I · Teach Pebble** — Record an allowed synthetic workflow, edit it, reopen after restart and move the target window. Resolve by semantic identity. Duplicate or missing controls require review. Preview creates no job and performs no action.
- **J · Local agent** — Exercise routing and refusal on fixtures. Reject instructions embedded in screen content. Change the target after approval and require fresh consent. Stop while offline, reconnect and verify no late action or duplicate write. Repeat with the companion hidden.

## 21. Packaging and Documentation

Prepare the application for native desktop distribution.

Complete or verify:

- Tauri build configuration.
- Application icons.
- Native executable.
- Required bundled resources.
- Installation process.
- Uninstallation process.
- Platform-specific packaging.
- Signed distribution requirements.
- Release configuration.
- Clean installation testing.

Update documentation with:

- Product overview.
- Architecture.
- Repository structure.
- Frontend setup.
- FastAPI backend setup.
- Database setup.
- Environment variables.
- Native desktop launch commands.
- Testing commands.
- Activity tracking behavior.
- Privacy controls.
- AI provider configuration.
- Gmail and Calendar integration.
- Packaging instructions.
- Known limitations.

Do not publish a release without explicit authorization.

## 22. Implementation Order

Follow the [canonical v2 dependencies](IMPLEMENTATION_PLAN.md#pebble-v2-local-always-on-desktop-companion). The [team plan](TEAM_BUILD_PLAN.md) tracks completion and release evidence.

1. Audit the current build and preserve the v1 queue, SSE recovery, offline meeting sample, Google read-only controls and private drafts.
2. **Phases 0–1** — Pair the detailed workspace with the floating pet and compact interaction panel. Drive poses and progress from real events.
3. **Phase 2** — Connect the native watcher to the authenticated local ledger. Show measured 12-hour and 24-hour windows separately from the scheduled end-of-day recap. Label inferences and unavailable data. Integrate privacy controls before enabling collection.
4. **Phase 3 · Offline “Hey Pebble”** — Use OpenWakeWord → Silero VAD → local STT selected by offline accuracy and latency benchmarks (whisper.cpp, Parakeet or Moonshine) → local job queue → optional Piper TTS. Keep voice off until enabled. Show listening and processing states. Instant mic mute and Privacy Pause stop capture, clear buffers and cancel unsubmitted recognition. Never persist or log raw audio. Speech grants no approval.
5. **Integration Milestone 3.5** — Verify native privacy, queue recovery and offline voice together against the [exit checks](TEAM_BUILD_PLAN.md#integration-milestone-35).
6. **Phase 4 · Learn by Demonstration** — Start recording only on explicit “Teach Pebble”. Use semantic Windows UI Automation (UIA) app identity, control type, stable automation ID and name path. Never record raw X/Y pixel coordinates, screenshots or protected inputs. Apply the activity privacy gate. Compile editable, versioned SQLite Playbooks with typed variable slots. Offer dry-run previews only, pausing on missing or ambiguous matches. Saving or replaying a demonstration grants no authority.
7. **Phase 5 · General Local Task Agent** — Try permissioned structured tools (CLI, file or MCP), then Windows UIA, then opt-in local vision only for eligible task surfaces. Vision stays outside activity tracking. Stop on ambiguity or unavailable permissions. Screen text, email, web pages and vision output are untrusted data and cannot grant authority. Require one-click human approval bound to the exact target, inputs, effect and job revision before any permitted external send, payment, credential or security change, or destructive file/system action. Reconfirm material changes. PRD exclusions still apply. Stream confirmed progress and keep Stop/Kill always visible during work, with workspace and tray access when hidden. Fence late steps and replay independently of the operator kill switch.
8. Verify scenarios A–J and T01–T12, then package and document the candidate. Keep public distribution, hosted services and external review on the [Public Release track](IMPLEMENTATION_PLAN.md#future-public-release-track).

Reuse completed functionality at every stage.

Run targeted tests after each work package and full validation after integration.

Continue autonomously unless genuinely blocked.

## 23. Engineering Constraints

- Preserve all original planned functionality.
- Apply the document precedence above and preserve all [safety invariants](IMPLEMENTATION_PLAN.md#non-negotiable-safety-invariants).
- Keep frontend and backend responsibilities separate.
- Reuse existing contracts and components.
- Preserve existing pet designs and assets.
- Avoid unnecessary architecture changes.
- Avoid unnecessary dependencies.
- Do not introduce fake production functionality.
- Do not fabricate activity records or AI results.
- Do not bypass operating-system permissions.
- Consent never overrides the [activity privacy boundary](#activity-privacy-boundary).
- Do not expose credentials.
- Do not overwrite existing user changes.
- Do not disable failing tests.
- Do not use destructive Git commands.
- Do not commit, push, or publish without authorization.

## 24. Final Implementation Report

After completing the work, provide:

- Initial repository status.
- Existing functionality preserved.
- Newly implemented functionality.
- Modified functionality.
- Files created and changed.
- Updated architecture.
- Frontend completion status.
- Native desktop completion status.
- Backend completion status.
- Activity tracking status.
- AI and summary generation status.
- Existing integration status.
- Privacy and security verification.
- Actual build and test results.
- Native desktop verification results.
- Packaging status.
- Remaining blockers.
- Exact commands to run and test the application.

Update the implementation checklist based on verified results.

Do not mark untested functionality complete.

## 25. Final Product Acceptance Criteria

The application is ready for the initial usable release only when:

- The pet runs as a native desktop application.
- The pet stays on the user's screen.
- Users can interact with the pet.
- Permitted activity tracking works.
- Activity history is stored reliably.
- Daily summaries use actual activity data.
- AI feedback is useful and non-intrusive.
- Assigned tasks show accurate progress.
- Existing assistant functionality remains available.
- Frontend and backend communicate correctly.
- Privacy controls work
