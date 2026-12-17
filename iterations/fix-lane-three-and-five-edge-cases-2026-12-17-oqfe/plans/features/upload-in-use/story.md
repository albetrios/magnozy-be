Status: ready
Kind: flow
Depends on: none

# upload-in-use — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Stories

As a team member deleting a file, I can not break the team logo or a profile photo by deleting the file it shows.

## Rules

- UP1: 409 `upload_in_use` while a logo or profile photo uses it ([§ 6](../../routes-final.md)).

## Acceptance criteria

- AC9: Deleting a file that is a team logo or a profile photo answers 409 and the picture keeps working (#12)

## Work items

- ROUTE R6 in [KICKOFF.md](../../../KICKOFF.md); requirements: `files.in-use-not-deletable`.
