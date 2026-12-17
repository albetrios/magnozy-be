# KICKOFF — fix-lane-one-edge-cases-2026-12-17-rksc

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-one-edge-cases-2026-12-17-rksc` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-17 · Intake hash `241714cfa996` · Schema-routes — |
| Code base | `claude/cool-davinci-j5srqe` at `9d9ade2` (= `main`) |
| Date | 2026-12-17 |

## 2. Goal and scope

**Goal.** Lane 1 of the 16 Dec edge-case bug run is fixed: bad text gets a clear 400 instead of a 500, an empty-looking name is refused, an inbox reply reaches the customer once and counts only when it was sent, and upload confirm and delete can't break a good file or leave one behind.

**In scope:** bugs #6, #13, #17, #33, #35, #7 (R1), #34, #42 (R2), #11, #29 (R3), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): Lanes 2–6 (each its own iteration), #3 #4 #18 (dropped by the owner), any frontend change ([D2](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every merged row; push once after the freeze; open the PR; merge into `main` on green.
- [D2](plans/decisions.md): fix · full · backend only · `claude/cool-davinci-j5srqe` · Baseline none · brief.
- [D3](plans/decisions.md): R1–R3 run in parallel lanes and merge as each finishes; then only the relevant tests.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D6–D10](plans/decisions.md): refuse NUL with 400 · invisible-only is empty · one copy per resend · a reply counts on acceptance · a row lock for confirm and delete.
- [D11–D13](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow features, independent of each other:

1. [text-input-checks](plans/features/text-input-checks/story.md): bad text gets a clear 400.
2. [inbox-reply-once](plans/features/inbox-reply-once/story.md): one delivery, counted only when sent.
3. [upload-confirm-delete](plans/features/upload-confirm-delete/story.md): confirm and delete are safe together.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Shared text checks: NUL refused, database byte errors mapped, invisible-only is empty ([routes-final § 1](plans/routes-final.md), TXC1–TXC4) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1–AC7 | lane `text-checks` | open |
| R2 | Instagram conversation message: one copy per resend, count on acceptance ([routes-final § 2](plans/routes-final.md), CMC1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC8–AC9 | lane `inbox-reply` | open |
| R3 | Upload: confirm/delete row lock, idempotent confirm, clean-up at the real key ([routes-final § 3](plans/routes-final.md), UPC1–UPC3) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC10–AC11 | lane `upload-lock` | open |
| R4 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R3 | flow | R1, R2, R3 | be-kickoff-iteration › Close | AC1–AC11 | lane A | open |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.text-kept-as-sent`
- [operations](plans/requirements/operations.md): `operations.text-input-refuses-nul`, `operations.blank-means-invisible-too`, `operations.reply-reaches-customer-once`
- [background](plans/requirements/background.md): `background.tombstone-removes-real-object`
- [integrations](plans/requirements/integrations.md): `integrations.instagram-acceptance-counts`
- [files](plans/requirements/files.md): `files.confirm-repeatable`, `files.delete-removes-object`
- [quality](plans/requirements/quality.md): `quality.no-server-error-for-bad-text`
- [access](plans/requirements/access.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

- [D5](plans/decisions.md): database-backed tests run on the iteration branch after the merge, not in the worktrees.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen). R1 touches `src/shared/` (on the escalation list), so the selection would run everything; per the owner ([D3](plans/decisions.md)) the local run is the narrow set each row reaches — its sub-domain's unit, integration and e2e tests, `src/tests/global`, and the RLS-role run of the touched domains — and the pull request's CI runs the full suite. The Close writes the test report (`pnpm iteration:test-report`).
