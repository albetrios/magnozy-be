# KICKOFF — fix-account-disconnect-readd-2026-12-21-srty

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-account-disconnect-readd-2026-12-21-srty` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-21 · Intake hash `2d5798172992` · Schema-routes — |
| Code base | `fix/account-disconnect-readd` at `6cddcde` (= `main`) |
| Date | 2026-12-21 |

## 2. Goal and scope

**Goal.** The server side of bugs 7 and 10 (QA round 2, CON-1 and CON-4): a login that brings back a business whose connection was revoked answers `connected`, so the disconnected account can be picked again; disconnecting an account or a business pauses its live automations, as the Disconnect boxes promise.

**In scope:** the callback's outcome, the account and business disconnects, their route descriptions ([BRIEF.md](intake-files/BRIEF.md)).

**Out of scope:** the website side of bug 7 (magnozy-fe iteration of the same name, [D4](plans/decisions.md)); other bugs; any route, table or migration.

## 3. Locked decisions

- [D1](plans/decisions.md): commit after every green row; push once after the freeze.
- [D2](plans/decisions.md): fix · full · both · `fix/account-disconnect-readd` · Baseline none · brief.
- [D3](plans/decisions.md): bug 10 — the server pauses the automations.
- [D4](plans/decisions.md): bug 7 — website and server.
- [D5](plans/decisions.md): the owner's prompt is the approval at every review.
- [D12](plans/decisions.md): the route review — both sub-domains confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features on the server. Two flow features: [disconnect-pauses-automations](plans/features/disconnect-pauses-automations/story.md), [readd-after-disconnect](plans/features/readd-after-disconnect/story.md).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 10 — Channel account: a revoke pauses the account's live automations (both disconnect paths), route 8's description ([routes-final § 1](plans/routes-final.md), CAC1–CAC4) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC3, AC4, AC5 | lane A | done |
| R2 | Bug 7 — Channel connection: `reconnected` only for a live business; the callback's and business disconnect's descriptions ([routes-final § 2](plans/routes-final.md), CCC1–CCC3) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1, AC2, AC5 | lane B | done |
| R3 | Bugs 7 and 10 — Acceptance: `plans/acceptance.md`, the selected tests, the before/after requests | flow | R1, R2 | be-kickoff-iteration › Close | AC1–AC6 | main lane | done |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.readd-answers-connected`, `operations.disconnect-pauses-automations`
- [data](plans/requirements/data.md): `data.only-live-automations-change`
- [quality](plans/requirements/quality.md): `quality.route-docs-match`
- [access](plans/requirements/access.md), [background](plans/requirements/background.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md), [integrations](plans/requirements/integrations.md), [files](plans/requirements/files.md): n/a

## 7. Open AMBER items

- [D6](plans/decisions.md): the pause keeps waiting follow-ups (owner's `keep`).
- [D7](plans/decisions.md): business disconnect pauses too.
- [D8](plans/decisions.md): the pause ignores the 10-second lock.
- [D9](plans/decisions.md): last editor kept.
- [D10](plans/decisions.md): no starter-question sync.
- [D11](plans/decisions.md): reuse the callback's live-business check.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (`pnpm test:select --run`); the plan touches only `src/domains/app/sub-domains/{channel-account,channel-connection,automation}/`, nothing on the escalation list, so no full-suite run is planned. The Close writes the test report (`pnpm iteration:test-report`).
