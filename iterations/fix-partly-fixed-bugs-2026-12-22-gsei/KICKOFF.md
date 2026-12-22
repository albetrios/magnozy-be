# KICKOFF — fix-partly-fixed-bugs-2026-12-22-gsei

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-partly-fixed-bugs-2026-12-22-gsei` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-22 · Intake hash `dacdfb9ef778` · Schema-routes — |
| Code base | `fix/r2-partly` at `main` `a891672` + the commits opening this iteration |
| Date | 2026-12-22 |

## 2. Goal and scope

**Goal.** The server side of five partly fixed QA round 2 bugs is finished: the automations list names which posts a comment automation answers (20), link, conversation-starter and story automations stop sending a hidden hello (35), and the inbox search checks `q` once so `@q` never fails (65).

**In scope:** the server parts of bugs 20, 35 and 65 as [BRIEF.md](intake-files/BRIEF.md) states them, and the check of the contacts search.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts of 20, 35, 62, 65 and 70 (magnozy-fe's sibling iteration of the same name); the hello rule of other ways to start ([D6](plans/decisions.md)); the go-live hello checks and PRO count of a hidden hello ([D10](plans/decisions.md)); any other bug.

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze.
- [D2](plans/decisions.md): fix · full · both · branch `fix/r2-partly` · Baseline none · brief.
- [D3](plans/decisions.md): one pull request per repository after the owner sees the draft; no merge.
- [D4](plans/decisions.md): the owner's prompt is the approval at every review; high-impact questions still go to the owner.
- [D5–D10](plans/decisions.md): bug 35 — a run-time guard, only link, starter and story starts, by the automation's own start; a run already waiting goes on; the go-live checks unchanged; reach reported.
- [D11](plans/decisions.md): bug 20 — every list row answers the three scope fields, as the one-automation read.
- [D12–D13](plans/decisions.md): bug 65 — the contacts pattern; contacts checked only.
- [D14](plans/decisions.md): every test, lint and type check in both repositories, and the website build.
- [D15–D16](plans/decisions.md): route review and plan approved under D4.

## 4. Features and order

No screen features (the website's sibling iteration owns them). Flow features:

1. [post-scope-in-list](plans/features/post-scope-in-list/story.md) — the list row names the posts (C1).
2. [no-hidden-hello](plans/features/no-hidden-hello/story.md) — no hidden hello (C2).
3. [inbox-search-at-sign](plans/features/inbox-search-at-sign/story.md) — the search checked once (C3).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation list row: `target_scope`, `target_starts_at`, `target_ends_at` ([routes-final § 1](plans/routes-final.md), AL1, bug 20) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-api-contract-guard` → `be-route-schema-doc-guard` → `be-route-catalog` | AC1 | Claude | done |
| R2 | Automation run: no hello for link, starter and story starts ([routes-final § 2](plans/routes-final.md), AR1, bug 35) | background | none | `/be-build-requirement` (CHANGE) + `be-workers-events` | AC2, AC3 | Claude | done |
| R3 | Instagram conversation search: `q` checked once; contacts checked ([routes-final § 3](plans/routes-final.md), IC1–IC2, bug 65) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-api-contract-guard` → `be-route-schema-doc-guard` | AC4, AC5 | Claude | done |
| R4 | Acceptance: `plans/acceptance.md`; lint, type check and every test | flow | R1–R3 | be-kickoff-iteration › Close | AC1–AC5 | Claude | open |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.list-row-post-scope`
- [background](plans/requirements/background.md): `background.no-hidden-hello`
- [quality](plans/requirements/quality.md): `quality.search-checked-once`
- [access](plans/requirements/access.md), [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [operations](plans/requirements/operations.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

- [D7](plans/decisions.md): the production count of automations the guard silences is unverified (the query is in [db-changes.md](plans/db-changes.md)).
- [D10](plans/decisions.md): the go-live hello checks and the PRO count of a hidden hello stay as they are (follow-up).

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen` in the last commit; the push and the pull request per [D1](plans/decisions.md) and [D3](plans/decisions.md).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Each row first runs the tests it reaches (`pnpm test:select`), with its new test failing before the fix and passing after. The plan touches no code on the escalation list itself, but per the owner ([D14](plans/decisions.md)) the Close runs every test (`pnpm test`), `pnpm lint` and `pnpm typecheck`, then `pnpm iteration:test-report`.
