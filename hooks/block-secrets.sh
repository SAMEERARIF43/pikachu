#!/usr/bin/env bash
# BeforeTool hook: the tool call arrives as JSON on stdin.
input=$(cat)
if echo "$input" | grep -qE '\.env|id_rsa|\.pem|credentials\.json|push (-f|--force)'; then
  echo '{"decision":"deny","reason":"Blocked by AGENTS.md policy: secrets or force-push","systemMessage":"Guardrail blocked a risky action"}'
  exit 0
fi
echo '{"decision":"allow"}'
