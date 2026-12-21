Status: ready
Kind: flow
Depends on: none

# tag-name-one-space — fix-lane-nine-edge-cases-2026-12-21-xshh

## Stories

- As a team member I want `sale  2026` and `sale 2026` to be one tag so that one audience is not split in two by a typing slip.

## Rules

- Every run of white space in a tag name becomes one space, after a comma becomes a space and before the trim and the 1–50 check — in the request schema, the run's tag step and the tag key (CT1, C4 — `data.tag-name-single-space`).
- No saved data is rewritten; the tag filter and the `tags` condition values stay as typed (CT2, [D13](../../decisions.md), [D14](../../decisions.md)).

## Acceptance criteria

- AC2: `Sale  2026` is saved as `Sale 2026`; creating `sale<tab>2026` beside `sale 2026` answers 409 `contact_tag_name_taken`; a legacy `sale  2026` on a contact goes with `sale 2026` removed, and stays one chip with `sale 2026` added — [intake-files/BRIEF.md:35](../../../intake-files/BRIEF.md)

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `data.tag-name-single-space`.
