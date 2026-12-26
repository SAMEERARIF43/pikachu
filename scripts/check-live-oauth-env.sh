#!/usr/bin/env bash
set +x
set -eu

case "$#" in
  1) ;;
  *) printf '%s\n' 'Usage: bash scripts/check-live-oauth-env.sh desktop|api' >&2; exit 2 ;;
esac

status=0
check() {
  local name="$1" value="$2" pattern="$3"
  if [[ -z "$value" ]]; then
    printf '%s missing\n' "$name"
    status=1
  elif [[ "$value" != *REPLACE_WITH_* && "$value" =~ $pattern ]]; then
    printf '%s set, format pass\n' "$name"
  else
    printf '%s set, format fail\n' "$name"
    status=1
  fi
}

client_pattern='^[a-z0-9][a-z0-9-]*\.apps\.googleusercontent\.com$'
case "$1" in
  desktop)
    check VITE_GOOGLE_CLIENT_ID "${VITE_GOOGLE_CLIENT_ID:-}" "$client_pattern"
    for name in GOOGLE_CLIENT_SECRET PEBBLE_GOOGLE_TOKEN_KEY PEBBLE_SESSIONS VITE_GOOGLE_CLIENT_SECRET VITE_PEBBLE_GOOGLE_TOKEN_KEY VITE_PEBBLE_SESSIONS; do
      if printenv "$name" >/dev/null; then
        printf '%s set, format fail (backend only)\n' "$name"
        status=1
      fi
    done
    ;;
  api)
    check GOOGLE_CLIENT_ID "${GOOGLE_CLIENT_ID:-}" "$client_pattern"
    check GOOGLE_CLIENT_SECRET "${GOOGLE_CLIENT_SECRET:-}" '^[A-Za-z0-9_-]+$'
    check PEBBLE_GOOGLE_TOKEN_KEY "${PEBBLE_GOOGLE_TOKEN_KEY:-}" '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]=$'
    check PEBBLE_SESSIONS "${PEBBLE_SESSIONS:-}" '[^[:space:]]'
    check GOOGLE_REDIRECT_URI "${GOOGLE_REDIRECT_URI:-}" '^http://127\.0\.0\.1:8000/v1/connections/callback$'
    ;;
  *) printf '%s\n' 'Usage: bash scripts/check-live-oauth-env.sh desktop|api' >&2; exit 2 ;;
esac
exit "$status"
