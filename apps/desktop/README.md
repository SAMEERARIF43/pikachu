# Desktop development and verification

The default **Local sample** uses fictional Northwind data without a backend or
credentials. **Synthetic API** connects only to a loopback service using a
disposable bearer token. Its jobs, briefs and Gmail-revocation scenario are
scripted simulations; they are not Google retrieval or AI-generated results.
See the [service instructions](../../services/api/src/README.md) to run the API
and worker and the [Apple silicon checklist](MACOS_QA.md) for native testing.

## Prerequisites and checks

Use the repository baseline of Node.js 24 and npm 11. From the repository root,
install with `npm ci` (this replaces existing local dependencies), then run:

```sh
npm run typecheck
npm test
npm run build
```

The browser-only development server is `npm run dev` at
`http://127.0.0.1:1420`. Run `npm run desktop` for the native development app;
do not start a separate development server on the same port first. The desktop
package does not declare a lint or format script in its current manifest.

On Node 26, its experimental web storage can shadow jsdom storage in tests. If
that occurs, use `NODE_OPTIONS=--no-experimental-webstorage npm test`; the
documented baseline remains Node 24.

For a native build, install a compatible Rust toolchain with Cargo and the
platform prerequisites for Tauri 2. On Linux, a graphical session and
development packages for GTK 3 and WebKitGTK 4.1 are among the prerequisites;
use the package names provided by the distribution. Confirm availability with
`pkg-config --modversion gtk+-3.0 webkit2gtk-4.1`. A successful browser build
does not establish native startup, tray, dragging or shortcut behavior.

With the prerequisites available, from the repository root run:

```sh
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
```

`cargo fmt` and `cargo clippy` require the corresponding Rust components. Run
`npm run desktop` to check native startup, and use the Tauri CLI's `build`
command to check packaging only on a supported machine with the necessary
platform dependencies. Record actual command results and environment; do not
infer a native pass from the frontend checks.

## Current integration and release limits

- The checked-in service exposes synthetic jobs, artifacts, commands and SSE
  replay. The desktop's Google connection and memory controls use provisional
  interfaces that this service does not provide. Its connection, memory and
  history-deletion flows need a compatible authorized backend and end-to-end
  testing. `/v1/memory` in the desktop needs agreement with the PRD's
  `/v1/memories` interface.
- A native Keychain command currently fails closed. A synthetic token stays in
  memory for the session and must be re-entered after reload. Do not enter real
  Google credentials into the synthetic runner. Provider consent, live result
  verification and secure credential persistence are not established by the
  current synthetic workflow.
- Pet appearance preferences are stored locally. Synthetic task metadata,
  request keys and replay cursors are persisted for recovery. Private edits are
  session-local. Verify interruption and duplicate prevention with the actual
  service and account before treating recovery as complete.
- When saved API progress is corrupt or cannot be stored, automatic recovery
  and new synthetic API submissions stop. Preserve the affected data for
  investigation; the local sample remains available by switching runner mode.
  For a confirmed active server job, an explicit Stop attempt is still
  available. If it is unconfirmed, retry while the window remains open; the
  failed-storage path cannot persist the pending command across restarts.
- The repository does not define a mapping for the labels B1–B4. The pet,
  launcher, settings and native controls exist in code, but their native
  acceptance status requires recorded target-platform evidence. B5 live
  integration, B6 secure session persistence and B7 target-platform release
  verification remain incomplete until their dependencies and checks pass.

For macOS, the configured bundle is an `.app`, requires macOS 13 or later, and
uses the private API feature for transparent windows. The planned signed,
notarized DMG and a clean-machine installation are separate release tasks; see
the [checklist](MACOS_QA.md). This configuration is not evidence of a signed or
notarized build.
