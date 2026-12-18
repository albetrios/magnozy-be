# Merge log — fix-lane-three-and-five-edge-cases

Every merge into this iteration's branch (lane A, the main checkout): `main`, Lane 1's branch
(albetrios/magnozy-be#63, `claude/cool-davinci-j5srqe`, which this branch is built on until #63
merges) and the row patches. Rows were built in worktrees and applied to lane A with
`git apply --3way --index`; only those with a conflict are listed in the row table.

## Branch merges

| # | Merged | Into lane A at | Commit | Conflicts | Resolution | Tests after the merge | `pnpm docs:all` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | Lane 1 `claude/cool-davinci-j5srqe` (at its then head) | 2026-12-17 20:16 IST | 2b74e80 | none | — | the plan commit's pre-commit (`test:global` and the static steps) | run |
| B2 | Lane 1 `claude/cool-davinci-j5srqe` fa6c174 (its merge of `main` 1c7a6a3) | 2026-12-17 21:58 IST | 2e4f5f3 | none | — | pre-commit (`test:global`, static steps) | run |
| B3 | `origin/main` 7b0d0c7 (#65, answer comments from before go-live) | 2026-12-18 06:09 IST | b45078e | `src/domains/app/sub-domains/automation/automation.routes.ts` — the go-live route description: ours (R2 / R10 / D29, go-live's `409 automation_not_ready` list) vs theirs (the 7-day past-comments read) | both kept: theirs' sentence "A comment or ad-comment automation also queues a 7-day past-comments read (…)" inserted before "Strictly empty body." in ours; risk low (one description string) | automation integration + automation-backfill integration in the R5/R6 run: 15 files, 341 tests passed | run; only the gitignored OpenAPI / Postman files changed |
| B4 | Lane 1 `claude/cool-davinci-j5srqe` 4bef28c (its merge of `main` 7b0d0c7) | 2026-12-18 06:44 IST | 4173826 | none | — | none needed: the merge changes no file (Lane 1's new commit only merged `main` 7b0d0c7, already merged here as B3); `pnpm ci:quality` on 4173826 passed | not run (no tree change) |
| B5 | `origin/main` d092bf3 — Lane 1 (#63, squashed as c14774a), Lane 4 (#66, 8b142a6) and Lane 2 (#68, d092bf3) | 2026-12-18 21:59 IST | bec17ee | 17 files conflicted because #63 landed squashed; re-merged against Lane 1's head 4bef28c as the base (its squash's tree is the same), six real conflicts were left: `automation.routes.ts` (the go-live description), `en`/`es` `errors.json` (the resource names), `docs/reference/api/response-codes.md` (the long reason line), `tracked-link.integration.test.ts`, `contact-tag.integration.test.ts`; and one compile break, `automation.validator.unit.test.ts` (Lane 2 changed `assertNoContentProblems` to take `{ problems }`) | both kept everywhere: Lane 2's post-check sentence placed after "the way to start complete" in ours; the resource names are the union ("Two-factor method", "Contact bulk deletion", "Tracked link", "Contact tag"); main's reasons (`webhook_url_in_use`, `email_code_always_on`, `email_code_already_added`, `billing_account_missing`) inserted around ours; our #28 tracked-link tests beside main's #27 test; the contact-tag `errorOf` type widened to `detail?` and `errors?`; our two validator calls moved to the object signature; risk medium (six files, all text or tests) | `tsc` clean; the DB lanes over the 32 files the merge reaches: 31 passed, 1 failed — `contact-tag-event.service.db.unit.test.ts` (AC-5.5), an R4 miss the merge only surfaced, fixed in its test ([D37](decisions.md)); then every `*.db.unit.test.ts` of the touched domains (see the test report); the merge commit's pre-commit (`test:global` and the static steps) | run: the go-live description changed |
| B6 | `origin/main` e6f5249 — Lane 6 (#67: #10, #21, #32, #45, #47, #53) | 2026-12-19 00:13 IST | 1712356 | one: `docs/reference/testing/test-selection-log.md` (both iterations appended their row); the files both lanes changed (`automation.validator.ts`, `automation-run-matching.util.ts`, `automation.routes.ts`, the automation and upload integration tests, `user.service.ts`, `en`/`es` `errors.json`) merged as text with no conflict | both rows kept, Lane 6's first (merged first); risk low (Lane 6's #45 ranks target-specific automations and #53 checks the date order; ours fold keyword text and check go-live content — different functions) | `tsc` clean; unit 3 files / 198 (validator, matching, user service); integration 3 / 108 (automation, upload, framework errors); application role 2 / 102; the merge commit's pre-commit | run: the go-live description merged |

## Row patches with a conflict

| Row | File | Sides | Resolution | Risk | Tests |
| --- | --- | --- | --- | --- | --- |
| R6 (61282cd) | `docs/reference/api/response-codes.md` (single long table lines) | R6's two insertions (the `upload_in_use` 409 row text and the reason-registry entry) vs R5's and R8's edits on the same lines | R6's two insertions re-applied token by token onto lane A's text; every other row's wording kept | low (docs only) | docs lint in the pre-commit; upload DB tests 10 files / 112 passed after R6's review fix |

## Notes

- Lane 1's later fixes, and `main`, are merged again right before every push (the owner's rule);
  each further merge gets a row here.
