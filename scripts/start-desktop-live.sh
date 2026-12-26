#!/usr/bin/env bash
set +x
set -eu
cd -- "$(dirname -- "$0")/.."
bash scripts/check-live-oauth-env.sh desktop
case "$#:$*" in
  0:|1:dev) exec npm run desktop ;;
  1:build) exec (cd backend/native && tauri build) ;;
  *) printf '%s\n' 'Usage: bash scripts/start-desktop-live.sh [dev|build]' >&2; exit 2 ;;
esac
