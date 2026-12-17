Status: ready
Kind: flow
Depends on: none

# follow-ask-limit — fix-lane-six-edge-cases-2026-12-17-piwf

## Stories

A customer asked to follow first is asked at most four times.

## Rules

- The follow ask stops after the first ask plus three asks again (RUN1).
- A later tap still checks; following lets the run go on.

## Acceptance criteria

- AC9: After four follow asks a not-following check sends no new ask; a later tap still checks and following goes on

## Work items

- ROUTE R5 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.follow-ask-capped`.
