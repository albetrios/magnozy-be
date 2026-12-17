# KICKOFF — fix-lane-six-edge-cases-2026-12-17-piwf

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-six-edge-cases-2026-12-17-piwf` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-17 · Intake hash `024bf0095349` · Schema-routes — |
| Code base | `claude/nifty-cerf-157yan` at `1c7a6a3` (= `main`) |
| Date | 2026-12-17 |

## 2. Goal and scope

**Goal.** Lane 6 of the 16 Dec edge-case bug run is fixed: a concurrent invite of one new email lands instead of answering 500, an API key lists each scope once, messages show values as written, the keyword warning names the automation that really answers, the follow ask stops after four, and a reversed date answers 400 on the end field.

**In scope:** bugs #10 (R1), #21 (R2), #32 (R3), #45 (R4), #47 (R5), #53 (R6), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): Lanes 1–5 (each its own iteration — in particular #8 and #9 in `membership.service.ts`, and #52 in the automation card checks), #3 #4 #18 (dropped by the owner), any frontend change ([D6](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every merged row; push once after the freeze (latest `main` merged first); open the PR; squash-merge into `main` only on all-green CI.
- [D2](plans/decisions.md): fix · full · backend only · `claude/nifty-cerf-157yan` · Baseline none · brief.
- [D3](plans/decisions.md): two parallel lanes — A: R4 → R6; B: R5 → R1 → R2 → R3; each row merges as it finishes; then only the relevant tests.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D5](plans/decisions.md): database-backed tests run on the main checkout after each merge, one Vitest run at a time.
- [D6](plans/decisions.md): no magnozy-fe change.
- [D7–D12](plans/decisions.md): converge the invite race · refuse a repeated scope · no HTML escaping in API messages · the warning follows the engine · cap the follow ask like email and phone · 400 for a reversed date on every save.
- [D13–D16](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow features, independent of each other:

1. [invite-race](plans/features/invite-race/story.md): a concurrent invite lands.
2. [api-key-scopes-once](plans/features/api-key-scopes-once/story.md): each scope once.
3. [messages-as-written](plans/features/messages-as-written/story.md): no HTML escaping in API messages.
4. [keyword-warning-winner](plans/features/keyword-warning-winner/story.md): the warning names the real winner.
5. [follow-ask-limit](plans/features/follow-ask-limit/story.md): the follow ask stops.
6. [automation-date-order](plans/features/automation-date-order/story.md): a reversed date answers 400.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | User: the invited-user create converges on the email unique violation ([routes-final § 1](plans/routes-final.md), INV1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1–AC2 | lane B | todo |
| R2 | Organization API key: `scopes` each once ([routes-final § 2](plans/routes-final.md), KEY1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC3 | lane B | todo |
| R3 | Shared i18next options: no HTML escaping ([routes-final § 3](plans/routes-final.md), I18N1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC4–AC5 | lane B | todo |
| R4 | Automation: the keyword warning follows the engine; disjoint targets skipped ([routes-final § 4](plans/routes-final.md), AUT1–AUT2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC6–AC8 | lane A | todo |
| R5 | Automation run: cap the follow ask ([routes-final § 5](plans/routes-final.md), RUN1) | background work | none | `/be-build-requirement` (CHANGE) | AC9 | lane B | todo |
| R6 | Automation: date order 400 on every save ([routes-final § 4](plans/routes-final.md), AUT3) | sub-domain | R4 (same file, `automation.service.ts`) | `/be-build-requirement` (CHANGE) | AC10 | lane A | todo |
| R7 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R6 | flow | R1–R6 | be-kickoff-iteration › Close | AC1–AC10 | coordinator | todo |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.one-user-per-email`
- [operations](plans/requirements/operations.md): `operations.api-key-scope-once`, `operations.keyword-warning-names-real-winner`, `operations.automation-dates-in-order`
- [background](plans/requirements/background.md): `background.follow-ask-capped`
- [quality](plans/requirements/quality.md): `quality.messages-show-values-as-written`, `quality.no-server-error-on-invite-race`
- [access](plans/requirements/access.md), [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `frozen`; the pull request squash-merged into `main` on all-green CI.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen). R3 touches `src/shared/middlewares/` (on the escalation list), so the selection would run everything; per the owner ([D3](plans/decisions.md)) the local run is the narrow set each row reaches — its sub-domain's unit, integration and e2e tests, the i18n and mail template tests, `src/tests/global`, and the RLS-role run of the touched domains — and the pull request's CI runs the full suite. The Close writes the test report (`pnpm iteration:test-report`).
