# KICKOFF — fix-broadcasts-tell-the-truth-2026-12-23-pkas

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-broadcasts-tell-the-truth-2026-12-23-pkas` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-23 · Intake hash `a36554612a1c` · Schema-routes — |
| Code base | `fix/broadcasts-tell-the-truth` at `41a9968` (= `main`) |
| Date | 2026-12-23 |

## 2. Goal and scope

**Goal.** An edit never loses or stops a broadcast, disconnecting an account ends its broadcasts, and the numbers and stops the server tells are true.

**In scope:** the server side of bugs 16, 17, 19, 22, 23 and 26, as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): bugs 18, 21, 24 and 25, which are the website's alone ([D6](plans/decisions.md)); bug 20 ([D5](plans/decisions.md)); a report for cancelled broadcasts.

## 3. Locked decisions

- [D1–D4](plans/decisions.md): one push after the freeze; fix · full · both · brief; parallel lanes without stops; the recommended option everywhere.
- [D5–D7](plans/decisions.md): all ten bugs present; which side fixes what; the order.
- [D8–D9](plans/decisions.md): the server swaps the two broadcasts in one step; a deleted segment leaves the copy of the people.
- [D10–D11](plans/decisions.md): started means sending or done; only the edit's cancel is guarded.
- [D12–D13](plans/decisions.md): a disconnect cancels; the end duty catches the rest.
- [D14–D16](plans/decisions.md): not sure counts in sent with a note; one recount; each person taps once.
- [D17–D18](plans/decisions.md): the stop is told on the broadcast, for Instagram's stops only.
- [D19](plans/decisions.md): the tests the change can reach. [D20](plans/decisions.md): the route review is final.

## 4. Features and order

No screen features (the website's are in its own iteration). Flow features:

1. [edit-keeps-the-broadcast](plans/features/edit-keeps-the-broadcast/story.md): bugs 16, 17.
2. [disconnect-ends-broadcasts](plans/features/disconnect-ends-broadcasts/story.md): bug 19.
3. [true-report-numbers](plans/features/true-report-numbers/story.md): bugs 22, 23.
4. [stop-is-told](plans/features/stop-is-told/story.md): bug 26.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 16: the send replaces a scheduled broadcast in one step; a deleted segment is no longer named ([routes-final § 1](plans/routes-final.md), BT1, BT2) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-idempotency-guard`, `be-i18n-message-guard` | AC1, AC2 | Claude | done |
| R2 | Bug 17: the guarded cancel, and a started broadcast is never replaced ([routes-final § 1](plans/routes-final.md), BT3) | sub-domain | R1 | `/be-build-requirement` (CHANGE) | AC4 | Claude | done |
| R3 | Bug 19: a disconnect ends the account's broadcasts ([routes-final §§ 1, 3, 4](plans/routes-final.md), BT4, CA1, CC1) | sub-domain | R2 | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer`, `be-workers-events` | AC6 | Claude | done |
| R4 | Bug 22: not sure people count in sent, with their own number ([routes-final § 2](plans/routes-final.md), BR1, BR3) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer` | AC9 | Claude | done |
| R5 | Bug 23: tapped counts people ([routes-final § 2](plans/routes-final.md), BR2, BR3) | sub-domain | R4 | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer` | AC10 | Claude | done |
| R6 | Bug 26: the broadcast tells Instagram's stop ([routes-final § 1](plans/routes-final.md), BT5) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC13 | Claude | done |
| R7 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R6 | flow | R1–R6 | be-kickoff-iteration › Close | AC1–AC13 | Claude | done |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.edit-never-loses`, `operations.started-is-not-replaced`, `operations.sent-one-rule`, `operations.taps-per-person`
- [background](plans/requirements/background.md): `background.disconnected-broadcasts-end`
- [integrations](plans/requirements/integrations.md): `integrations.stop-is-told`
- [access](plans/requirements/access.md), [data](plans/requirements/data.md), [files](plans/requirements/files.md), [notifications](plans/requirements/notifications.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen`; then one push ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Each row has a test that fails before its change and passes after. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen); the plan touches no code on the escalation list, so the Close runs the selection and the pull request's CI its full suite. The Close writes the test report (`pnpm iteration:test-report`).
