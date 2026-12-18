Status: ready
Kind: flow
Depends on: none

# keyword-warning-winner — fix-lane-six-edge-cases-2026-12-17-piwf

## Stories

A creator told about a shared keyword learns which automation really answers.

## Rules

- The warning follows the engine order (AUT1).
- Disjoint exact targets get no warning (AUT2).
- Every other clash keeps its message.

## Acceptance criteria

- AC6: A on one post (older) + B on any post (newer): the warning names A on its post and B elsewhere
- AC7: Two automations on two different single posts with one keyword: no warning
- AC8: Two any-post automations sharing a keyword keep today's warning

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.keyword-warning-names-real-winner`.
