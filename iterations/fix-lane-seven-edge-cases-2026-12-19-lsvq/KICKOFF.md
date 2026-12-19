# KICKOFF — fix-lane-seven-edge-cases-2026-12-19-lsvq

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-seven-edge-cases-2026-12-19-lsvq` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-19 · Intake hash `03abbf140f47` · Schema-routes — |
| Code base | `claude/amazing-meitner-howmes` at `ba0c4f4` (= `main`) |
| Date | 2026-12-19 |

## 2. Goal and scope

**Goal.** The server side of Lane 7 of the Round 2 bug run is fixed: a comment from before STOP leaves the opt-out alone, comments from a time with no live comment automation are answered by the missed-comments read, a re-check counts no second comment, an expired key refuses rotation, the step-up refusal names the factor that works, every API key says whether the caller may manage it, the team 2FA rule needs the Owner and locks nobody out, and the contact email check refuses real-world bad addresses.

**In scope:** Round 2 #15 (R2), #16 (R3), #19 (R4), #27 server (R5), #22 server (R6), #29 server (R7), #28 (R8), and Round 1 #46 (R1), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts of Lane 7 (magnozy-fe's sibling iteration, [D6](plans/decisions.md)); the sign-up / invite email rule ([D10](plans/decisions.md)); other lanes.

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze (the lead session pushes, opens the PR and merges on all-green CI).
- [D2](plans/decisions.md): fix · full · backend only · `claude/amazing-meitner-howmes` (kept) · Baseline none · brief · id `lsvq`.
- [D3](plans/decisions.md): one row at a time in dependency order; each row commits when green; then only the tests it reaches.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D5](plans/decisions.md): database-backed tests on this checkout, one Vitest run at a time.
- [D6](plans/decisions.md): the website side is magnozy-fe's sibling iteration; this plan owns the contract C1–C4.
- [D7](plans/decisions.md): all eight bugs present on `main`; none skipped.
- [D8–D13](plans/decisions.md): per-part email check · widen the database check · auth emails untouched · only a comment after STOP clears it · re-check unlogged processed comments · the intake marks a re-check.
- [D14–D19](plans/decisions.md): the contract C1–C4 and the check order on PATCH settings.
- [D20–D23](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow features:

1. [contact-email-check](plans/features/contact-email-check/story.md): the email check refuses real-world bad addresses.
2. [opt-out-holds](plans/features/opt-out-holds/story.md): a comment from before STOP leaves the opt-out alone.
3. [missed-comments-answered](plans/features/missed-comments-answered/story.md): comments from a quiet time are answered.
4. [recheck-counts-once](plans/features/recheck-counts-once/story.md): a re-check counts no second comment.
5. [step-up-reason](plans/features/step-up-reason/story.md): the step-up refusal names the factor that works (C1).
6. [expired-key-rotate](plans/features/expired-key-rotate/story.md): an expired key refuses rotation (C3).
7. [api-key-can-manage](plans/features/api-key-can-manage/story.md): every key says whether the caller may manage it (C2).
8. [team-mfa-rule](plans/features/team-mfa-rule/story.md): the team 2FA rule needs the Owner and locks nobody out (C4).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Contact: the real-world email check; widen `chk_contacts_email` ([routes-final § 1](plans/routes-final.md), CE1–CE2) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer` | AC8 | Claude | done |
| R2 | Automation run: a comment at or before STOP is passed over ([routes-final § 2](plans/routes-final.md), NA1) | background work | none | `/be-build-requirement` (CHANGE) | AC1 | Claude | done |
| R3 | Backfill + past-comment read: re-check unlogged comments whose event was processed ([routes-final § 2](plans/routes-final.md), NA2) | background work | R2 (same engine tests file) | `/be-worker-complete` | AC2 | Claude | done |
| R4 | Intake + contact: a re-check adds no comment count ([routes-final § 2](plans/routes-final.md), NA3) | background work | R3 (same read processor) | `/be-worker-complete` | AC3 | Claude | done |
| R5 | Step-up: the refusal's reason and text (C1) ([routes-final § 3](plans/routes-final.md), SU1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC5 | Claude | done |
| R6 | API key: an expired key refuses rotation (C3) ([routes-final § 4](plans/routes-final.md), AK3) | sub-domain | R5 (route descriptions in `organization.routes.ts`) | `/be-route-complete` | AC4 | Claude | done |
| R7 | API key: `can_manage` and the creator refusal (C2) ([routes-final § 4](plans/routes-final.md), AK1–AK2) | sub-domain | R6 (same service) | `/be-route-complete` | AC6 | Claude | done |
| R8 | Settings + sign-in: the 2FA rule needs the Owner and locks nobody out (C4) ([routes-final § 5](plans/routes-final.md), OS1–OS2) | sub-domain | R5, R7 (`organization.routes.ts`) | `/be-route-complete` | AC7 | Claude | done |
| R9 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R8 | flow | R1–R8 | be-kickoff-iteration › Close | AC1–AC8 | Claude | todo |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.contact-email-real-world`
- [background](plans/requirements/background.md): `background.opt-out-before-stop-holds`, `background.missed-comments-include-unlogged`, `background.recheck-counts-once`
- [access](plans/requirements/access.md): `access.step-up-names-working-factor`, `access.api-key-can-manage`, `access.security-policy-owner-only`, `access.mfa-rule-no-lockout`
- [operations](plans/requirements/operations.md): `operations.expired-key-no-rotate`
- [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `frozen`. The push, the pull request and the merge are the lead session's ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen). R5 touches `src/shared/middlewares/` (on the escalation list), so the selection would run everything; per the owner ("Run only what the changes reach, never the whole suite") the local run is the narrow set each row reaches — its sub-domain's unit, integration and e2e tests, the step-up security matrix, `src/tests/global`, and the RLS-role run of the touched domains — and the pull request's CI runs the full suite. The Close writes the test report (`pnpm iteration:test-report`).
