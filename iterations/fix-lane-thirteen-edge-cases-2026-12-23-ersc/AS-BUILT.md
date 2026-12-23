# fix-lane-thirteen-edge-cases-2026-12-23-ersc — as built

Baseline: none · KICKOFF.md approved 2026-12-23

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Whose post was shared (#3, SPC1–SPC6) | The matcher's "any post" needs `isOwnSharedPost`. The intake settles it before the transaction (`readIsOwnSharedPost`): `hasAnySharedPostCandidate` first (the engine's candidate conditions, now one helper, `runCandidateOf`), then the stored post, then the one post read, which may ask for the owner's `username` (`isOwnerIncluded`); an own post is stored. Tests: the matcher, the Meta client, and the intake on a real database (stored, not stored, no owner named, another's with the catch-all, no answer, no permission, a refused token, none live, "one post") — the wrong thank-you failed before the change. 24 files, 616 passed | A "no permission" answer (codes 10, 200 and up) to the owner read does not break the account's login; only a refused token (190) does | A stranger's post may be refused with a permission code, which the comment's read treats as a broken login | [D20](plans/decisions.md) | this commit | 2026-12-23 · Claude (D4) |

## Revisions to upcoming rows

None.
