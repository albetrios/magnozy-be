Status: ready
Kind: flow
Depends on: none

# opt-out-holds — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

A person who commented a keyword and then wrote STOP stays opted out when the team goes live later.

## Rules

- A keyword comment at or before `opted_out_at` is passed over (NA1); one after STOP still clears it (D49).

## Acceptance criteria

- AC1: an old comment leaves the opt-out and starts no run; a newer one clears it

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.opt-out-before-stop-holds`.
