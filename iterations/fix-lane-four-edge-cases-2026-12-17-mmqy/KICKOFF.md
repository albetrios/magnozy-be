# KICKOFF — fix-lane-four-edge-cases-2026-12-17-mmqy

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-four-edge-cases-2026-12-17-mmqy` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-17 · Intake hash `2e9cd6a56fa9` · Schema-routes — |
| Code base | `claude/confident-lovelace-nirtsw` at `1c7a6a3` (= `main`) |
| Date | 2026-12-17 |

## 2. Goal and scope

**Goal.** Lane 4 of the 16 Dec edge-case bug run is fixed on the server: the Owner role moves only by transfer, repeated rule saves succeed, "my teams" ignores a foreign page marker, the webhook allow list is checked first with its own message, card setup without a billing account says so, every not-found reads as a sentence, broadcast errors say "broadcast", and an email answer has a real email shape.

**In scope:** bugs #9, #20, #24, #25, #26, #27, #44, #46, as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): Lanes 1, 2, 3, 5, 6; the website (#15, #16 — the sibling magnozy-fe iteration); #3 #4 #18 (dropped by the owner).

## 3. Locked decisions

- [D1](plans/decisions.md): commit after every merged row; push once after the freeze; open the PR; merge into `main` on all-green.
- [D2](plans/decisions.md): fix · full · server bugs here, website bugs in the magnozy-fe sibling · session branch · Baseline none · brief.
- [D3–D5](plans/decisions.md): two workers; the recommended option at every decision; database tests on the main checkout, one run at a time.
- [D6–D13](plans/decisions.md): one decision per bug.
- [D14](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (server only). Flow features, independent of each other:

1. [owner-and-team-lists](plans/features/owner-and-team-lists/story.md): R1–R3.
2. [clear-error-messages](plans/features/clear-error-messages/story.md): R4–R7.
3. [email-answer-shape](plans/features/email-answer-shape/story.md): R8.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Membership: the Owner role refused on a role change ([routes-final § 1](plans/routes-final.md), MBC1–MBC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1 | lane A | done |
| R2 | Organization notification policy: `updated_at` never before `created_at` ([routes-final § 2](plans/routes-final.md), NPC1–NPC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC2 | lane A | done — revised → AS-BUILT R2 |
| R3 | Organization "my teams": the page marker tied to its list ([routes-final § 3](plans/routes-final.md), OGC1–OGC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC3 | lane A | done — revised → AS-BUILT R3 |
| R4 | Webhook URL checks: allow list before DNS, its own message ([routes-final § 4](plans/routes-final.md), WHC1–WHC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC4 | lane A | done — revised → AS-BUILT R4 |
| R5 | Subscription card setup: 422 `billing_account_missing` ([routes-final § 5](plans/routes-final.md), BLC1–BLC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC5 | lane A | done |
| R6 | Not-found names: two translations + the guard test ([routes-final § 6](plans/routes-final.md), TRC1–TRC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC6 | lane A | done — revised → AS-BUILT R6 |
| R7 | Broadcast: its own content message ([routes-final § 7](plans/routes-final.md), BCC1–BCC2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC7 | lane A | done |
| R8 | Contact email shape + the email step's report ([routes-final § 8](plans/routes-final.md), CEC1–CEC3) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC8 | lane A | done — revised → AS-BUILT R8 |
| R9 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R8 | flow | R1–R8 | be-kickoff-iteration › Close | AC1–AC8 | lane A | done |

## 6. Requirements index

- [access](plans/requirements/access.md): `access.owner-role-by-transfer-only`
- [operations](plans/requirements/operations.md): `operations.notification-rule-save-repeatable`, `operations.my-teams-own-page-marker`, `operations.card-setup-needs-billing-account`
- [integrations](plans/requirements/integrations.md): `integrations.webhook-allow-list-first`
- [quality](plans/requirements/quality.md): `quality.not-found-reads-as-a-sentence`, `quality.broadcast-errors-say-broadcast`
- [data](plans/requirements/data.md): `data.email-shape-no-double-dot`
- [background](plans/requirements/background.md): `background.email-step-keeps-saved-email`
- [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md), [files](plans/requirements/files.md): n/a

## 7. Open AMBER items

- [D5](plans/decisions.md): database-backed tests run on the main checkout after each row, one Vitest run at a time.
- #9 touches `membership.service.ts`, which Lanes 2 (#8) and 6 (#10) also change: on a conflict at the `main` merge, keep both sides.

## 8. Data, routes and background work

- [db-changes.md](plans/db-changes.md): no schema change.
- [route-changes.md](plans/route-changes.md): no route added or removed; behaviour and messages only.
- [worker-changes.md](plans/worker-changes.md): the automation email step records the saved email.

## 9. Verification

Each row: its unit and integration tests, then at Close `pnpm ci:local --selected`, `pnpm test:rls-role <paths>`, `pnpm sonar:scan`, the review agents (RLS, idempotency, hardening, verifier) and `/be-pre-merge-review`.

## 10. Done when

Every ROUTE row is `done` with its `AS-BUILT.md` row, AC1–AC8 are met with evidence, the test report is written, the iteration is frozen, and the PR is merged into `main` with every check green.
