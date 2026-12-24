---
name: deploy-cloud-run
description: Deploy this service to Cloud Run STAGING. Use when asked to deploy, ship to staging or preview a build.
---
# Deploy to Cloud Run (staging only)
1. Confirm tests pass.
2. Run `scripts/deploy.sh` (it targets the staging service only).
3. Print the service URL and write it to the current history log.
Never deploy to production. Ask a human for that.
