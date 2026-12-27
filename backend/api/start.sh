#!/usr/bin/env bash
# Start the Pebble FastAPI backend.
# Run from: /home/am_fasih/AI_PET/pikachu/backend/api/
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -d ".venv" ]; then
  echo "Error: .venv not found at $SCRIPT_DIR/.venv"
  echo "Create it first: python3 -m venv .venv && source .venv/bin/activate && pip install -e ."
  exit 1
fi

source .venv/bin/activate

export PEBBLE_SESSIONS="${PEBBLE_SESSIONS:-'{\"dev-local-token-00000000000000000000000\":[\"local-user\",\"local-workspace\"]}'}"

echo "Starting Pebble FastAPI backend on http://127.0.0.1:8000"
echo "Working directory: $(pwd)"
echo "PEBBLE_SESSIONS: $PEBBLE_SESSIONS"
echo ""

uvicorn src.main:app --reload --host 127.0.0.1 --port 8000
