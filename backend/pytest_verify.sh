#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/api"
if [[ -x .venv/bin/python ]]; then
    exec .venv/bin/python -m pytest tests/ -v "$@"
fi
exec uv run --locked pytest tests/ -v "$@"
