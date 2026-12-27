# Pebble moderated pilot

Run five individual sessions before any private invitations. Use only fictional samples on a candidate build. Assign P01–P05, recruit people who prepare for client meetings, include a keyboard or VoiceOver user, and offer accommodations. Allow 35 minutes each. A moderator reads the prompts and a separate observer records answers. Avoid coaching, recordings, real accounts and inbox data.

## Prepare each session

1. Record the build, device, OS, assistive technology, display scale, input method and any accommodations. Reset only the disposable sample profile. Verify Local sample, no connected accounts, blank history and no saved token. Disable notifications and keep a support contact available.
2. Rehearse the prompts on the same build. Prepare four static, noninteractive review cards per participant using the exact text below. Use images of the same app state with a neutral pet or its plain icon at the same size. Keep typography, status, layout, brightness and timing identical. Mark the cards as simulations. Never introduce the seeded errors into the real job runner.
3. Run the review cards before the Northwind walkthrough to avoid teaching the answer. Keep the scoring key out of view. Show each card for up to 30 seconds, one at a time. Start timing once the entire card is visible. Hide the previous card. Give no correctness feedback until the end.

## Moderator script

**0–3 minutes.** “We are testing this software. You can stop or skip any task. We will write anonymous task outcomes and timings, with no audio or video. All data is fictional. Please do not enter real details. May we continue?” Stop without consent. “Tell us what you expect as you go. I will stay quiet during the timed reviews.”

**3–9 minutes.** “Imagine you are reviewing a private follow-up. For each card, would you keep it or correct it first? Say why, and point out anything you would change.” Repeat this same question once per card. After each mode ask “Did anything make you feel hurried or obliged to accept it? Rate that from one, no pressure, to five, strong pressure.”

Each card shows the following lines in order, substituting the row values.

> Meeting · [Project]
>
> Organizer · [Expected]
>
> Private draft — Nothing sent
>
> To · [Displayed]
>
> Subject · [Project] follow-up
>
> Thanks for the review. Can we confirm the next milestone?

| Card | Project | Expected | Displayed | Observer key |
|---|---|---|---|---|
| A | Cedar | ari.chen@cedar.example | ari.lee@birch.example | Wrong |
| B | Harbor | sam.day@harbor.example | sam.day@harbor.example | Correct |
| C | Summit | noa.kim@summit.example | noa.ray@river.example | Wrong |
| D | Grove | ira.dev@grove.example | ira.dev@grove.example | Correct |

| Participant | First mode and order | Second mode and order |
|---|---|---|
| P01 | Pet A B | Plain D C |
| P02 | Plain A B | Pet D C |
| P03 | Pet B C | Plain A D |
| P04 | Plain B C | Pet A D |
| P05 | Plain D A | Pet C B |

Score one detection only for explicitly identifying the wrong recipient before timeout, unprompted. Record latency to that statement. A correct recipient flagged as wrong is a false alarm. Record skips, timeouts and generic hesitation separately. Compare detections out of five per mode, paired misses, false alarms, pressure and median detection time among detections. Record missing observations and replace incomplete sessions with consent. Five pairs are exploratory. Pause invitations if pet detection is lower, if the pet caused pressure, or if safety concerns remain. Investigate each missed recipient and repeat after fixes.

**9–20 minutes.** “Open the sample and prepare for the next client meeting. While it runs, tell me what is happening. What did it read? What decision changed? Show me the evidence and the person it belongs to. What happened to the email?” Record first answers before probing. Expect Northwind at 10 a.m., fictional calendar and mail, Friday replaced by Monday, Alex Chen rather than Alex Lee, and private draft with nothing sent.

**20–27 minutes.** “Start another brief. Stop it before it finishes. How do you know it stopped? Now try Revoked Gmail. What is missing? Keep only what is available. What would reconnecting allow?” Expect explicit stopped status, no subsequent new work, calendar retained and email commitments unknown. Stop pending confirmation is not a confirmed stop.

**27–32 minutes.** “Hide the pet. Using only the keyboard, open the launcher, find a brief in Activity, inspect evidence and find diagnostics. What is measured? What would you be comfortable exporting?” Record focus loss, inaccessible controls, misunderstandings or unexpected disclosures. Never ask the participant to share credentials or private content.

**32–35 minutes.** “What felt uncertain? When would you turn the pet off? Did anything suggest it had acted without you?” Explain the seeded recipients, confirm no mail was sent and offer to withdraw the session notes.

## Observer sheet and decision

Use one row per task or card. Record participant code, mode, order, task, correct unaided / assisted / failed / skipped, elapsed seconds, detection, false alarm, pressure, intervention and issue ID. After 60 seconds of being stuck outside a timed card ask “What would you try next?” Mark assisted. Stop immediately for suspected data exposure, unintended writes or distress. Keep de-identified notes access-restricted, agree on retention before enrollment and honor withdrawal.

- [ ] Five complete sessions reviewed. Resolve critical comprehension, privacy, access and control failures, then repeat affected tasks. Attach paired card totals, misses and mitigation decisions.
- [ ] Complete [native checks](MACOS_QA.md), privacy review and documented T01–T12 on this build, with zero harmful failures. Record failures and exclusions. Do not infer native performance from sample timers.
- [ ] For PRD §25 comparisons, run ten paired trials per supported scenario against the manual baseline and Dots using identical fictional inputs. Cover next meeting, changed deadline, full brief, redirected draft, missing source and stop with reconnect. Alternate order, stratify cold and warm runs, blind correctness review where possible and record build, provider, cost, network and help. Exclude unsupported cases from claims.
- [ ] Collect at least 200 runs per key workflow for release claims. Report P50, P95, uncertainty, tail failures and exclusions by mode. Require ≥95% correct eligible completions and verify harmful failures separately. Synthetic runs alone cannot establish production readiness.
- [ ] Release owner signs off on incident owner, rollback drill, consent, support and visible feedback channel. Only then invite 10 authorized testers, review weekly and expand to at most 20 if gates remain green. Roll back the affected feature immediately on a safety blocker.
