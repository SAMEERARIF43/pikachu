# AGENTS.md

## Project
<!-- Replace with your product: what it is, stack, how to run it. -->
Example: Food-delivery API. Node 22, Cloud Run, Firestore.
- Install: `npm ci`
- Test: `npm test`

## Always
- Read the latest file in `history/` before starting, and act on its **Next** section.
- Run the tests before saying a task is done.
- Write a run log to `history/YYYY-MM-DD_<task>.md` using `templates/history-template.md`.
- Use the specialist agents in `.agents/agents/` for reviews.
- Follow the rules in `.agents/rules/`.

## Never
- Read, print or commit `.env`, keys or any secret.
- Push to `main`, force-push, or deploy to production.
- Install a downloaded skill without a human reviewing it first.

## Ask a human first
- Any deploy, data deletion, payment or message sent outside the repo.
