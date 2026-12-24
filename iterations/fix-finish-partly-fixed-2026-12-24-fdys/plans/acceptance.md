# Acceptance — fix-finish-partly-fixed-2026-12-24-fdys

Live check: the running app with a fake Instagram, 2026-12-24, every case twice ([AS-BUILT.md](../AS-BUILT.md) › Live check).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — R4 #2a: message 2 removed and message 3's text edited in one save: who waited for message 3 gets it, with the new text | owner's brief | met | `automation-run.integration.test.ts`, `automation-message-places.util.unit.test.ts`. Live: seen on the website and by API, also when the edit takes over the removed message's link or words |
| AC-2 — R4 #2b: the next message has a picture: who waited for the removed one gets text and picture | owner's brief | met | `automation-run.integration.test.ts` › the next message is a text with a picture; `instagram-outgoing-message-move.db.unit.test.ts`. Live: seen on the website and by API |
| AC-3 — R4 #2c: message 9 of 10 removed: message 10 arrives | owner's brief | met | `automation-run.integration.test.ts` › a full list of ten; `instagram-outgoing-message-move.util.unit.test.ts`. Live: seen on the website and by API |
| AC-4 — R4 #2: the removed message is never sent; pause with cancel still cancels all | bug page | met | `automation-run.integration.test.ts`; for pause with cancel, `automation-run.service.unit.test.ts` and `automation-run.service.db.unit.test.ts`. Live: both seen |
| AC-5 — R4 #3: a link-only share of the own post gets the message; of another account's, nothing from this automation | owner's brief | met with the fake Instagram; **needs a real Instagram check** | `instagram-webhook-intake.processor.db.unit.test.ts`, `instagram-media-link.util.unit.test.ts`. Live: the own post by id and by every form of its link; another account's never |
| AC-6 — R4 #10: a count that stopped shows the DMs really sent, flag on and off; new DMs still add one each; a second run changes nothing | owner's brief | met, **one case open**: a restart during the recount | `message-month-count.recount.db.unit.test.ts`, `message-month-count.not-sent.db.unit.test.ts`, `message-month-count-recount.integration.test.ts`. Live: right with the flag on and off. Open case: RECOUNT_RESULT_PLACEHOLDER |
| AC-7 — R5 #9: a stored pair is one tag: one per person, one row, groups and filters by either spelling find the same people, other organizations untouched | owner's brief | met | `contact-tag-one-spelling-migration.db.unit.test.ts` (other organizations untouched too), `contact-tag.integration.test.ts`. Live: two teams that held both spellings before the migration |
