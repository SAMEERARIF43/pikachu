#!/usr/bin/env bash
set +x
set -euo pipefail

cd -- "$(dirname -- "$0")"
if [[ -z ${PEBBLE_SESSIONS:-} ]]; then
    echo 'Configure PEBBLE_SESSIONS privately before starting the API.' >&2
    exit 1
fi
if [[ ! -x .venv/bin/python ]]; then
    echo 'Run uv sync --locked in backend/api first.' >&2
    exit 1
fi

exec .venv/bin/python -m uvicorn src.api:create_app --factory \
    --host 127.0.0.1 --port 8000 --no-access-log
