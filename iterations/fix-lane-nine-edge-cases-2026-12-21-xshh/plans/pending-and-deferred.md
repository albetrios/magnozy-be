# Pending and deferred — fix-lane-nine-edge-cases

Written at planning; updated before the freeze (be-kickoff-iteration › Close).

## Deferred work

- **A suspended member's holds (#58, [D19](decisions.md)).** A suspension does not end the membership, so the leave step does not run and the conversations a suspended member holds stay held. They still free themselves through the 24-hour idle release (which wakes their held messages), and an Owner can reassign them. Releasing them at suspension belongs with the suspension rules, in a later iteration.

## Observations for a later iteration (not fixed here)

- **Saved look-alike tags (#56, [D13](decisions.md)).** Tags saved before this fix with two spaces stay as saved; owners merge them with Merge. A one-off read of the stored names would show how many exist (not run here: no production data in this lane).
- **Conversations held by members who left before the fix (#58, [D18](decisions.md)).** Not rewritten: the 24-hour idle release frees them and wakes their held messages, or the Owner reassigns them.

- **Tag filters match one way (#56, [D14](decisions.md)).** A filter or condition value matches as typed and single-spaced, so the legacy `sale  2026` finds both spellings but `sale 2026` does not find a contact still holding the legacy `sale  2026`. Merging the look-alikes (D13) closes it for good.

## Website side (magnozy-fe's iteration of the same name)

The website rows of Lane 9 (#50 #51 #53 #54 #55 #59 #60 #61 #62 #63) and the website halves of #52 (C1), #56 (C4) and #57 (C2) are built by magnozy-fe's iteration `fix-lane-nine-edge-cases-2026-12-21-xshh` against the contract in [routes-final.md](routes-final.md) ([D6](decisions.md)).
