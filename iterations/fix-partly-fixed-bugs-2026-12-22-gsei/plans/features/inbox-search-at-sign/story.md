Status: ready
Kind: flow
Depends on: none

# inbox-search-at-sign — fix-partly-fixed-bugs-2026-12-22-gsei

## Stories

- As a team member I want to type "@q" in the inbox search without the inbox failing.

## Rules

- IC1–IC2: `q` checked once on the typed text, its `@` dropped once; the contacts search unchanged (`quality.search-checked-once`).

## Acceptance criteria

- AC4: `?q=@q` answers 200 and searches `q`; `?q=@` answers 400 — intake-files/BRIEF.md:38
- AC5: the contacts search answers `@ab` as before — intake-files/BRIEF.md:38

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `quality.search-checked-once`.
