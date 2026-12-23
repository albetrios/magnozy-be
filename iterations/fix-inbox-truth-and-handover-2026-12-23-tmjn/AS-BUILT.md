# fix-inbox-truth-and-handover-2026-12-23-tmjn — as built

Baseline: none · KICKOFF.md approved 2026-12-23

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | IE1–IE2: an echo is told by id, by words, else read again | An echo that cannot be told is kept as the owner's at once; the reply's settlement removes the copy that carries its own id (`removeEchoCopiesOfReply`), or shows it as the owner's (`showKeptOwnerFile`); until then a file changes nothing else on the chat. A file reply keeps `attachments[0].meta_message_id`. Tests: 7 failed before; all of the sub-domain pass after | No waiting: the first build (`825031c`) let the event try again, and the review showed that holds the whole account's queue. Also closed: an owner's photo after a reply its echo had settled, and an owner's voice note taken for a photo | Nothing lost, nobody delayed | [D7](plans/decisions.md), [D20](plans/decisions.md), [D21](plans/decisions.md), [D23](plans/decisions.md), [D24](plans/decisions.md) | `825031c`, `68962b0`, `50c91a8`, `5aea296`, `f9cb120`, `8376cdd`, `5118291` | 2026-12-23 · Claude (D3) |
| R2 | IL1–IL2: the list line follows; old lines corrected | `applyMessageChange` locks the conversation, changes the message, and rewrites the preview when it is the newest; `last_message.is_unsent` is read from the message itself. Migration `20261223072229`. Tests: 5 failed before; 349 pass after. The migration on stale lab data: 2 lines corrected, the 16 others byte-identical, row security forced again | The lock now comes before the message, as in every other writer | One lock order | [D8](plans/decisions.md), [D9](plans/decisions.md) | `cd262e4` | 2026-12-23 · Claude (D3) |
| R3 | IF1: links for the team's message files on the message list | `createInboundMessageFileReadUrls` accepts the `message-media` prefix of the organization too. Tests: 1 failed before; other purposes, unconfirmed files and other organizations stay without a link | — | — | [D11](plans/decisions.md), [D19](plans/decisions.md) | `bc0df64` | 2026-12-23 · Claude (D3) |
| R4 | IH1: the stop moves to the reply's acceptance | In the settlement (first try and retry) and in the echo that proves a reply, before the conversation lock; the echo asks `hasTeamReplyToSettle` first, without a lock. Tests: 4 failed before; 104 pass after | — | — | [D12](plans/decisions.md) | `29be3ff`, `b5bd5c9` | 2026-12-23 · Claude (D3) |
| R5 | IT1, MR1: a holder must be allowed to answer | `releaseMembershipHolds` on the leave port, called with the member's codes after a role change and for the former owner of a transfer; the app releases through the existing release when `contact:update` is gone. A stored holder is checked for that right in its own statement under the membership's share lock. Built in a parallel lane. Tests: 19 failed before; 149 in the same files pass after, 1978 across the related suites | The assign now locks the membership before the conversation; the take's race answers `403 missing_permission`; the field error says "who can answer chats" | A transfer and an assign to the new owner could otherwise deadlock; a Viewer is an active member, so the old words were untrue | [D13](plans/decisions.md), [D14](plans/decisions.md), [D15](plans/decisions.md) | `a0b3361` | 2026-12-23 · Claude (D3) |
| R6 | IS1: the text of a button message is reported | `sentText` is the message's text or the button template's (`templateTextOf`, the existing helper). Tests: 3 failed before; 1505 pass after. Built in a parallel lane | — | — | [D16](plans/decisions.md) | `a47377b` | 2026-12-23 · Claude (D3) |

## Revisions to upcoming rows

None. R1 was revised after the pre-merge reviews: [D20](plans/decisions.md) to [D29](plans/decisions.md).

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: a message proved sent only by Instagram's late echo or a tap has no text in the inbox (known before, plain text too); see [pending-and-deferred.md](plans/pending-and-deferred.md)

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| none | — | a brief with no design drop; the build matches BRIEF.md | — | — |
