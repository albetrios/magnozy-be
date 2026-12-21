# KICKOFF — fix-notification-team-scope-2026-12-20-mpgv

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-notification-team-scope-2026-12-20-mpgv` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-20 · Intake hash `45b7f8ec019c` · Schema-routes — |
| Code base | `fix/notification-team-scope` at `434fe7c` (= `main`) |
| Date | 2026-12-20 |

## 2. Goal and scope

**Goal.** Bug 31 of the QA round 2 list (INS-3) is fixed: the bell list, the unread badge and Mark all read cover only the open team plus the notices with no team.

**In scope:** the three routes and the unread-count cache, as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the team name on each notice; the single-notice routes ([D9](plans/decisions.md)); the website ([D5](plans/decisions.md)); RLS or migrations ([D10](plans/decisions.md)); every other bug.

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze.
- [D2](plans/decisions.md): fix · full · backend only · `fix/notification-team-scope` · Baseline none · brief.
- [D3](plans/decisions.md): the recommended option at every decision, recorded.
- [D4](plans/decisions.md): the bug is present on `main` `434fe7c`.
- [D5](plans/decisions.md): server only; no magnozy-fe iteration.
- [D6–D10](plans/decisions.md): no-team notices in every team · no open team → only no-team · the cache value names its team · single-notice routes unchanged · the filter in the repository.
- [D13](plans/decisions.md): the route review confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow feature:

1. [bell-team-scope](plans/features/bell-team-scope/story.md): the bell shows, counts and clears only the open team's notices.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Notification: list, unread count and mark-all-read filtered to the open team + no-team notices ([routes-final § 1](plans/routes-final.md), NT1) | sub-domain | none | `/be-route-complete` | AC1, AC2, AC4, AC5 | Claude | done |
| R2 | Notification: the unread-count cache serves a count only to the team it was counted in ([routes-final § 1](plans/routes-final.md), NT2) | sub-domain | R1 (same service) | `/be-build-requirement` (CHANGE) + `be-read-cache-guard` | AC3, AC5 | Claude | done |
| R3 | Acceptance: `plans/acceptance.md`, the live repro after the fix | flow | R1, R2 | be-kickoff-iteration › Close | AC1–AC6 | Claude | done |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.bell-list-team-scope`, `operations.unread-count-team-scope`, `operations.mark-all-read-team-scope`
- [quality](plans/requirements/quality.md): `quality.unread-count-cache-per-team`
- [data](plans/requirements/data.md), [access](plans/requirements/access.md), [background](plans/requirements/background.md), [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `frozen`; one push after the freeze ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen): the rows touch only `src/domains/notify/` — not on the escalation list — so each row and the Close run what the change reaches (`pnpm test:select`), plus `pnpm test:rls-role:changed`. The Close writes the test report (`pnpm iteration:test-report`).
