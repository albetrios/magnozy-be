Status: ready
Kind: flow
Depends on: none

# engagement-rule-window — fix-lane-nine-edge-cases-2026-12-21-xshh

## Stories

- As a team member I want "Ran automation X in the last 7 days" to mean the last 7 days so that a broadcast reaches only the people the rule describes.
- As a team member I want a rule "Gave details through automation X" so that I can reach the people who shared an email or phone there.

## Rules

- The `automation` condition takes an optional `days` (1–365) with `ran` and `gave_details`; without `days`, every stored run (SA1, SA2, C1 — `operations.segment-automation-days`, `operations.segment-gave-details`).
- `gave_details` reads the email and phone events of the automation's runs; `days` bounds when she gave it ([D11](../../decisions.md)).
- `days` with any other state answers 400 at `days` (SA3, [D10](../../decisions.md)).
- One rule for every place a condition tree is read: the contacts list, segments, the audience count, broadcasts.

## Acceptance criteria

- AC1: `ran` + `days: 7` matches a run 3 days old, not one 10 days old (both without `days`); `gave_details` + `days: 7` matches details given 2 days ago, not 10 days ago, nor a run with none; `days` with `started` → 400 at `days`; the contacts list and the audience count agree — [intake-files/BRIEF.md:34](../../../intake-files/BRIEF.md)

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.segment-automation-days`, `operations.segment-gave-details`.
