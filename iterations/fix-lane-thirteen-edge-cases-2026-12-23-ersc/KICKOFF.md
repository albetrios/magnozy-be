# KICKOFF — fix-lane-thirteen-edge-cases-2026-12-23-ersc

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-thirteen-edge-cases-2026-12-23-ersc` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · 1 received (BRIEF.md), from scratch · Drop placed 2026-12-23 · Intake hash `f0045200527c` · Schema-routes — |
| Code base | `fix/lane-thirteen-edge-cases` from `main` `9bd38f8` |
| Sibling | magnozy-fe, the same name; this plan owns the contract C1, C2 ([routes-final.md](plans/routes-final.md)) |
| Date | 2026-12-23 |

## 2. Goal and scope

**Goal.** An automation starts for the right person, and the list gives the website what it needs to tell the truth.

**In scope:** #3 (R1), #9 (R2), the server parts of #14 and #6 (R3), and the proof that #2 is fixed (R4), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope:** the website parts, bug 4, Lane 14 ([D6](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md) push once after the freeze · [D2](plans/decisions.md) setup · [D3](plans/decisions.md) server rows in order · [D4](plans/decisions.md) the recommended option, no stops · [D5](plans/decisions.md) #2 already fixed · [D6](plans/decisions.md) the session's eight bugs · [D7](plans/decisions.md) selected tests · [D17](plans/decisions.md) one session tracker
- [D8–D11](plans/decisions.md) (#3): stored is own; an unstored post is read once, only when it can matter, before the transaction; no answer means not own; an own one is stored
- [D12–D14](plans/decisions.md) (#9): the welcome answers an unmatched question; a bare open nothing takes is not her first message; the owner's chat holds the catch-all
- [D15–D16](plans/decisions.md) (#14, #6): `summary.has_follow_step`, `meta.totals.answering_count`
- [D18](plans/decisions.md) the route review · [D19](plans/decisions.md) the approval

## 4. Features and order

1. [own-shared-post](plans/features/own-shared-post/story.md) · 2. [welcome-after-old-start](plans/features/welcome-after-old-start/story.md) · 3. [list-tells-the-truth](plans/features/list-tells-the-truth/story.md)

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Whose post was shared ([routes-final § 1](plans/routes-final.md), SPC1–SPC6, #3) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-workers-events`, `be-production-hardening-guard` | AC1, AC2 | Claude | done |
| R2 | The welcome after an unanswered start ([routes-final § 2](plans/routes-final.md), WLC1–WLC4, #9) | sub-domain | R1 (same files) | `/be-build-requirement` (CHANGE) + `be-workers-events` | AC3–AC5 | Claude | done |
| R3 | The list's follow step and answering count ([routes-final § 3](plans/routes-final.md), LTC1–LTC4, #14, #6) | sub-domain | none | `/be-route-complete` + `be-sql-design-guard` | AC6, AC7 | Claude | done |
| R4 (revised → AS-BUILT R4; this row is R5) | Acceptance: `plans/acceptance.md`, the proof of #2, the tests the changes reach | flow | R1–R3 | be-kickoff-iteration › Close | AC1–AC8 | Claude | done |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.own-shared-post-only`, `operations.welcome-after-unanswered-start`, `operations.list-says-follow-step`, `operations.answering-count`, `operations.live-edit-keeps-the-rest`
- [integrations](plans/requirements/integrations.md): `integrations.shared-post-owner-read`
- [quality](plans/requirements/quality.md): `quality.no-lock-over-instagram`, `quality.fail-quiet`
- [access](plans/requirements/access.md), [background](plans/requirements/background.md), [data](plans/requirements/data.md), [files](plans/requirements/files.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; `plans/pending-and-deferred.md` written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen` before the push ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each acceptance criterion traced in `plans/acceptance.md`, each bug with a test that fails before its fix. The change touches `src/domains/app/` and the OpenAPI response map, none of it on the escalation list, so no full local run is planned; each row runs its narrow set and `src/tests/global`, the Close runs the selection and the application-role tests, and pull request CI runs the full suite.
