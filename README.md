# Pebble desktop pet assistant

Pebble is a desktop companion. The bundled Northwind sample runs offline.

## Planning documents

Read these in descending order of authority. If two documents disagree, the higher one governs.

1. [Product requirements](docs/PRD.md) define scope and non-negotiable safety rules.
2. [Canonical v2 roadmap](docs/IMPLEMENTATION_PLAN.md#pebble-v2-local-always-on-desktop-companion) defines Phases 0–5, dependencies and acceptance checks.
3. [Companion-first design](docs/REVISED_IMPLEMENTATION_PLAN.md) describes the UX and integration architecture.
4. [Team build plan](docs/TEAM_BUILD_PLAN.md) assigns owners, orders integration milestones and tracks live status.

The [Days 8–30 checklist](TEAM_CHECKLIST.md) records v1 pilot gates. For current work, see [Integration Milestone 3.5](docs/TEAM_BUILD_PLAN.md#integration-milestone-35).

## Local checks

Use Node.js 24 and npm 11. Run `npm ci`, then `npm run typecheck`, `npm run build` and `npm test` from the root. Tests exercise every JSON scenario in [fixtures/northwind](fixtures/northwind). All names, timestamps and sample links are synthetic. The tests require no network, credentials, Rust build or Python service.

## Desktop sample

On Ubuntu with the desktop build dependencies installed, run `bash scripts/install-linux-desktop.sh` from the repo root. This installs a per-user launcher with bundled frontend assets. Repeat after code changes to refresh the installed copy.

Open **Pebble** from the app menu or double-click the desktop shortcut. You can also run `gtk-launch app.pebble.Companion`. Hold the left mouse button on the pet, drag it and release to leave it there. A click opens the assistant. The × hides the pet. Launching the shortcut again or pressing **Ctrl+Shift+P** while Pebble is running brings it back. Choose **Quit** in the tray to exit.

- Browser development uses `npm run dev` on loopback port 1420. On an Apple silicon Mac with Xcode command-line tools and an up-to-date stable Rust toolchain, run `npm run desktop` instead. A development server and the Tauri dev command cannot both own that port.
- After installing and caching dependencies, a packaged app uses only bundled assets. For native verification run `cargo check --manifest-path backend/native/Cargo.toml --target aarch64-apple-darwin`. Verify tray, drag, multiple displays, shortcut conflicts, focus and VoiceOver on hardware. Transparent windows use the macOS private API feature, which affects Mac App Store distribution.
- Try sample runs the fictional Northwind brief. Skip opens all four cases. The launcher matches preset keywords locally. Press Command+Shift+Space, Enter to submit, Shift+Enter for a newline and Escape to dismiss. Quitting stops local work. Closing the Tauri panel hides it and leaves the app running.
- Appearance preferences use local storage. Drafts and sample results use session storage, with in-memory history for the current run. Reloading the UI starts a fresh history. Save privately never sends a message. Reconnect only simulates restored access.
- The time of visual response is measured when React commits the first visible status. It is separate from physical display latency. Sample timers use a 130 ms receipt and 450 ms steps. At most two tasks execute concurrently. Input waits and pauses release their slot.

## Shared contracts

Edit [schema.ts](packages/contracts/src/schema.ts), run `npm run schema` and commit the generated [Draft 7 schema](packages/contracts/schema.json). Select the required definition with a fragment such as `#/definitions/JobEvent`. Enable format validation. The TypeScript `parse` helper checks individual shapes. Ordering and references require additional context.

- Start at version 1 and sequence 0. On a matching expected version, a change of intent increments the version by one. The envelope revision must equal the current version. The next sequence stays contiguous across revisions. Reject duplicates and gaps before applying a result.
- The local sample uses the same job event contract as the SSE runner. A local receipt means the sample was accepted locally. The sample never contacts a server.
- Measure elapsed milliseconds with a monotonic clock from submission of each revision. UTC timestamps describe events separately. Unreached milestones are absent.
- Pass `verifyBrief` the independently retrieved IDs for the selected account and revision. Never authorize a source from the generated answer itself. Local `sample://` locators identify bundled entries, not external URLs.
- Each fixture contains input calendar events and email records plus an `expected` snapshot, events, timings and available actions. The redirect includes a deliberately late event that must be rejected. Revoked Gmail input represents unavailable data and must never appear in the partial result.
