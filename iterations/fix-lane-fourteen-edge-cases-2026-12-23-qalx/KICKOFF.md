# KICKOFF — fix-lane-fourteen-edge-cases-2026-12-23-qalx

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-fourteen-edge-cases-2026-12-23-qalx` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-23 · Intake hash `32438d26c374` · Schema-routes — |
| Code base | `fix/lane-fourteen-edge-cases` from `main` `9bd38f8` |
| Sibling | magnozy-fe `fix-lane-fourteen-edge-cases-2026-12-23-qalx` (`--both`); this plan owns the contract C1–C3 ([routes-final.md](plans/routes-final.md)) |
| Date | 2026-12-23 |

## 2. Goal and scope

**Goal.** No customer reads the raw word `{name}`, the DM count on Billing keeps moving, and "today" is the team's own day.

**In scope:** Round 4 #12, #10 and the server part of #8, as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts ([D6](plans/decisions.md)), Lane 13's bugs ([D8](plans/decisions.md)), the date property's "within last days", switching the counters on in production.

## 3. Locked decisions

- [D1–D4](plans/decisions.md): push after the freeze; fix · full · `--both`; no stops; the recommended option at every decision.
- [D5–D8](plans/decisions.md): all three server bugs present on `main`; the sides split; only the tests the change reaches; Lane 13 untouched.
- [D9–D12](plans/decisions.md) (#12): fill the name in the reply and every title, 20 characters, a default for a blank title.
- [D13–D14](plans/decisions.md) (#10): the worker gets billing's period reader; frozen counts are not repaired.
- [D15–D17](plans/decisions.md) (#8): every owner-picked day window is calendar days in the organization's time zone, read once.
- [D18–D21](plans/decisions.md): the route review final; the plan approved.

## 4. Features and order

No screen features. Three independent flow features: [count-keeps-moving](plans/features/count-keeps-moving/story.md), [name-everywhere](plans/features/name-everywhere/story.md), [today-is-today](plans/features/today-is-today/story.md).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | One count month — the worker's quota-period reader ([routes-final § 2](plans/routes-final.md), #10) | background | none | `/be-build-requirement` (CHANGE) | AC3, AC4 | Claude | open |
| R2 | Her name in the public reply and every button title ([routes-final § 1](plans/routes-final.md), #12) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-i18n-message-guard` | AC1, AC2 | Claude | open |
| R3 | Calendar-day windows ([routes-final § 3](plans/routes-final.md), #8) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-sql-design-guard` | AC5, AC6 | Claude | open |
| R4 | Acceptance: `plans/acceptance.md`, a live check in the running app | flow | R1–R3 | be-kickoff-iteration › Close | AC1–AC6 | Claude | open |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.name-in-reply-and-buttons`, `operations.calendar-day-windows`
- [quality](plans/requirements/quality.md): `quality.one-count-month`
- [access](plans/requirements/access.md), [background](plans/requirements/background.md), [data](plans/requirements/data.md), [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

[D14](plans/decisions.md): counts already frozen are not repaired.

## 8. Standing deviations

n/a — Baseline none.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen` before the push.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. The tests are chosen by the change (be-kickoff-iteration › How tests are chosen). R2 touches `src/shared/locales/`, which is on the escalation list, so the selection may ask for the full suite at Close; [D7](plans/decisions.md) then keeps the local run to the tests the change reaches and leaves the full suite to the pull request's CI.
