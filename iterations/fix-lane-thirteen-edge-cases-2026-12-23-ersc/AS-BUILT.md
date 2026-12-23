# fix-lane-thirteen-edge-cases-2026-12-23-ersc — as built

Baseline: none · KICKOFF.md approved 2026-12-23

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Whose post was shared (#3, SPC1–SPC6) | The matcher's "any post" needs `isOwnSharedPost`. The intake settles it before the transaction (`readIsOwnSharedPost`): `hasAnySharedPostCandidate` first (the engine's candidate conditions, now one helper, `runCandidateOf`), then the stored post, then the one post read, which may ask for the owner's `username` (`isOwnerIncluded`); an own post is stored. Tests: the matcher, the Meta client, and the intake on a real database (stored, not stored, no owner named, another's with the catch-all, no answer, no permission, a refused token, none live, "one post") — the wrong thank-you failed before the change. 24 files, 616 passed | A "no permission" answer (codes 10, 200 and up) to the owner read does not break the account's login; only a refused token (190) does | A stranger's post may be refused with a permission code, which the comment's read treats as a broken login | [D20](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| R2 | The welcome after an unanswered start (#9, WLC1–WLC4) | A starter question's tap carries `isFirstMessage` and `isOwnerChatting`, which its fall-through to a message already reads. A bare open was handled here too, until `main`'s own rule for it replaced that at the merge ([D28](plans/decisions.md)). Tests on the real engine and database: an old link then "hi" (once), a live link, a link with a message, an old question (once), a live question — the two broken cases failed before the change. Unit 978 passed, intake database 52 passed | none | — | [D12–D14](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| R3 | The list's follow step and answering count (#14, #6, LTC1–LTC4) | `summary_has_follow_step`, one more computed column of the list's one query (the ask is on with at least one version, the engine's `followStepOf`) → `summary.has_follow_step`; `countLiveOfAccount` also counts, with the engine's candidate conditions (`runCandidateOf`) on the server clock → `meta.totals.answering_count`. OpenAPI map and example extended. Tests: serializer, service, repository and route (on, off, nothing to send, none; dates ended, not started, stopped, paused) | none | — | [D15](plans/decisions.md), [D16](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| R4 | — (added at kickoff, see Revisions) | A live or paused edit works out where each stored list message went (`automationMessagePlaces`), ends only who has nothing left, renumbers the open runs' messages (`moveListMessagesOfOpenRuns`), then moves each run's place and the versions drawn for it, all in the save's transaction. Messages before it: `keptMessageCount` in the seam became `messagePlaces` / `messageNumbers`. Tests: 14 list cases; on the real database a middle and the first message removed (live, paused, waiting, being sent), two removals in a row, a removed message with a picture before another kind, the versions — the middle removal cancelled everyone waiting before the change | a new row | the merged fix keeps by count, not by message | [D21–D23](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| R5 | Acceptance, reviews and Close | Two independent reviews of the diff (correctness; tenant isolation): no critical, one major, six minor, all fixed with tests; the first Close run found one more, a cancel that could stall on thousands of runs (D27) — the claim checks the row it read (D24), a save retried after a lock conflict, a taken end place, `updated_at` never before `created_at`, D25 and D26 | — | — | [D24–D27](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| Merge | — | `main` merged in twice, up to `41a9968` (lanes 14 and 15 and the final partly fixed bugs, pull requests 115–117); nine conflicts, both sides kept, except this lane's bare-open handling | — | — | [D28](plans/decisions.md), [D29](plans/decisions.md) | the merge commit | 2026-12-23 · Claude (D4) |
| R6 | — | After the merges, a second independent check: one minor race in the claim (a message that took a removed one's number and kind); the claim now matches the row's change time, with a test that failed before | — | — | [D30](plans/decisions.md) | the fix commit | 2026-12-23 · Claude (D4) |

## Revisions to upcoming rows

- #R4: "Bug 2, the other half: a message removed before others keeps the later ones on their way" (sub-domain; depends on none; AC8) is added; the acceptance row becomes R5 — [D21](plans/decisions.md).

## Summary

- Planned, not built (deferred — user OK): none.
- Built, not planned: R4, the other half of bug 2 ([D21–D23](plans/decisions.md)), with its check at the claim ([D24](plans/decisions.md)); a stranger's post never breaks the account's login ([D20](plans/decisions.md)).
- Follow-ups for the next iteration: [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md).

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| A live edit's removed message (#2) | the sending plan v8, line 682: a waiting row whose message number no longer exists is cancelled | by message, not by number: only a removed message's own wait ends, and only when no message is left after it | fix-lane-thirteen-edge-cases-2026-12-23-ersc | [D21–D23](plans/decisions.md) |
| An unmatched starter question while the owner chats (#9) | the catch-all answered over the owner | it waits, as for every other message | fix-lane-thirteen-edge-cases-2026-12-23-ersc | [D14](plans/decisions.md) |
