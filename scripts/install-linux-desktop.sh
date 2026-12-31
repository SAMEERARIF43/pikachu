#!/usr/bin/env bash
# Build a self-contained frontend and native app for this user's desktop.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
(
  cd backend/native
  CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}" CARGO_PROFILE_DEV_DEBUG=0 \
    cargo build --locked --features tauri/custom-protocol
)

data="${XDG_DATA_HOME:-$HOME/.local/share}"
app="$data/app.pebble.Companion"
entry="$data/applications/app.pebble.Companion.desktop"
desktop="$(xdg-user-dir DESKTOP)"
marker='X-Pebble-Launcher=true'
check_launcher() {
  if [[ -L "$1" ]] || { [[ -e "$1" ]] && ! grep -Fxq "$marker" "$1"; }; then
    echo "Existing shortcut left unchanged at $1" >&2
    exit 1
  fi
}
check_launcher "$entry"
if [[ -d "$desktop" && "$desktop" != "$HOME" ]]; then
  check_launcher "$desktop/Pebble.desktop"
fi
if [[ -L "$app" || ( -e "$app" && ! -f "$entry" ) ]]; then
  echo "Existing directory left unchanged at $app" >&2
  exit 1
fi
mkdir -p "$app" "$data/applications"
install -m 755 backend/native/target/debug/pebble-desktop "$app/pebble-desktop"
install -m 644 backend/native/icons/icon.png "$app/icon.png"
cat > "$entry" <<EOF
[Desktop Entry]
$marker
Type=Application
Name=Pebble
Comment=Show the floating desktop companion
Exec="$app/pebble-desktop" --show-pet
Icon=$app/icon.png
Terminal=false
Categories=Utility;
StartupNotify=false
StartupWMClass=Pebble-desktop
EOF

if [[ -d "$desktop" && "$desktop" != "$HOME" ]]; then
  install -m 755 "$entry" "$desktop/Pebble.desktop"
  gio set "$desktop/Pebble.desktop" metadata::trusted true ||
    echo 'Right-click the Pebble shortcut and choose Allow Launching.'
fi
echo 'Launch Pebble from the app menu or run gtk-launch app.pebble.Companion'
