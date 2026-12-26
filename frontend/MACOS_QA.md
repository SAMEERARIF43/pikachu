# Apple silicon desktop verification

Record commit, Mac model, memory, macOS version, display sizes, scaling and Rust/Node versions. Use disposable local synthetic sessions. Never record authorization headers, local storage dumps or tokens.

These checks require an Apple silicon Mac and are pending until results are
recorded for the candidate build. Browser and Linux checks cannot establish
native focus, tray, VoiceOver, signing or installation behavior. The synthetic
API exercises fictional data; its results do not verify live Google access.

## Build and launch

For Google consent, you **must export** `VITE_GOOGLE_CLIENT_ID` in the shell
before running `npm run desktop` or `tauri build`. Cargo reads it at compile time
through Rust's `option_env!("VITE_GOOGLE_CLIENT_ID")`. Cargo ignores `.env`
files. A Vite-only value cannot enable native consent. Use the same public ID
in both builds and rebuild after changing it. Never export a client secret here.

From the repository root with Xcode command line tools, rustup and Node 24 installed, run the following.

```sh
# For OAuth checks, substitute the registered public testing client ID.
export VITE_GOOGLE_CLIENT_ID='your-client-id.apps.googleusercontent.com'
uname -m
sw_vers
rustc -Vv
rustup target add aarch64-apple-darwin
npm ci
npm run build
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --target aarch64-apple-darwin
npm run desktop
```

Require arm64 and a successful check. Repeat the checks in a release build with `npm run tauri -w @pikachu/desktop -- build --target aarch64-apple-darwin --no-bundle`. Run the executable under `apps/desktop/src-tauri/target/aarch64-apple-darwin/release/` named in Cargo.toml. Check Web Inspector for CSP violations and dynamic evaluation errors.

## Native controls

- Finish Welcome. Type in TextEdit while a sample runs. Pet updates must leave keyboard focus in TextEdit. Click the pet or press Command+Shift+Space to open the launcher. Escape dismisses it while the job continues.
- Exercise Reopen, Hide/Show Pet, Plain Icon Mode, Active Jobs and Quit from the tray. Verify that closing the main window leaves tray access and Quit ends the process. Toggle Always on top against another window.
- At each size (88, 128 and 180 logical pixels), drag slowly and rapidly beyond each edge and corner on both Retina and external displays. Move the external display left of the primary, change scaling and unplug it. Confirm the whole pet stays reachable inside the remaining work area. Repeat with Settings → Move pet with arrow keys.

## Keyboard and recovery

- Enable Keyboard navigation in System Settings and VoiceOver with Command+F5. Use Tab, Shift+Tab, Space, Return and Escape. Enable Hide pet, Reduced motion and Plain icon. Verify focus rings and spoken control labels, single status announcements, no motion and no color-only information.
- In both modes run a brief, inspect evidence, verify Alex Lee is absent, edit and copy the private draft. Confirm “Private draft — Nothing sent” is announced. Shift+Return must insert a newline.
- For Synthetic API follow [the local service instructions](../../services/api/src/README.md). Use Settings → Runner mode → Synthetic API, enter the loopback origin and disposable token, then Save runner. Submit twice rapidly and check one job and draft. Kill the worker after calendar search, quit the app, restart both. Confirm a snapshot reload, a Last-Event-ID equal to the saved cursor, strictly newer events and one result. Repeat with another authenticated desktop session against the same database.
- Pause, resume through queued, clarify an ambiguous request and change Northwind to Alpine. Check the current result contains no Northwind evidence. Stop the API while a job is paused. Choose Stop and confirm “Stop pending confirmation” and last contact survive relaunch. Restore the API, retry and verify stopped before starting the worker. Verify no further step. Check revoked Gmail remains partial.

## Idle CPU

Use the release executable with developer tools closed, no active jobs and an unchanged visible pet. Wait one minute. In Activity Monitor select All Processes, identify Pebble and its dedicated WebKit child PIDs by parent process, and record their memory and Energy Impact. Replace the sample PID list with those PIDs. Measure 600 seconds using cumulative CPU time (one fully occupied core equals 100%).

```sh
PIDS=123,456
ps -p "$PIDS" -o pid,time,rss,comm
sleep 600
ps -p "$PIDS" -o pid,time,rss,comm
```

Sum the CPU time deltas in seconds and divide by six for percent of one core. Pass only below 6.00 CPU seconds total (under 1%). Restart the measurement if a PID changes. Repeat for hidden and plain modes and both runners. Record actual results and attach redacted evidence before sign-off.

## Distribution readiness

- The checked-in Tauri configuration targets an `.app` and macOS 13 or later;
  it does not establish that a DMG has been produced, signed or notarized.
- Before release, the release owner must confirm Apple Developer Program access,
  a Developer ID Application certificate and notarization capability. Do not
  place signing material in the repository or record it in test output.
- On the candidate Apple silicon build, create the approved DMG, sign and
  notarize it, staple the ticket and verify Gatekeeper and installation on a
  clean supported Mac. Record the build, OS and redacted outcomes. This remains
  pending until the actual release process is separately authorized and run.
- Transparent windows use Tauri's macOS private API feature. The team checklist
  plans direct distribution and excludes the Mac App Store for this beta.

## Sprint 5 release evidence

Keep a pass, fail or blocked entry per check with build, date, tester, device, expected outcome and redacted evidence. Repeat on current and previous supported macOS releases. A blocked live test cannot count as passed.

### Native credentials and consent

1. Before building, configure the same **public** VITE_GOOGLE_CLIENT_ID in the Vite and Cargo build environments. Use a registered testing client with exactly the selected API origin plus /v1/connections/callback. Do not use a client secret. Run the following on the Mac.

```sh
cd apps/desktop/src-tauri
cargo check --target aarch64-apple-darwin
cargo test --lib --target aarch64-apple-darwin
```

2. In a disposable macOS profile, choose Synthetic API at http://127.0.0.1:8000. Enter a disposable bearer, leave storage unchecked and Save runner. Quit from the tray. Reopen, choose API, choose Load saved token and verify the empty field and “No saved token for this API origin.” status. Expect no vault error or automatic sign-in.
3. Enter the disposable bearer again, select secure storage and save. Verify the Keychain Access entry for app.pebble.desktop.api by its metadata only. Confirm the API works. Quit, reopen, choose API and use Load saved token then Save runner. Confirm the same job history. Change the port and confirm no credential loads. Restore the original origin. Test locked or denied Keychain access. A failed save must display an error and leave the runner unchanged. No plaintext fallback, token in exports or pet-window access is permitted.
4. Select Forget saved token, switch to Local sample and save to end the in-memory session. Quit and reopen. Verify Load returns the same no-token status for that origin. Repeat Forget and check that an absent entry is harmless. Deny vault access separately and confirm “Secure storage unavailable” appears only for a real vault error. Repeat the round-trip on Windows using Credential Manager for Windows sign-off.
5. With a compatible test API, choose Connections. Check Calendar (`https://www.googleapis.com/auth/calendar.events.readonly`) and Gmail read-only separately. Confirm the original account and requested scope. Verify the system browser opens accounts.google.com over HTTPS at /o/oauth2/v2/auth with S256, state and exact loopback callback. Do not capture the URL. Cancel once. Try a different account and confirm no pending job retries. Reconnect the original account, check connection, retry and disconnect each grant.
6. Run the negative URL tests. A lookalike host, extra callback path, different port, query or fragment, duplicate parameter, extra scope, missing state or plain PKCE must fail before launch. Confirm no general shell or webview OAuth access. The CSP permits IPC and configurable HTTP loopback ports. Google opens only in the external browser.

### VoiceOver and export

- With Hide pet, Plain icon and Reduced motion enabled, use only the keyboard. On Connections check distinct service names, status, account, scope, consent, cancel and disconnect. On Memory add, edit and forget a fictional fact. Check focus, confirmation and failure recovery. Reopen and confirm deletion. Verify the draft badge is announced.
- Visit Settings → Diagnostics. Verify no data initially, submit a standard sample, then check counts and P50/P95 updates. Repeat in API mode after authenticating. The active runner and health must match. Reloaded historical jobs must not count as fresh runs.
- Trigger Redacted Diagnostics Export and Activity → History → Export local JSON. Confirm a real file appears or the native save sheet completes, open both in a local JSON viewer and test cancel. A download request alone is insufficient. Diagnostics must contain only aggregate counts, fixed labels and numeric timings. Neither export may contain credentials, account addresses, quotes, draft content or raw errors. Block release if WebKit suppresses the download.
- On the release build repeat the 600-second CPU procedure above. Close Diagnostics before measuring. Record summed CPU seconds, percentage, memory, Energy Impact and any process restarts. Require strictly under 1% for each idle configuration. Complete the [pilot runbook](PILOT_RUNBOOK.md) before invitations.
