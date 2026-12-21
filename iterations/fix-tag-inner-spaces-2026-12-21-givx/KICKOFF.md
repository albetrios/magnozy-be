# KICKOFF — fix-tag-inner-spaces-2026-12-21-givx

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-tag-inner-spaces-2026-12-21-givx` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-21 · Intake hash `0bf6bd04a5ae` · Schema-routes — |
| Code base | `fix/tag-inner-spaces` at `6d0df65` (= `main`) |
| Date | 2026-12-21 |

## 2. Goal and scope

**Goal.** Bug 56 (QA round 2, AUD-7) is fixed on the server: a tag name squeezes each run of inner whitespace to one space, so "Sale, 2026" and "Sale 2026" are one tag; on one contact, names that differ only in inner spacing are one tag.

**In scope:** the four routes that take a typed tag name, the automation tag step, the contact's tag comparison ([BRIEF.md](intake-files/BRIEF.md)).

**Out of scope:** rewriting saved tags ([D5](plans/decisions.md)), the Tags filter query ([D8](plans/decisions.md)), other tag bugs. The website change is the magnozy-fe iteration of the same name ([D3](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit after every green row; push once after the freeze.
- [D2](plans/decisions.md), [D3](plans/decisions.md): fix · full · both · `fix/tag-inner-spaces` · Baseline none · brief.
- [D4](plans/decisions.md): the owner's prompt is the approval at every review.
- [D5](plans/decisions.md), [D6](plans/decisions.md): new names only; on one contact inner spacing does not make a second tag.
- [D10](plans/decisions.md): the route review — the one sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features on the server. One flow feature: [tag-name-spaces](plans/features/tag-name-spaces/story.md).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Contact (with contact-tag): squeeze inner whitespace in the tag-name rule, the stored-name rule and the per-contact comparison ([routes-final § 1](plans/routes-final.md), TSC1–TSC3) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1–AC4, AC6 | main lane | done |
| R2 | Acceptance: `plans/acceptance.md`, the selected tests, the before/after requests | flow | R1 | be-kickoff-iteration › Close | AC1–AC6 | main lane | open |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.saved-tags-kept`
- [operations](plans/requirements/operations.md): `operations.tag-name-squeezes-spaces`, `operations.contact-tag-compare-ignores-spaces`
- [background](plans/requirements/background.md): `background.automation-tag-step-squeezes`
- [quality](plans/requirements/quality.md): `quality.no-other-change`
- [access](plans/requirements/access.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md), [integrations](plans/requirements/integrations.md), [files](plans/requirements/files.md): n/a

## 7. Open AMBER items

- [D7](plans/decisions.md): every whitespace character is squeezed.
- [D8](plans/decisions.md): the Tags filter keeps matching names as saved.
- [D9](plans/decisions.md): the catalog's spelling lookup is unchanged.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen, `pnpm test:select --run`); the plan touches only `src/domains/app/sub-domains/contact/`, nothing on the escalation list, so no full-suite run is planned. The Close writes the test report (`pnpm iteration:test-report`).
