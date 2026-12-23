Status: ready
Kind: flow
Depends on: none

# today-is-today — fix-lane-fourteen-edge-cases-2026-12-23-qalx

## Stories

- As an owner I want "today" to mean my team's today so that a "today only" message reaches today's people.

## Rules

- C3 ([routes-final § 3](../../routes-final.md)).

## Acceptance criteria

- AC5: just after midnight, 1 day lists only people from after midnight — intake-files/BRIEF.md:36
- AC6: the organization's own time zone, the same people in a segment and a broadcast — intake-files/BRIEF.md:37

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.calendar-day-windows`.
