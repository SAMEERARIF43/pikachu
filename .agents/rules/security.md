# Security rules
- Secrets live only in Secret Manager or `.env` (git-ignored). Never in code or logs.
- Least privilege: read-only tokens by default.
- Every new dependency is checked by @security-tester.
