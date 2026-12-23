# fix-lane-thirteen-edge-cases-2026-12-23-ersc — as built

Baseline: none · KICKOFF.md approved 2026-12-23

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Whose post was shared (#3, SPC1–SPC6) | The matcher's "any post" needs `isOwnSharedPost`. The intake settles it before the transaction (`readIsOwnSharedPost`): `hasAnySharedPostCandidate` first (the engine's candidate conditions, now one helper, `runCandidateOf`), then the stored post, then the one post read, which may ask for the owner's `username` (`isOwnerIncluded`); an own post is stored. Tests: the matcher, the Meta client, and the intake on a real database (stored, not stored, no owner named, another's with the catch-all, no answer, no permission, a refused token, none live, "one post") — the wrong thank-you failed before the change. 24 files, 616 passed | A "no permission" answer (codes 10, 200 and up) to the owner read does not break the account's login; only a refused token (190) does | A stranger's post may be refused with a permission code, which the comment's read treats as a broken login | [D20](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| R2 | The welcome after an unanswered start (#9, WLC1–WLC4) | A starter question's tap carries `isFirstMessage` and `isOwnerChatting`, which its fall-through to a message already reads. The contact seam leaves a bare open uncounted (`isBareOpen`); the intake calls `recordContactFirstMessage` after the engine when the open started or moved a run. Tests on the real engine and database: an old link then "hi" (once), a live link, a link with a message, an old question (once), a live question — the two broken cases failed before the change. Unit 978 passed, intake database 52 passed | none | — | [D12–D14](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |
| R3 | The list's follow step and answering count (#14, #6, LTC1–LTC4) | `summary_has_follow_step`, one more computed column of the list's one query (the ask is on with at least one version, the engine's `followStepOf`) → `summary.has_follow_step`; `countLiveOfAccount` also counts, with the engine's candidate conditions (`runCandidateOf`) on the server clock → `meta.totals.answering_count`. OpenAPI map and example extended. Tests: serializer, service, repository and route (on, off, nothing to send, none; dates ended, not started, stopped, paused) | none | — | [D15](plans/decisions.md), [D16](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |

## Revisions to upcoming rows

None.
