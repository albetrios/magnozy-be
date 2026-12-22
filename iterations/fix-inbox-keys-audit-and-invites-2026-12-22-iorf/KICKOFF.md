# KICKOFF — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-inbox-keys-audit-and-invites-2026-12-22-iorf` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-22 · Intake hash `ea3863482025` · Schema-routes — |
| Code base | `fix/inbox-keys-audit-and-invites` at `009a819` (= `main`) |
| Date | 2026-12-22 |

## 2. Goal and scope

**Goal.** The server side of bugs 12, 34, 36 and 38 is fixed: replies of one chat reach the customer in order, a turned-off API key stays off, the audit log tells when things happened, and an old invite link after a new invite says it no longer works.

**In scope:** bug 12 (R1), bug 34 (R2), bug 36 (R3) and bug 38 (R4), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts ([D6](plans/decisions.md)); rewriting old audit rows ([D13](plans/decisions.md)); every other bug.

## 3. Locked decisions

- [D1](plans/decisions.md): commit after every green row; merge the latest `main`, freeze, push once.
- [D2](plans/decisions.md): fix · full · both · Baseline none · brief · id `iorf`.
- [D3](plans/decisions.md): independent rows in parallel lanes, no stops; [D7](plans/decisions.md): bug 38 after bug 36.
- [D4–D6](plans/decisions.md): the recommended option everywhere; all four bugs present; this plan owns the contract C1–C4.
- [D8–D10](plans/decisions.md): both sides keep the replies' order; the server with one Redis lock per conversation, a 15-second wait, then `503`.
- [D11](plans/decisions.md): rotating a turned-off key is refused with `api_key_revoked`.
- [D12–D13](plans/decisions.md): the event's own time and order; old rows stay.
- [D14](plans/decisions.md): the first invite of a re-invited person reads `revoked`.
- [D15](plans/decisions.md): the tests the change can reach. [D16](plans/decisions.md): the route review is final.

## 4. Features and order

No screen features (the website's are in its own iteration). Flow features:

1. [replies-in-order](plans/features/replies-in-order/story.md): bug 12.
2. [turned-off-key-stays-off](plans/features/turned-off-key-stays-off/story.md): bug 34.
3. [audit-times-and-order](plans/features/audit-times-and-order/story.md): bug 36.
4. [old-invite-after-reinvite](plans/features/old-invite-after-reinvite/story.md): bug 38.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 12: replies and retries of one conversation go out one at a time ([routes-final § 1](plans/routes-final.md), IM1–IM3) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-idempotency-guard` | AC1–AC3 | Claude | done |
| R2 | Bug 34: rotating a turned-off API key is refused ([routes-final § 2](plans/routes-final.md), AK1) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-i18n-message-guard` | AC4–AC5 | Claude | done |
| R3 | Bug 36: audit rows keep the event's time and order ([routes-final § 3](plans/routes-final.md), AL1–AL2) | sub-domain | none | `/be-worker-complete` | AC6–AC7 | Claude | done |
| R4 | Bug 38: the first invite of a re-invited person reads revoked ([routes-final § 4](plans/routes-final.md), MI1–MI2) | sub-domain | R3 | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer` | AC8–AC9 | Claude | done |
| R5 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R4 | flow | R1–R4 | be-kickoff-iteration › Close | AC1–AC9 | Claude | todo |

## 6. Requirements index

- [integrations](plans/requirements/integrations.md): `integrations.replies-in-order`
- [access](plans/requirements/access.md): `access.turned-off-key-stays-off`, `access.old-invite-after-reinvite`
- [quality](plans/requirements/quality.md): `quality.audit-event-time`
- [background](plans/requirements/background.md), [data](plans/requirements/data.md), [files](plans/requirements/files.md), [notifications](plans/requirements/notifications.md), [operations](plans/requirements/operations.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen`; then one push ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Each row has a test that fails before its change and passes after. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen); the pull request's CI runs its full suite. The Close writes the test report (`pnpm iteration:test-report`).
