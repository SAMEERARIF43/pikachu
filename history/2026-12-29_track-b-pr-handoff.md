# Track B PRs and Milestone 3.5 handoff
Agent: @Codex with @auditor, @security-tester and @qa-tester  ·  Date: 2026-12-29 16:41 PKT

## Done
- Opened [PR #40](https://github.com/SAMEERARIF43/pikachu/pull/40) at 0f5cd54 and [PR #41](https://github.com/SAMEERARIF43/pikachu/pull/41) at de1b34b from 2fed9f3 in isolated worktrees. Left the existing checkout, incomplete rebase and local plan edits intact. No merges, deployments, live data changes or recording.
- #40 covers H1, H2, M3, M5, obsolete tracked artifacts, startup redaction and mute during the initial SQLite check. The API and worker both need PEBBLE_ACTIVITY_RETENTION_DAYS set to the agreed number of prior local days. Zero or unset leaves automatic expiry off.
- #41 validates typed example bindings before preview and requires deletion through /v1/playbooks/{id}/versions/{expected_version}. Older servers cannot silently ignore the revision. Install API and Studio together.
- Reconfirmed the existing [PR #37 capability approval](https://github.com/SAMEERARIF43/pikachu/pull/37#pullrequestreview-6533614904). The four main-window grants are approved. Hardware sign-off remains separate.
- The cursor regression test confirms receipt last_sequence 1, initial replay from 0 and subsequent replay from the last applied ID. The frontend initializes at 0.
- Combined both topic branches in a temporary tree. All 112 API, 170 frontend and 21 contract tests passed, as did TypeScript and Ruff. Used isolated loopback fixtures and NODE_OPTIONS=--no-experimental-webstorage. One Starlette deprecation warning. Individual branches also passed frontend builds with Vite chunk-size warnings.

## Found
- On [PR #39](https://github.com/SAMEERARIF43/pikachu/pull/39) at 3ed1669, all 36 contract tests passed in an isolated copy. An additional check reproduced a Stop ordering issue in packages/contracts/src/agent.ts lines 29–32 and 89–90. Call validateStop on a running job, accept its next AgentStepEvent of type stopped, then process the matching StopKillReceipt. The event already changed stopping to stopped and the receipt fails with “No pending stop”. Keep the stop pending until the matching receipt and test both orders. No review posted on #39.
- This Linux environment has no exposed sound device or preinstalled wake, VAD and STT runtime with reference fixtures. No model downloads or microphone use. Synthetic voice tests cannot establish offline accuracy, false accepts or latency.

## Next
- @Developer-A should review both Studio changes and the PR #39 ordering issue. @Developer-B should verify reordered voice requests and run the offline model benchmark on provisioned hardware. Both owners should verify the Windows exit checks before enabling live teaching.
