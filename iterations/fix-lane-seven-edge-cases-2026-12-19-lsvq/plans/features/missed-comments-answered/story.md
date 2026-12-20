Status: ready
Kind: flow
Depends on: R2

# missed-comments-answered — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

A team that paused its only comment automation, or kept it a draft, answers the comments of that time when it goes live or uses Answer missed comments.

## Rules

- A comment with no log whose own event was processed is re-checked (NA2); an answered one is not.

## Acceptance criteria

- AC2: a comment from a quiet time is answered; an answered one is not

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.missed-comments-include-unlogged`.
