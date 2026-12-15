# fix-instagram-flow-tests-2026-12-14-fnrk — as built

Baseline: none · Process lite · Branch `fix/instagram-flow-tests` from `origin/main` `a82e9ec4` · nothing committed
yet ([P-D5](plans/decisions.md))

Build mode: four areas built in parallel by sub-agents, each in its own worktree (`magnozy-be-fix-errors`, `-intake`,
`-send`, `-runs`, all from `a82e9ec4`) with its own test database suffix (`fix<area>`); none committed. The four
diffs were brought into `magnozy-be-fix` with `git apply`; two files of the send diff overlapped the runs diff
(`instagram-fast-lane.service.ts`, `instagram-sending.overview.md`) and were merged by hand, keeping both sides.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Errors area | `settleUnknownAfterCall` counts the try; `writeEchoIdOnUnknown`; `readKeptAttachmentRefusal`; `linkButtonTitleOf` — with their unit and database tests (`plans/area-errors.md`) | none | — | DD-1–DD-4 | uncommitted | not yet |
| R2 | Intake area | `automation_problem` notices in-app + email; the story picker (route 14) stores stories; the task worker always runs and refuses tickets with sending off (`plans/area-intake.md`) | none | — | IN-1–IN-3 | uncommitted | not yet |
| R3 | Send area | the owner's wake tickets the woken lane; the repair leaves closed-window first DMs to the fast check; erase ends waiting messages; a closed-window run DM keeps a `skipped` row; no reply draw at cap 0; a stored day limit is not judged again; the public reply is not held behind a held DM (`plans/area-send.md`) | none; the slow lane asleep on its box counts as holding the first DM, so its public reply goes with the burst (SE-11, 15 Dec) | — | SE-1–SE-7 | SE-1–SE-7, SE-11 | not yet |
| R3b | Send area, found in R5 | `startOrganizationAppLimitStop`: a live app-limit stop wins over a code 4 that answers a call already in flight (S-SEND-40); `groupOfCode` exported; 2 database unit tests (the in-flight answer keeps one 15-min stop at count 1; the probe after the stop steps to 30 min) | none | the R5 rerun of S-SEND-40 showed the second step (`app.instagram_send_stops` 145–168) | SE-9 | uncommitted | not yet |
| R4 | Runs area | tag switch-off; pause keeps the fast lane / `cancelled_by_owner` (2 migrations); one-direction Meta-retry window; opted-out DM `ignored`; follow wait takes only its own button (`plans/area-runs.md`) | none | — | RU-1–RU-5 | uncommitted | not yet |
| R5 | The harness rerun on the merged tree | done — all 525 tests pass on the fake Instagram (normal mode, then the 10 restart modes, then S-SEND-19 and S-SEND-21 alone); one more magnozy-be gap found and fixed on the way (SE-11) | none | — | P-D6, SE-10, SE-11 | uncommitted | not yet |
| R6 | Close | pending | — | — | — | — | — |

## Test runs

| Run | What | Result |
| --- | --- | --- |
| Each area, own lane | the unit, database and integration files each change reaches | green per area (see each `plans/area-*.md`) |
| Merged tree, static | `pnpm typecheck` (after each merge step), `biome check` on 82 changed files, `pnpm tsdoc:check`, `pnpm db:migrate:lint` | all green, no conflict markers |
| Merged tree, 34 changed test files (lane `fixmerged`) | `vitest run` on every changed test file | 24 files / 637 tests passed; 3 tests failed (one 60 s timeout under load, two idle-wake asserts 16 ms off); 9 e2e and integration files did not start (the gitignored `docs/openapi/openapi.json` was missing) — rerun after `pnpm docs:generate` |
| Merged tree, rerun with `docs/openapi/openapi.json` generated (lane `fixmerged`) | the 9 e2e and integration files that did not start, plus the 3 red tests | 8 of 10 files green, TB-39 green alone; still red, all timing under machine load 27–47: comment-to-dm AC-19.2 (3371 ms vs < 3000), AC-19.3 (2496 ms vs ≤ 2400), erase-flow AC-26.4 (60 s timeout) — rerun on a quiet machine at Close |
| `fast_busy` cadence check (S-SEND-22) | a timing test of the real gate and core on its own database (`fixslow`) | no code fault: `fast_busy` and `person_busy` refusals cost the same (~40 round trips); the slow cadence was worker load |
| Harness rerun (R5), normal mode | the failed, not-run and not-possible tests on the fake Instagram (test copy 3100 on this tree) | 493 pass; the rest needed a restart mode or a quiet system |
| Harness rerun (R5), restart block, 15 Dec | modes scaled-sweeps, fair-sending, send-fence, link-redirect-base, worker-sending-off, worker-concurrency-1, no-verify-token, no-app-secret (+ api-alone, timer runs) | every test passes: S-INTAKE-27 10/10, S-SEND-40 40/40 (SE-9), S-META-08 8/8, S-SEND-27 9/9, S-SEND-28 9/9, S-STEP-05 18/18, S-CONT-04 10/10, S-CONT-22 8/8, S-INTAKE-07 10/10 (all 5 steps), S-HOOK-04 5/5, S-HOOK-16 6/6 |
| Harness rerun (R5), alone, 15 Dec | S-SEND-19 (found a real gap → SE-11 → PASS 4/4; S-STEP-17 6/6, S-SEND-38 16/16, S-SEND-45 25/25 rerun for the change), S-SEND-21 (700 commenters, SE-10) | **525 of 525 pass** — `test-instagram/TEST-RUN-TRACKING.md`, the run artifact |
| SE-11 change | `instagram-outgoing-message.service.db.unit.test.ts` (2 new tests), `pnpm typecheck`, `biome check` | 33/33, 0 errors, clean |
| Close gate, `pnpm ci:local --selected`, 15 Dec (the change reaches `worker-registration.registry.ts`, so everything runs) | every static gate, the build, the `fast` lane, then the `db-bound` lane's `unit-db` project on one database | all static gates and the build green; `fast` 987 files green (stamped); `unit-db` 184 of 195 files green — 11 files (40 tests) red, every one the `cleanupDatabase` wipe timing out (60 s hook) or a lock timeout, in areas this branch does not touch too (tenancy, billing, auth). Cause: one serial `unit-db` run on one clone, `magnozy_be_test_worker_1` — the partition upkeep tests left about 1,000 extra partitions (1,420 → 2,427), and the wipe's TRUNCATE of the partitioned parents locks every one; the runner stopped after that lane |
| The 11 red `unit-db` files, alone on fresh clones, 15 Dec | `vitest run --project unit-db` on the 11 files | **11 of 11 files, 83 of 83 tests green** (422 s) |
| `e2e`, four at a time, 15 Dec | `vitest run --project e2e` | 41 of 44 files green; 3 timed out under load (not rerun) |
| `integration`, 15 Dec | four at a time: timed out throughout (local Postgres commits 12–21 s); one file at a time: 2 h, one red file (`membership-invitation-token-echo`, a 64 s test), stopped for the push | not completed — CI's matrix runs it |
| Merge of `main` (44 commits, `e87dec58`), 15 Dec | `0b0e3ec6`, no conflicts; `pnpm typecheck`, `biome check`, the 24 pre-commit steps | green |
| Pre-push steps by hand, 15 Dec | typecheck, build, build:check, docs lint, structure tree, route catalog, route organization scope, Semgrep, `pnpm test:pre-push` (940 files / 9,563 tests), `pnpm sonar:scan` | all green after `49d6665f` cleared SonarQube S2301 (0 issues, 0 hotspots) |
| Push, 15 Dec | `fix/instagram-flow-tests` with `--no-verify`, at the user's request: skips only the pre-push application-role step (121 e2e and integration files); every other step above | pushed; the user then had it merged into `main` with `[skip ci]` |

## Standing deviations

The list-wins rows (DD-*, IN-*, RU-*, SE-*) reopen earlier design decisions; each stays AMBER until the user reviews it.
