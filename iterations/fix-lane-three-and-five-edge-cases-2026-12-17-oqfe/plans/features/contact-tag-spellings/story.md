Status: ready
Kind: flow
Depends on: none

# contact-tag-spellings — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Stories

As a team member tagging contacts, one tag stays one tag whatever capitals I type, removing ignores capitals, and an over-long name is refused instead of cut.

## Rules

- CT1, CT2: spelling step for add (under the account lock) and remove ([§ 4](../../routes-final.md)).
- CT3, CT4: length checked before any cut; invisible-only names refused.

## Acceptance criteria

- AC6: Adding 'Sale' and 'SALE' (one save, or two saves at once) leaves the contact and the catalog with one tag; count and filter find every contact (#36)
- AC7: Removing 'vip' removes 'VIP', in the single and the bulk remove (#37)
- AC12: A 70-letter new tag name answers 400 "1 to 50 characters" (#38)

## Work items

- ROUTE R4, R9 in [KICKOFF.md](../../../KICKOFF.md); requirements: `data.one-tag-per-spelling`, `operations.tag-name-length-refused`, `operations.tag-remove-ignores-capitals`.
