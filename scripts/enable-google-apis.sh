#!/usr/bin/env bash
set +x
set -eu
if [[ "$#" -ne 1 || ! "$1" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]]; then
  printf '%s\n' 'Usage: bash scripts/enable-google-apis.sh PROJECT_ID' >&2
  exit 2
fi

project="$1"
printf '%s\n' 'Dry run. The catalogue lookup is read-only.'
printf 'gcloud services list --available --project=%s --format="value(config.name)"\n' "$project"
if ! available="$(gcloud services list --available --project="$project" --format='value(config.name)' 2>/dev/null)"; then
  printf '%s\n' 'Catalogue lookup failed. Check gcloud login, installation, and project access.' >&2
  exit 1
fi
for service in calendar-json.googleapis.com gmail.googleapis.com; do
  if ! grep -Fxq "$service" <<< "$available"; then
    printf 'Service unavailable in catalogue: %s\n' "$service" >&2
    exit 1
  fi
done
printf 'gcloud config set project %s\n' "$project"
printf 'gcloud services enable calendar-json.googleapis.com gmail.googleapis.com --project=%s\n' "$project"
printf '%s\n' 'Complete OAuth consent (External, Testing), Test Users, and client creation manually in Google Cloud Console.'
