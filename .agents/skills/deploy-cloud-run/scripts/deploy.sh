#!/usr/bin/env bash
set -euo pipefail
SERVICE="${SERVICE:-my-app-staging}"
REGION="${REGION:-asia-south1}"
gcloud run deploy "$SERVICE" --source . --region "$REGION" --no-allow-unauthenticated
