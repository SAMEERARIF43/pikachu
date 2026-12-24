# Apple silicon desktop verification

Record commit, Mac model, memory, macOS version, display sizes, scaling and Rust/Node versions. Use disposable local synthetic sessions. Never record authorization headers, local storage dumps or tokens.

These checks require an Apple silicon Mac and are pending until results are
recorded for the candidate build. Browser and Linux checks cannot establish
native focus, tray, VoiceOver, signing or installation behavior. The synthetic
API exercises fictional data; its results do not verify live Google access.

## Build and launch

From the repository root with Xcode command line tools, rustup and Node 24 installed, run the following.

```sh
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
