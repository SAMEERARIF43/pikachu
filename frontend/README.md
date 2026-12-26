# Desktop development and verification

The default **Local sample** uses fictional Northwind data without a backend or
credentials. **Synthetic API** connects only to a loopback service using a
disposable bearer token. Its jobs, briefs and Gmail-revocation scenario are
scripted simulations; they are not Google retrieval or AI-generated results.
See the [service instructions](../../services/api/src/README.md) to run the API
and worker and the [Apple silicon checklist](MACOS_QA.md) for native testing.

## Google OAuth build configuration

For native Google consent, you **must export** the public `VITE_GOOGLE_CLIENT_ID`
in the shell **before** `npm run desktop` or `tauri build`. The Rust command reads
`option_env!("VITE_GOOGLE_CLIENT_ID")` at Cargo compile time. Cargo ignores
`.env` files, even when Vite reads them. Use the same public client ID for both
builds, never a client secret. Restart development or rebuild the binary after
changing the value. Without it, native consent fails closed. Local sample needs no ID.

```sh
# Replace the example with the registered public testing client ID.
export VITE_GOOGLE_CLIENT_ID='your-client-id.apps.googleusercontent.com'
npm run desktop
# For packaging, run in a shell with the same export.
npm run tauri -w @pikachu/desktop -- build
```

Calendar consent requests only `https://www.googleapis.com/auth/calendar.events.readonly`.
Register the exact loopback API origin followed by `/v1/connections/callback`.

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
- Tokens stay in memory by default. On macOS and Windows, opt into Keychain
  or Credential Manager, then use **Load saved token** and **Save runner** after
  restarting. A missing entry clears the input without signing in. Locked or
  inaccessible storage produces an error with no plaintext fallback. Saving
  rejects blank values, ASCII controls and tokens over 1,200 UTF-16 code units.
  Use only disposable tokens with the synthetic runner. Test native persistence
  separately on each target.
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
