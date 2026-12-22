# Pending and deferred — fix-lane-twelve-edge-cases

Started at planning; written during the build and completed at the Close, before the freeze (be-kickoff-iteration › Parallel lanes rule 14).

## Deferred work

None planned: every ROUTE row R1–R4 is in scope; R5 (acceptance) is the Close's `plans/acceptance.md`.

## Observations for a later iteration (not fixed here)

- **Taking a reaction back (`unreact`) ([D10](decisions.md)).** The intake skips it, so after C2 a heart she
  took back still shows on her message (her newest stored reaction). Storing the take-back (and reading it as
  "no reaction") belongs to a later inbox iteration.
- **A lost file-copy enqueue of an Instagram-app message ([D19](decisions.md)).** The inbox upkeep's late-copy
  sweep re-adds only her messages (its partial index is `sender_type = 'contact'`), so an app photo whose
  enqueue failed stays on Meta's link while it lives. Widening the sweep needs a new partial index on the split
  message table.
- **No backfill of a reaction's preview ([D17](decisions.md)).** A conversation whose newest message is a
  reaction taken in before the deploy keeps `last_message.preview: null` until its next message.
- **A retried reply's late echo (routes-final § 1.10).** A retry that fails again gets its first `sent_at`
  back (A4 IX3), so the retry's own late echo — Meta's time of the retry — falls outside the two-minute window
  and is still stored as an Instagram-app message.

## Website side (magnozy-fe's iteration of the same name)

#2, #3, #5, #7, #8, #10 and the website part of #4 (hide the reaction rows, show her emoji on the message,
"Reacted ❤️ to a message" in the list) are built by magnozy-fe's iteration
`fix-lane-twelve-edge-cases-2026-12-22-jhbw` against the contract in `plans/routes-final.md` (C1–C4); its own
plan says which of C1, C3 and C4 the website's existing drawing already covers.
