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
