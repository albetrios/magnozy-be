# KICKOFF — feat-launch-ui-api-gaps-2026-12-13-oxfv

> **Approved 2026-12-13** by the user's `/goal` ([D41](plans/decisions.md), [D42](plans/decisions.md)); frozen — only the ROUTE Status column and "revised → AS-BUILT #n" markers change.

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `feat-launch-ui-api-gaps-2026-12-13-oxfv` (magnozy-fe launch build requests B1–B19, Q1–Q4) |
| Mode | initial (Baseline `none`) — the reference is the code on `main` `72f4263` |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-13 |
| Intake hash | `dc9e43dba2d5` |
| Schema-routes | — |
| Branch | `feat/launch-ui-api-gaps` (local; pushed once after the freeze — [D1](plans/decisions.md)) |
| Date | 2026-12-13 |

## 2. Goal and scope

**Goal:** give the magnozy-fe launch UI a real backend answer for every stand-in it ships — Instagram connect finishes
again (B1), and each `REPLACE_WITH_API` control gets its route or field.

**In scope:** routes-final § 1–12 — **10 new routes, 22 changed, 0 removed**; 8 existing tables change (no new table);
8 pieces of background work change (none new). Items B1–B9, B11–B17, B19.

**Out of scope:** B10 media picker — already served ([D22](plans/decisions.md)); B18 `new_follower` trigger
([D15](plans/decisions.md), *pending*); Q1–Q4 and the frontend's rate limit — answers only ([D16](plans/decisions.md),
[D17](plans/decisions.md), [D26](plans/decisions.md)–[D28](plans/decisions.md)); magnozy-fe ([D4](plans/decisions.md)).

**Owner actions (after the build, before the frontend goes live):**

1. Meta app → Facebook Login for Business → valid OAuth redirect URIs: add `<FRONTEND_URL>/callback/meta` for each
   environment, and remove `META_REDIRECT_URI` from the hosted environment files ([D5](plans/decisions.md), *pending*).
2. Meta app → create a second login configuration that adds `ads_read`; put its id in the new ads-configuration
   setting in each environment ([D13](plans/decisions.md), *pending*; 6-D2).
3. Before the freeze, with a real connected account: give back `ads_read` once and send me Meta's answer (6-A8,
   *unverified*); and with Stripe test mode, a 3-D Secure card on a past-due subscription (5-A4, *unverified*).

## 3. Locked decisions

| # | Summary |
| --- | --- |
| [D1](plans/decisions.md)–[D4](plans/decisions.md), [D6](plans/decisions.md) | push once after the freeze; planning in one pass, one review; all B1–B19; backend only; `feat` / `launch-ui-api-gaps` |
| [D9](plans/decisions.md) | hand-over switch toggles today's take-over; on also stops the open run |
| [D11](plans/decisions.md) | followers = follow-check flips from now; messages = automation DMs without public replies and follow checks |
| [D12](plans/decisions.md) | bulk delete: 10 s grace, restore cancels, conflict after |
| [D14](plans/decisions.md) | two-factor challenge: httpOnly cookie + read route |
| [D16](plans/decisions.md), [D17](plans/decisions.md) | the backend's price is the truth; one `automation_problem` kind |
| [D18](plans/decisions.md)–[D25](plans/decisions.md) | the API contract wins; " (copy)"; `tapped` = button or link; hosted invoice URL, past due or unpaid; B10 unchanged; unread ≥ 1; revoke all incl. current; "unused" = no live automation |

**Pending your answer** (planned on the recommended option): [D5](plans/decisions.md) Meta return page from
`FRONTEND_URL` · [D7](plans/decisions.md) old goals mapped · [D8](plans/decisions.md) tags per account, 50, ignore case,
empty tags listed · [D10](plans/decisions.md) quiet hours hold until 08:00 · [D13](plans/decisions.md) separate ads
configuration · [D15](plans/decisions.md) B18 deferred.

## 4. Features and order

1. [onboarding-goals](plans/features/onboarding-goals/story.md) (screen)
2. [invitation-link-and-slug](plans/features/invitation-link-and-slug/story.md) (screen)
3. [revoke-all-trusted-devices](plans/features/revoke-all-trusted-devices/story.md) (screen)
4. [mfa-challenge-read](plans/features/mfa-challenge-read/story.md) (flow)
5. [payment-retry](plans/features/payment-retry/story.md) (screen)
6. [meta-callback](plans/features/meta-callback/story.md) (screen)
7. [ads-access](plans/features/ads-access/story.md) (screen) — with 6
8. [hand-over-and-quiet-hours](plans/features/hand-over-and-quiet-hours/story.md) (screen)
9. [conversation-unread-and-counts](plans/features/conversation-unread-and-counts/story.md) (screen) — after 8
10. [contact-tag-create](plans/features/contact-tag-create/story.md) (screen)
11. [bulk-delete-undo](plans/features/bulk-delete-undo/story.md) (screen) — after 10 (same routes file)
12. [broadcast-duplicate](plans/features/broadcast-duplicate/story.md) (screen)
13. [broadcast-recipient-report](plans/features/broadcast-recipient-report/story.md) (screen) — after 12
14. [automation-row-counts](plans/features/automation-row-counts/story.md) (screen) — after 8 (shares the run engine and the message save)
15. [automation-suggestions](plans/features/automation-suggestions/story.md) (screen) — with 14

## 5. ROUTE

Each row's spec is its routes-final section; its checklist is that section's **Code changes** (§ n.11). Driver: every
table here is an existing one (CHANGE table) → `/be-build-requirement` from the approved row. Each row writes its code
and tests, runs the tests the change can reach, writes its `AS-BUILT.md` row and commits locally when green (D1).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Users — goal values, the CHECK and the stored-answer mapping, DTO/OpenAPI/seed (§ 1) — `data.user-goal-values` | sub-domain | — | `/be-build-requirement` (schema-change chain) | A-3 | Claude | built — tests at Close |
| R2 | Membership invitations — email link `/invite/…`, `slug` in the preview function and serializer (§ 2) — `notifications.invitation-link-path`, `operations.invitation-preview-slug` | sub-domain | — | `/be-build-requirement` | A-2, A-13 | Claude | built — tests at Close |
| R3 | Trusted devices — revoke all, step-up, audit reason (§ 3) — `access.revoke-all-trusted-devices` | sub-domain | — | `/be-build-requirement` (route-change chain) | A-12 | Claude | built — tests at Close |
| R4 | Two-factor challenge — ticket `expires_at`, the cookie on the four sign-in answers, the read route, the cookie fallback on sign-in (§ 4) — `access.mfa-challenge-cookie` | sub-domain | R3 | `/be-build-requirement` (route-change chain) | A-15 | Claude | built — tests at Close |
| R5 | Subscriptions — retry payment: Stripe invoice read + pay with the forwarded key, answers, audit (§ 5) — `operations.subscription-retry-payment`, `integrations.stripe-invoice-retry` | sub-domain | — | `/be-build-requirement` + be-idempotency-guard | A-7 | Claude | built — tests at Close |
| R6 | Channel connection — Meta return page from `FRONTEND_URL` (env schema, `.env.example`, docs), `with_ads`, the ads configuration, `DELETE …/ad-access` (§ 6) — `integrations.meta-callback-from-frontend-url`, `integrations.meta-ads-consent`, `operations.channel-connection-ads-revoke` | sub-domain | — | `/be-build-requirement` + be-env-schema-add | A-1, A-14 | Claude | built — B15 taken out ([D43](plans/decisions.md)); tests at Close |
| R7 | Instagram account settings — the two switches (migration), hand-over on the team reply and the run engine, quiet hours in the slow lane and the idle-lane wake (§ 7) — `data.account-hand-over-switch`, `data.account-quiet-hours-switch`, `background.hand-over-stops-automation`, `background.quiet-hours-hold` | sub-domain | — | `/be-build-requirement` (schema + worker chains) | A-8 | Claude | built — tests at Close |
| R8 | Instagram conversations — mark unread, counts by account (§ 8) — `operations.conversation-mark-unread`, `operations.conversation-counts-account-filter` | sub-domain | R7 | `/be-build-requirement` (route-change chain) | A-10, A-11 | Claude | built — tests at Close |
| R9 | Contact tags — create, unique ignoring case (migration stops on clashes), list shows empty tags (§ 9) — `operations.contact-tag-create`, `operations.contact-tag-list-shows-empty`, `data.contact-tag-name-ignores-case` | sub-domain | — | `/be-build-requirement` (schema + route chains) | A-4 | Claude | built — tests at Close |
| R10 | Contact bulk deletions — public id, `cancelled`, 10 s grace, restore (§ 10) — `data.contact-bulk-deletion-public-id`, `background.bulk-delete-grace`, `operations.bulk-delete-restore` | sub-domain | R9 | `/be-build-requirement` (schema + route + worker chains) | A-16 | Claude | built — tests at Close |
| R11 | Broadcasts — duplicate (§ 11.A) — `operations.broadcast-duplicate` | sub-domain | — | `/be-build-requirement` (route-change chain) | A-5 | Claude | built — tests at Close |
| R12 | Broadcast recipients — public id, `tapped_at` (tap intake + link click), the report route (§ 11.B) — `operations.broadcast-recipient-list`, `data.broadcast-recipient-public-id`, `data.broadcast-recipient-tapped` | sub-domain | R11 | `/be-build-requirement` (schema + route + worker chains) | A-6 | Claude | built — tests at Close |
| R13 | Automations — `followers_gained` / `messages_sent` counters with their one-time fill, list fields, suggestions route (§ 12) — `data.automation-follower-count`, `data.automation-message-count`, `operations.automation-suggestions` | sub-domain | R7 | `/be-build-requirement` (schema + route + worker chains) | A-9, A-17 | Claude | built — tests at Close |
| R14 | Docs and copy — route catalog, OpenAPI copy (all locales), locales, overviews of every touched folder, `src/FLOWS.md` / `src/POLICIES.md` where a flow or constant changed, seeds if touched — `quality.translation-keys`, `quality.backward-compatible-responses`, `quality.idempotency-on-creating-writes`, `access.same-permissions-as-neighbours` | flow | R1–R13 | be-change-completeness-guard, be-routes-sync | every row | Claude | in progress |
| R15 | Acceptance and Close — your real Meta and Stripe checks (section 2), `plans/acceptance.md`, the Close gates, `/be-pre-merge-review`, `plans/frontend-route-map.md`, the test report; freeze only on your approval | flow | R14 | be-kickoff-iteration › Close | A-1–A-17 | Claude | open |

**Order and lanes.** One row at a time is the default (be-kickoff-iteration). Under a `/goal` or your go, three lanes
can run in parallel: **lane 1** R1 → R2 → R3 → R4 → R5; **lane 2** R6 → R7 → R8 → R13; **lane 3** R9 → R10 → R11 → R12;
then R14 → R15. The lanes share `src/shared/locales/*`, the OpenAPI copy and `docs/routes.txt`: each lane adds only its
own keys, and the catalog and OpenAPI files are regenerated once in R14.

## 6. Requirements index

| Identifier | File |
| --- | --- |
| `data.user-goal-values`, `data.contact-tag-name-ignores-case`, `data.broadcast-recipient-public-id`, `data.broadcast-recipient-tapped`, `data.account-hand-over-switch`, `data.account-quiet-hours-switch`, `data.automation-follower-count`, `data.automation-message-count`, `data.contact-bulk-deletion-public-id` | [data.md](plans/requirements/data.md) |
| `access.same-permissions-as-neighbours`, `access.revoke-all-trusted-devices`, `access.mfa-challenge-cookie` | [access.md](plans/requirements/access.md) |
| `operations.contact-tag-create`, `operations.contact-tag-list-shows-empty`, `operations.broadcast-duplicate`, `operations.broadcast-recipient-list`, `operations.subscription-retry-payment`, `operations.conversation-mark-unread`, `operations.conversation-counts-account-filter`, `operations.invitation-preview-slug`, `operations.channel-connection-ads-revoke`, `operations.bulk-delete-restore`, `operations.automation-suggestions` | [operations.md](plans/requirements/operations.md) |
| `background.hand-over-stops-automation`, `background.quiet-hours-hold`, `background.bulk-delete-grace` | [background.md](plans/requirements/background.md) |
| `notifications.invitation-link-path` | [notifications.md](plans/requirements/notifications.md) |
| — | [realtime.md](plans/requirements/realtime.md) (n/a) |
| `integrations.meta-callback-from-frontend-url`, `integrations.stripe-invoice-retry`, `integrations.meta-ads-consent` | [integrations.md](plans/requirements/integrations.md) |
| — | [files.md](plans/requirements/files.md) (n/a) |
| `quality.idempotency-on-creating-writes`, `quality.backward-compatible-responses`, `quality.translation-keys` | [quality.md](plans/requirements/quality.md) |

## 7. Open AMBER items

- The six decisions *pending your answer*: [D5](plans/decisions.md), [D7](plans/decisions.md), [D8](plans/decisions.md),
  [D10](plans/decisions.md), [D13](plans/decisions.md), [D15](plans/decisions.md).
- The route review's defaults, one decision row per sub-domain ([D29](plans/decisions.md)–[D40](plans/decisions.md));
  the ones to read first: 6-A3 (`/ad-access`), 6-A8 and 5-A4 (*unverified* outside calls), 4-A1 / 4-A2 (cookie
  SameSite and the sign-in fallback), 7-Q6 (quiet hours hold private replies only), 7-Q1 (the take is the "waiting on
  the team" mark), 9-Q2, 10-Q1, 11.A-Q1, 11.B-Q1, 11.B-Q3, 12-Q1.
- Answers only, no build: [D26](plans/decisions.md) (Q2), [D27](plans/decisions.md) (Q3), [D28](plans/decisions.md) (rate limit).

## 8. Standing deviations

n/a — Baseline `none`. The code reference is `main` `72f4263`; no earlier iteration's standing deviation is touched.

## 9. Definition of done

- Every ROUTE row `done` (or `deferred` with your OK).
- `plans/acceptance.md` filled (A-1–A-17), with your Meta and Stripe checks.
- `AS-BUILT.md` with every row's decisions, its summary and Standing deviations.
- The Close gates green; `plans/test-report.md` and its row in `docs/reference/testing/test-selection-log.md`;
  `plans/frontend-route-map.md` for magnozy-fe.
- Frozen only on your approval; pushed once after it ([D1](plans/decisions.md)); you raise the PR.

## 10. Verification

- Acceptance: the `BRIEF.md` acceptance criteria (brief mode), traced in `plans/acceptance.md` (A-1–A-17).
- Tests are chosen by the selection rules (`pnpm test:select`): each row runs what its change can reach. The plan
  **touches the escalation list** — `src/infrastructure/payment/stripe.client.ts` (R5), `src/shared/config/env-schema.ts`
  (R6) and `src/shared/locales/` (every row) — so the Close runs **the full suite once**; the RLS-role lane runs for
  the touched domains (`auth`, `tenancy`, `billing`, `user`, `app`).
- The Close writes the test report: `pnpm iteration:test-report feat-launch-ui-api-gaps-2026-12-13-oxfv`.
