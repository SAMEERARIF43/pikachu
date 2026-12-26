#!/bin/bash
set -e
echo "=== Creating venv in backend/.venv ==="
cd /home/am_fasih/AI_PET/pikachu/backend/api
rm -rf .venv
python3 -m venv .venv
source .venv/bin/activate
echo "=== Upgrading pip ==="
pip install --upgrade pip
echo "=== Installing deps ==="
pip install "fastapi>=0.120,<1" "pydantic>=2.10,<3" "sqlalchemy>=2.0.38,<2.1" "jsonschema>=4.23,<5" "rfc3339-validator>=0.1.4,<1" "rfc3986-validator>=0.1.1,<1" "uvicorn>=0.34,<1" "cryptography>=44,<50" "httpx>=0.28,<1"
echo "=== Installing dev deps ==="
pip install "pytest>=8.3,<10" "ruff>=0.12,<1"
echo "=== Running pytest ==="
pip install pytest
pytest -v tests/ 2>&1 | head -20
echo "=== Done ==="