# KICKOFF — fix-audience-tags-notes-and-filters-2026-12-23-rfip

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-audience-tags-notes-and-filters-2026-12-23-rfip` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-23 · Intake hash `abd960d0fdf0` · Schema-routes — |
| Code base | `fix/audience-tags-notes-and-filters` at `main` `0cc7824` |
| Date | 2026-12-23 |

## 2. Goal and scope

**Goal.** The server side of QA round 5 bugs 9, 10, 11, 12 and 14: one tag per word whatever its hidden spelling, audience filters that hold the people their names say, and whole tags in the export.

**In scope:** the server parts of those five bugs as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): bugs 7, 8, 13 and 15 and the website halves of 9, 10 and 12 (magnozy-fe's sibling iteration); joining tag pairs already stored in both forms ([D5](plans/decisions.md)); any other bug.

## 3. Locked decisions

- [D1–D3](plans/decisions.md): commit per green row, push once after the freeze; fix · full · both; the owner's prompt is the approval at every review.
- [D4, D5](plans/decisions.md): bug 9 — composed Unicode on save and in every comparison; no stored row rewritten.
- [D6, D7](plans/decisions.md): bug 10 — a new direct-message window; the old one keeps its meaning.
- [D8](plans/decisions.md): bug 11 — one post's comments are read from the stored comments.
- [D9](plans/decisions.md): bug 12 — a missing automation means any automation.
- [D10](plans/decisions.md): bug 14 — a tag that holds the separator is quoted in the cell.

## 4. Features and order

1. [one-tag-per-word](plans/features/one-tag-per-word/story.md) (C4).
2. [honest-audience-filters](plans/features/honest-audience-filters/story.md) (C1–C3).
3. [whole-tags-in-export](plans/features/whole-tags-in-export/story.md) (C5).

## 5. ROUTE

R1 and R2 start together, each in its own lane; R3 and R4 follow R2 (the same file), R5 follows R1 (the same tag code).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 9 — one tag per word ([routes-final § 1](plans/routes-final.md), TG1) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-test-generator` | AC1 | Claude | open |
| R2 | Bug 10 — the direct-message window ([routes-final § 2](plans/routes-final.md), SG1, C1) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-api-contract-guard` → `be-route-schema-doc-guard` | AC2 | Claude | open |
| R3 | Bug 11 — every comment on the post ([routes-final § 2](plans/routes-final.md), SG1, C3) | sub-domain | R2 | `/be-build-requirement` (CHANGE) + `be-rls-tenant-isolation-guard` | AC3 | Claude | open |
| R4 | Bug 12 — any source automation ([routes-final § 2](plans/routes-final.md), SG1, C2) | sub-domain | R3 | `/be-build-requirement` (CHANGE) + `be-api-contract-guard` → `be-route-schema-doc-guard` | AC4 | Claude | open |
| R5 | Bug 14 — whole tags in the export ([routes-final § 3](plans/routes-final.md), EX1, C5) | background | R1 | `/be-build-requirement` (CHANGE) + `be-workers-events` | AC5 | Claude | open |
| R6 | Acceptance: `plans/acceptance.md` and the Close gates | flow | R1–R5 | be-kickoff-iteration › Close | AC1–AC5 | Claude | open |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.one-tag-per-word`
- [operations](plans/requirements/operations.md): `operations.sent-a-message`, `operations.commented-on-post`, `operations.any-source-automation`
- [files](plans/requirements/files.md): `files.whole-tags-in-export`
- [access](plans/requirements/access.md), [background](plans/requirements/background.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

[D4–D11](plans/decisions.md): safe defaults taken by Claude under D3.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen` in the last commit; the push, pull request and merge per [D1](plans/decisions.md) and [D3](plans/decisions.md).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Each row runs the tests its change reaches, with its new test failing before the fix and passing after. R5 touches `src/shared/`, which is on the escalation list → the full suite once at Close; the Close writes the test report (`pnpm iteration:test-report`).
