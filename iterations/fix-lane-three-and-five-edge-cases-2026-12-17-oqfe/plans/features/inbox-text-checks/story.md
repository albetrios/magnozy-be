Status: ready
Kind: flow
Depends on: none

# inbox-text-checks — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Stories

As a team member replying in the inbox, an empty or invisible reply tells me to write a message first instead of talking about byte limits.

## Rules

- IM1: own message for an empty reply ([§ 3](../../routes-final.md)).
- IM2: invisible-only team reply and saved reply text are blank (`isBlankText`).

## Acceptance criteria

- AC5: A team reply of '   ' answers 400 with the "write a message first" message; one over 1000 bytes keeps the byte message (#40)
- AC13: A team reply, a saved reply and a tag of only zero-width spaces answer 400 (#39)

## Work items

- ROUTE R3, R9 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.invisible-text-is-blank`, `operations.team-reply-empty-message`.
