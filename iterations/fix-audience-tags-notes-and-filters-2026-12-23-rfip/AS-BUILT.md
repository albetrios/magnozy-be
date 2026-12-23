# fix-audience-tags-notes-and-filters-2026-12-23-rfip — as built

What was actually built, ROUTE row by ROUTE row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Started 2026-12-23.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 9: one tag per word (TG1, [D4](plans/decisions.md), [D5](plans/decisions.md)) | As planned: `contactTagText` composes first (NFC); `contactTagKey` composes again after the lower case; `contactTagSpellings` gives the typed, composed, decomposed and one-sign Indian-letter forms; one SQL fold in `contact-tag.repository.ts` (`foldedName`, `composedName`) for the missing-row insert, the held spellings, the account's spelling, the name lock, `used_by` and the warnings; the account's stored form is reused; automation tag lists and trigger tags follow the key. Tests: 23 red before; the contact, contact-tag, automation-tags and inbox tag tests green (733 with R5) | The one-sign Indian letters (U+095B "ज़") are a third form | Unicode never composes them, so a tag stored with one is in neither form | [D4](plans/decisions.md) | `43d35b0` | 2026-12-23 · owner ([D3](plans/decisions.md)) · `43d35b0` |
| R5 | Bug 14: whole tags in the export (EX1, [D10](plans/decisions.md)) | As planned: `csvCell` writes an item that holds the separator or a quote in double quotes. Tests: 4 red before; `record-fields.to-text.unit.test.ts` and `contact-export.integration.test.ts` green | A list item that is an object (none is exported today) is quoted too | its JSON holds quotes | [D10](plans/decisions.md) | `41c85c6` | 2026-12-23 · owner ([D3](plans/decisions.md)) · `41c85c6` |
| R2 | Bug 10: the direct-message window (SG1, C1, [D6](plans/decisions.md)) | As planned: `last_direct_message_within_days` on `active`, with the time zone, the messages (en, es), OpenAPI and the overview. Tests: 10 red before; the new `instagram-honest-audience-filters.e2e.test.ts` (signed webhooks, real routes) shows the list, the segment and the broadcast count agree | — | — | [D6](plans/decisions.md) | `fd55e0b` | 2026-12-23 · owner ([D3](plans/decisions.md)) · `fd55e0b` |
| R3 | Bug 11: every comment on the post (SG1, C3, [D8](plans/decisions.md)) | `commented` counts her distinct comments over the stored comments **and** the automation comment logs, by the comment's own time; EXPLAIN reads both contact indexes. The stored comments come through the inbox port (`SegmentInboxConditionPort`, built in `app-contact-inbox.repository.ts`), so `broadcast/` imports no channel folder. Tests: 6 red before | The logs stay in the count; the window reads the comment's own time in both | some comments are only in the logs: those logged before the comment inbox existed, or whose inbox month part was dropped first | [D12](plans/decisions.md) | `a58c603` | 2026-12-23 · owner ([D3](plans/decisions.md)) · `a58c603` |
| R4 | Bug 12: any source automation (SG1, C2, [D9](plans/decisions.md)) | As planned: `came_in` · `first_automation` without a value is "a first automation is known", a deleted one too, as the contact list shows it. Tests: 3 red before | — | — | [D9](plans/decisions.md) | `a59a4ef` | 2026-12-23 · owner ([D3](plans/decisions.md)) · `a59a4ef` |

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): none.
- Built, not planned: the close review's fixes ([D13](plans/decisions.md)): a row for each form contacts hold, the tones-apart form, one length rule for every tag filter; the last look's fixes ([D14](plans/decisions.md)): the invitation email's whole first character (bug 15's server half); the inbox port for the stored comments and the logs beside them (R3, [D12](plans/decisions.md)).
- Follow-ups for the next iteration: [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md).

## Standing deviations

The complete list of where the code differs from the drop (Baseline none).

None.
