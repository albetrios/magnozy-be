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
- ~~**A retried reply's late echo (routes-final § 1.10).**~~ **In scope and fixed at the R1 review**
  ([D26](decisions.md), [D27](decisions.md)): a retry that fails `no_answer` keeps the retry time, so its late echo
  confirms it; one that reaches nothing keeps a maybe-delivered first try's reason at its first time.
- **Both sends of a confirmed resend delivered.** When the first send and a `confirm_resend` retry both reached
  her, the first echo confirms the reply and the second — another Meta id, the same text — is stored as an
  Instagram-app message (the matcher takes one echo per reply). Telling it from a message the owner typed in the
  app needs more than the text; left for a later inbox iteration.
- **A `worker_lost` captioned file reply confirmed by its file's echo ([D28](decisions.md)).** It saves
  `text_not_sent`; when the lost worker had in fact sent the caption too, the caption's echo is taken as ours
  (`isOurs`) but does not clear the reason.

## Website side (magnozy-fe's iteration of the same name)

#2, #3, #5, #7, #8, #10 and the website part of #4 (hide the reaction rows, show her emoji on the message,
"Reacted ❤️ to a message" in the list) are built by magnozy-fe's iteration
`fix-lane-twelve-edge-cases-2026-12-22-jhbw` against the contract in `plans/routes-final.md` (C1–C4); its own
plan says which of C1, C3 and C4 the website's existing drawing already covers.
