# KICKOFF — fix-lane-eleven-edge-cases-2026-12-21-xehz

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-eleven-edge-cases-2026-12-21-xehz` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-21 · Intake hash `ed33674b2f37` · Schema-routes — |
| Code base | `fix/lane-eleven-edge-cases` at `1473eee` (= `main` `52610bf` + the commit opening this iteration) |
| Date | 2026-12-21 |

## 2. Goal and scope

**Goal.** The server side of Lane 11 of the Round 2 bug run is fixed: the data export names each team's role, an old invite link after the membership ended says so, the sessions list shows only devices that are still signed in, and the go-live plan refusal names the feature in words.

**In scope:** Round 2 #33 (R1), #80 (R2), #83 (R3) and the server part of #39 (R4), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts of Lane 11 — #23, #81 and the website part of #39 (magnozy-fe's sibling iteration, [D6](plans/decisions.md)); revoking idle sessions in the cleanup worker ([D14](plans/decisions.md)); the other part messages ([D16](plans/decisions.md)); other lanes.

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze (the lead session pushes, opens the PR and merges on all-green CI).
- [D2](plans/decisions.md): fix · full · backend only · `fix/lane-eleven-edge-cases` · Baseline none · brief · id `xehz`.
- [D3](plans/decisions.md): one row at a time in dependency order, no stops; each row commits when green.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D5](plans/decisions.md): all four bugs present on `main` `52610bf`; none skipped.
- [D6](plans/decisions.md): the website side is magnozy-fe's sibling iteration; this plan owns the contract C1–C4.
- [D7](plans/decisions.md): only the tests the changes reach; [D8](plans/decisions.md): database tests on this checkout, one Vitest run at a time.
- [D9–D10](plans/decisions.md): the export names the main role, through the chooser's reader; `status` beside it.
- [D11–D12](plans/decisions.md): an ended membership answers `revoked` first; one new migration replaces the one preview function.
- [D13–D14](plans/decisions.md): the sessions list reads the refresh's lifetime rule at the server clock; only the list changes.
- [D15–D16](plans/decisions.md): one translated name per channel feature, nested in `plan_lacks_feature`; the other part messages unchanged.
- [D17–D20](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow features:

1. [export-names-role](plans/features/export-names-role/story.md): the data export names the role (C1).
2. [invite-after-leaving](plans/features/invite-after-leaving/story.md): an old invite link after leaving says the membership ended (C2).
3. [live-sessions-only](plans/features/live-sessions-only/story.md): the sessions list shows only live devices (C3).
4. [plan-refusal-in-words](plans/features/plan-refusal-in-words/story.md): the plan refusal names the feature in words (C4).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | User data export: the main role in `role`, the status in `status` ([routes-final § 1](plans/routes-final.md), UE1–UE2, #33) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1 | Claude | done |
| R2 | Membership invitation preview: an ended membership answers `revoked` — one migration replacing the resolver ([routes-final § 2](plans/routes-final.md), MI1, #80) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer` | AC2 | Claude | done |
| R3 | Auth session: the list leaves out idle and expired sessions ([routes-final § 3](plans/routes-final.md), AS1–AS2, #83) | sub-domain | none | `/be-route-complete` | AC3 | Claude | done |
| R4 | Automation go-live problems: `plan_lacks_feature` names the feature in words ([routes-final § 4](plans/routes-final.md), AP1, #39) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-i18n-message-guard` | AC4 | Claude | done |
| R5 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R4 | flow | R1–R4 | be-kickoff-iteration › Close | AC1–AC4 | Claude | open |

## 6. Requirements index

- [files](plans/requirements/files.md): `files.data-export-names-role`
- [access](plans/requirements/access.md): `access.invite-preview-ended-membership`
- [operations](plans/requirements/operations.md): `operations.sessions-list-live-only`
- [quality](plans/requirements/quality.md): `quality.plan-refusal-names-feature`
- [background](plans/requirements/background.md), [data](plans/requirements/data.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`. The freeze, the push, the pull request and the merge are the lead session's ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen). R3 touches `src/domains/auth/` and R4 `src/shared/locales/` (both on the escalation list), so the selection would run everything; per the owner ([D7](plans/decisions.md)) the local run is the narrow set each row reaches — its sub-domain's unit, unit-db, integration and e2e tests, the i18n / locale suites R4 reaches, `src/tests/global`, and the RLS-role run of the touched domains — and the pull request's CI runs the full suite. The Close writes the test report (`pnpm iteration:test-report`).
