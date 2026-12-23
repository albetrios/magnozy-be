# fix-broadcasts-tell-the-truth-2026-12-23-pkas — as built

What was actually built, row by row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Baseline: none. Started 2026-12-23.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 16: the send replaces a scheduled broadcast in one step; a deleted segment is no longer named | As planned: `replaces_broadcast_id` on the send ends the old broadcast and sends the draft in one transaction with both rows locked, or changes nothing (`404` another account or organization, `409 transition_not_allowed` a draft or cancelled one). `segment_id` is `null` once the segment is deleted. People the replaced broadcast already reached (sent, unclear, or on their way) are recorded `skipped` · `already_received` in the new one, along a chain of edits too, so nobody gets it twice. The start duty moves those rows to the real start and counts them. A message picked before the swap is stopped when it is claimed. Tests: 9 cases of R1 and R2 fail on the old code (`broadcast.integration.test.ts`, `broadcast.validator.unit.test.ts`); 5 of 6 in `broadcast-replaced-reached.db.unit.test.ts` | the people already reached are left out | an edit of a "When their chat opens" broadcast would have written to them again | [D8](plans/decisions.md), [D9](plans/decisions.md), [D25](plans/decisions.md), [D27](plans/decisions.md) | ea31abf, 8c4b7aa, ec534dd | 2026-12-23 · owner (the bug-run prompt is the row review) |
| R2 | Bug 17: the guarded cancel, and a started broadcast is never replaced | As planned: `only_if_not_started` on the cancel and the replacing send answer `409 broadcast_already_started` for a sending or done broadcast. The Cancel button still stops a sending one. Tests: with R1 | none | — | [D10](plans/decisions.md), [D11](plans/decisions.md) | ea31abf | 2026-12-23 · owner (the bug-run prompt is the row review) |
| R3 | Bug 19: a disconnect ends the account's broadcasts | As planned, `disconnected` as the reason, in the commit of the disconnect. Also for Meta's deauthorize and data-deletion callbacks. The end duty cancels what it still finds, only while the account is still disconnected and its organization is not deleted. Rows are locked in id order, so a reply and a disconnect cannot block each other. Tests: 3 cases fail on the old code (`channel-connection-disconnect-readd.integration.test.ts`, `broadcast-duties.db.unit.test.ts`), 1 in `channel-connection-meta-callback.integration.test.ts` | Meta's callbacks cancel in the same commit | an account added back within the minute kept its old broadcasts | [D12](plans/decisions.md), [D13](plans/decisions.md), [D24](plans/decisions.md) | 3a0f2d3, d9b057f3 | 2026-12-23 · owner (the bug-run prompt is the row review) |
| R4 | Bug 22: not sure people count in sent, with their own number | As planned: `numbers.unconfirmed`, one recount migration. Also: a result that arrives after a cancel or disconnect still counts, and a reply from a not confirmed person counts. Tests: `broadcast-recipient-unconfirmed.db.unit.test.ts`, `broadcast-unconfirmed-migration.db.unit.test.ts`, `broadcast.serializer.unit.test.ts` | late results and replies of not confirmed people count | Sent and Replied would still have missed people | [D14](plans/decisions.md) | 8e6dd1a | 2026-12-23 · owner (the bug-run prompt is the row review) |
| R5 | Bug 23: tapped counts people | As planned: the first tap or counted link opening of each person adds one. The one-time recount keeps the number, never above `sent`, of broadcasts older than the release that stored taps per person. Tests: `broadcast-recipient-report.db.unit.test.ts`, `broadcast-taps-migration.db.unit.test.ts` | older broadcasts keep their number | their taps were never stored per person | [D15](plans/decisions.md), [D16](plans/decisions.md), [D22](plans/decisions.md), [D23](plans/decisions.md) | 8e6dd1a | 2026-12-23 · owner (the bug-run prompt is the row review) |
| R6 | Bug 26: the broadcast tells Instagram's stop | As planned: `sending_stop` (`reason`, `stop_until`) while a broadcast is sending or waiting for chats, read once per list through `ChannelBroadcastStopPort`. Tests: `instagram-send-lane.broadcast-stops.db.unit.test.ts`, `broadcast.serializer.unit.test.ts` | none | — | [D17](plans/decisions.md) | 44e6be9 | 2026-12-23 · owner (the bug-run prompt is the row review) |
| R7 | Acceptance | `plans/acceptance.md` filled; the Close gates (`plans/test-report.md`); the reported steps repeated in the running app | none | — | — | the close commit | 2026-12-23 · owner (the bug-run prompt is the row review) |

## Revisions to upcoming rows

- none

## Summary

- Planned, not built (deferred — user OK): none
- Built, not planned: people already reached are left out of an edit ([D25](plans/decisions.md)); Meta's callbacks cancel at once ([D24](plans/decisions.md)); the recount's cut-off from the database's own record ([D23](plans/decisions.md)); a picked message is stopped at its claim ([D27](plans/decisions.md)); late results and replies of not confirmed people count; one CI test group shared out ([D29](plans/decisions.md))
- Follow-ups for the next iteration: see [pending-and-deferred.md](plans/pending-and-deferred.md)

## Standing deviations

The complete list of where the code differs from the drop — a brief with no design drop.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| none | — | the build matches BRIEF.md | — | — |
