---
description: Plan, build, test, secure and audit a feature, then stop for human approval
---
1. Act as @pm: write the spec to `production_artifacts/spec.md` for: $ARGUMENTS
2. Act as @engineer: implement the spec and run the tests.
3. Run @qa-tester and @security-tester (in parallel as subagents if available).
4. Act as @auditor: check the change against AGENTS.md.
5. Use the write-history skill to log the run.
6. STOP. Summarise and ask the human before any deploy.
