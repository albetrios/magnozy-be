Status: ready
Kind: flow
Depends on: R3

# recheck-counts-once — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

The team sees a person's real number of comments after a re-check.

## Rules

- A re-check event adds nothing to `comment_count` (NA3).

## Acceptance criteria

- AC3: the re-check leaves `comment_count` as it was

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.recheck-counts-once`.
