Status: ready
Kind: flow
Depends on: none

# automation-date-order — fix-lane-six-edge-cases-2026-12-17-piwf

## Stories

A creator who picks an end before the start is told which date is wrong.

## Rules

- A reversed active or target window answers 400 on the end field on every save (AUT3).
- Nothing is saved.

## Acceptance criteria

- AC10: A reversed active or target window answers 400 naming the end field on every save; nothing saved

## Work items

- ROUTE R6 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.automation-dates-in-order`.
