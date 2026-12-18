Status: ready
Kind: flow
Depends on: none

# team-ownership-once — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As a team owner who gives the team away, I want exactly one transfer to win when I click twice, so the team never ends with two Owners.

## Rules

- The decisions of row R1 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC1 (#8): Two transfers at once: one 200, the other 403; one Owner

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirement: `operations.one-owner-per-transfer`.
