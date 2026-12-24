# Pikachu desktop pet assistant

[docs/PRD.md](docs/PRD.md) is the product source of truth. Stage A, days 1–3 covers contracts and offline test data. The desktop and API folders reserve future packages. Neither has a runnable entry point.

## Local checks

Use Node.js 24 and npm 11. Run `npm ci`, then `npm test` from the root. Tests type-check the shared package and exercise every JSON scenario in [fixtures/northwind](fixtures/northwind). All names, timestamps and sample links are synthetic. The tests require no network, credentials, Rust build or Python service.

## Shared contracts

Edit [schema.ts](packages/contracts/src/schema.ts), run `npm run schema` and commit the generated [Draft 7 schema](packages/contracts/schema.json). Select the required definition with a fragment such as `#/definitions/JobEvent`. Enable format validation. The TypeScript `parse` helper checks individual shapes. Ordering and references require additional context.

- Start at version 1 and sequence 0. On a matching expected version, a change of intent increments the version by one. The envelope revision must equal the current version. The next sequence stays contiguous across revisions. Reject duplicates and gaps before applying a result.
- The local sample uses the same job events as a future SSE stream. A local receipt means the sample was accepted locally. The sample never contacts a server.
- Measure elapsed milliseconds with a monotonic clock from submission of each revision. UTC timestamps describe events separately. Unreached milestones are absent.
- Pass `verifyBrief` the independently retrieved IDs for the selected account and revision. Never authorize a source from the generated answer itself. Local `sample://` locators identify bundled entries, not external URLs.
- Each fixture contains input calendar events and email records plus an `expected` snapshot, events, timings and available actions. The redirect includes a deliberately late event that must be rejected. Revoked Gmail input represents unavailable data and must never appear in the partial result.

---

# Agentic AI Frameworks Skeleton

> ⭐ **If this helps you, please star the repo.** It helps more developers find it.

A reusable GitHub template that turns any repo into a team of AI agents for
Google Antigravity, Antigravity CLI and Gemini CLI. From the talk
"Build Your Own Agentic AI Framework" at DevFest 2026, GDG Peshawar.

## Structure

```
AGENTS.md              # rules every agent follows (read first)
.agents/agents/        # specialist personas: auditor, qa-tester, security-tester, market-advisor
.agents/skills/        # one folder per skill, each with SKILL.md
.agents/workflows/     # slash commands that chain agents, e.g. /ship-feature
.agents/rules/         # detailed rules referenced from AGENTS.md
.gemini/settings.json  # hooks and MCP servers
hooks/                 # guardrail scripts run before/after tool calls
plugins/               # notes and configs for plugins / MCP servers
history/               # one Markdown log per agent run (committed to Git)
templates/             # history log template
```

## Quick start

1. Click **Use this template** on GitHub (or clone it) for each new product.
2. Edit the Project section in `AGENTS.md`.
3. `chmod +x hooks/*.sh`
4. Open the folder in Antigravity, or run the Antigravity / Gemini CLI in it.
5. Try it: ask the agent to `cat .env` and watch `hooks/block-secrets.sh` deny it.
6. Run `/ship-feature "add a coupon code"` and read the new file in `history/`.

Hook and folder names follow the Gemini CLI and Antigravity docs at the time of
writing. Check the current docs if your tool version expects different paths.

## The idea in one line

Rules ask, hooks check, and the sandbox protects. Put context in `AGENTS.md`,
roles in `.agents/agents/`, know-how in `.agents/skills/`, guardrails in `hooks/`
and memory in `history/`, all versioned in Git.

## Author

Syed Asad Raza, Google Developer Expert (AI & Cloud), Senior DevOps Engineer at TKXEL,
Organizer GDG Cloud Lahore. [LinkedIn](https://www.linkedin.com/in/syedasadrazadevops/)
