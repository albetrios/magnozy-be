# KICKOFF — fix-instagram-flow-tests-2026-12-14-fnrk

## 1. Header

Iteration `fix-instagram-flow-tests-2026-12-14-fnrk` · Process **lite** · Mode initial · Baseline `none` · Intake mode
— (the source is the Instagram flow test list, `test-instagram/SINGLE-TEST-CASES.md`, run on the fake Instagram on
14 Dec 2026) · Branch `fix/instagram-flow-tests` from `origin/main` `a82e9ec4` · 2026-12-14.

## 2. Goal and scope

magnozy-be does what the Instagram flow test list expects: the tests that failed or could not run on 14 Dec 2026 pass
on the fake Instagram, and where the list and today's design differ, the list wins ([P-D2](plans/decisions.md)).

- In scope: the magnozy-be causes behind the failed tests, in four areas (errors, intake, send, runs), each with its own
  unit or database tests; the docs those changes touch.
- Out of scope: the test harness (`test-instagram`, its own folder, not in this repository), the real local magnozy-be
  and its database `magnozy`, the frontend, Meta's side.

## 3. Locked decisions

- New worktree and branch; the test copy runs it ([P-D1](plans/decisions.md)).
- The list wins over today's design ([P-D2](plans/decisions.md)); the list's checks are never changed to pass
  ([P-D6](plans/decisions.md)).
- Test-database changes only on `magnozy_ti` ([P-D3](plans/decisions.md)).
- No commit without the user's own yes; push the branch only, no pull request ([P-D4](plans/decisions.md),
  [P-D5](plans/decisions.md)).

## 4. Features and order

Four independent areas built in parallel worktrees, then brought together: R1 errors · R2 intake · R3 send · R4 runs →
R5 the harness rerun on the merged tree → R6 close.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Area errors: `unknown` counts its try (DD-1), a time-only echo keeps `unknown` (DD-2), a kept attachment id refused is forgotten (DD-3), a blank button title gets the default (DD-4) — notes `plans/area-errors.md` | background | — | `/be-build-requirement` | AC-1 | Claude | done (uncommitted) |
| R2 | Area intake: problem notices in-app + email (IN-1), the story picker stores stories (IN-2), the task worker refuses tickets with sending off (IN-3) — notes `plans/area-intake.md` | background, route | — | `/be-build-requirement` | AC-2 | Claude | done (uncommitted) |
| R3 | Area send: the sending lanes (lane wake on a settings change, the public reply not held behind her DM, no random reply skip, quiet hours on a waiting lane, the day-limit validator) — notes `plans/area-send.md` | background | — | `/be-build-requirement` | AC-3 | Claude | done (uncommitted) |
| R4 | Area runs: pause, switch-off and person rules (tag switch-off, pause keeps the fast lane / cancels runs, follow wait, 24-hour person gap) — notes `plans/area-runs.md` | background | — | `/be-build-requirement` | AC-4 | Claude | done (uncommitted) |
| R5 | The test copy runs the merged tree; only the failed, not-run and not-possible tests are run again on the fake Instagram | flow | R1–R4 | the harness | AC-5 | Claude | in progress |
| R6 | Close: gates, `plans/acceptance.md`, `AS-BUILT.md`, test report, freeze; commit and push only with the user's yes | flow | R5 | — | AC-1–AC-5 | Claude | pending |

## 6. Requirements index

One requirement per failing test group; each area's notes file holds the problem, options, pick, before/after and
tests for each bug. Acceptance rows: [`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

DD-1–DD-4, IN-1–IN-3, RU-1–RU-5 and SE-1–SE-8 — every list-wins design change is AMBER until the user
reviews it ([`plans/decisions.md`](plans/decisions.md)).

## 8. Standing deviations

n/a — Baseline `none`. The list-wins rows reopen earlier design decisions (NT1 / L-D24 for `automation_problem`
notices, AC-4.3 for stories); each is recorded in `AS-BUILT.md` as it lands.

## 9. Definition of done

Every ROUTE row `done`; the harness rerun green for every test the fixes cover (or each remaining one documented with
its reason); `plans/acceptance.md` filled; `AS-BUILT.md` written; the Close gates green on a quiet machine; then the
freeze, and commit and push only with the user's yes.

## 10. Verification

Each area ran its own tests (unit, database and integration files it reaches) under its own test database suffix
(`fix<area>`). On the merged tree: `pnpm typecheck`, `pnpm lint`, `pnpm tsdoc:check`, the tests the change can reach
(`pnpm test:select`), then the harness rerun (R5) on the fake Instagram.
