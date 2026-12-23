Status: ready
Kind: flow
Depends on: none

# late-echo-confirms-reply — fix-lane-twelve-edge-cases-2026-12-22-jhbw

## Stories

- As a team member whose reply Instagram answered too slowly I want the reply to turn `sent` when Instagram's echo of it arrives so that the thread shows my one reply once and the customer's automations are not held by the Instagram app.

## Rules

- TE1–TE3 ([routes-final § 1](../../routes-final.md)): a reply `failed` with a maybe-delivered reason (`no_answer`, `worker_lost`) that the echo looks like is confirmed — `sent`, Meta's id, no reason, the accepted-reply change once; no Instagram-app copy, never the Instagram app's take; an echo matching nothing is still the account's own message (`integrations.late-echo-confirms-team-reply`).

## Acceptance criteria

- AC1: a reply settled `failed` / `no_answer` whose echo arrives afterwards ends `sent` with Meta's id; no `instagram_app` row for that echo; the conversation is not taken by the Instagram app; an unmatched echo is still stored as an `instagram_app` message — intake-files/BRIEF.md:30

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `integrations.late-echo-confirms-team-reply`.
