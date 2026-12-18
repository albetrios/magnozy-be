# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-four-edge-cases-2026-12-17-mmqy

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, the naming rules).

**Route review final** — every sub-domain confirmed 2026-12-17 ([D14](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Membership | `src/domains/tenancy/sub-domains/membership/` | 1 | none | final (rev 1) |
| 2 | Organization notification policy | `src/domains/tenancy/sub-domains/organization/organization-notification-policy/` | 3 | none | final (rev 1) |
| 3 | Organization (my teams) | `src/domains/tenancy/sub-domains/organization/` | 1 | none | final (rev 1) |
| 4 | Webhook URL checks | `src/shared/utils/security/` | 3 | none | final (rev 1) |
| 5 | Subscription (card setup) | `src/domains/billing/sub-domains/subscription/` | 1 | none | final (rev 1) |
| 6 | Not-found names (translations) | `src/shared/locales/` | several | none | final (rev 1) |
| 7 | Broadcast | `src/domains/app/sub-domains/broadcast/` | 2 | none | final (rev 1) |
| 8 | Contact email and the automation email step | `src/domains/app/sub-domains/contact/` | 0 (background work) | none | final (rev 1) |

Domain total: 0 routes added, 0 removed; the routes in each section change behaviour or message only. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape, the idempotency contract and row-level security stay as they are.

## 1. Membership

Folder: `src/domains/tenancy/sub-domains/membership/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 1.1 Decisions

- **MB1** — a role change refuses the team's Owner role with 400 on `role_ids`, through the invite's check (`assertNotOwnerRole`) with its own message. The owner's own membership keeps its Owner role (`assertOwnerKeepsMainRole`, unchanged). Today: only an invite refuses it, so a role change leaves two Owners ([D6](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 1.4 Permissions

None changed: `membership:update`, and the role-ordering checks as today.

### 1.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 1.6 Objects returned

No change to success bodies.

### 1.7 Routes

`PATCH /api/v1/tenancy/organization/memberships/:membership_id` — behaviour only (MB1).

### 1.8 Request details

None changed.

### 1.9 Errors

400 `validation_error` on `role_ids` with "The Owner role can't be given by a role change — ownership passes only by transfer".

### 1.10 Rules worth knowing

The check runs inside the existing unit of work, before any write.

### 1.11 Code changes

- **MBC1** (MB1): `membership.service.ts` — the update path calls `assertNotOwnerRole` for a member who is not the owner; the helper takes the message key; a new `errors:validation.ownerRoleByRoleChange` key (en, es).
- **MBC2**: tests — a unit test of the refusal and an integration test of the route (400, still one Owner, the owner's own update unaffected).

### 1.12 Nested sub-domains

None changed.

## 2. Organization notification policy

Folder: `src/domains/tenancy/sub-domains/organization/organization-notification-policy/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 2.1 Decisions

- **NP1** — every `updated_at` the repository writes (upsert, update, soft delete) is `databaseUpdatedAtTimestamp(created_at)` — `greatest(created_at, now())`. Today: `now()`, which a save racing the row's insert can set before `created_at` ([D7](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 2.4 Permissions

None changed.

### 2.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 2.6 Objects returned

No change to success bodies.

### 2.7 Routes

`POST`, `PATCH`, `DELETE` on `/api/v1/tenancy/organization/notification-policies` — behaviour only (NP1).

### 2.8 Request details

None changed.

### 2.9 Errors

None added; the race no longer answers 422.

### 2.10 Rules worth knowing

The shared helper is the one used by memberships, roles, settings and users.

### 2.11 Code changes

- **NPC1** (NP1): `organization-notification-policy.repository.ts` — the three writes use the shared helper.
- **NPC2**: a database-backed test — four concurrent saves of one rule all answer 200 and one row remains.

### 2.12 Nested sub-domains

None changed.

## 3. Organization (my teams)

Folder: `src/domains/tenancy/sub-domains/organization/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 3.1 Decisions

- **OG1** — `findAllForUser` mints its next-page marker with the shared list fingerprint (this list's name and `q`) and ignores a marker whose fingerprint is missing or different, starting at page 1. Today: any marker's `(created_at, id)` is used ([D8](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 3.4 Permissions

None changed.

### 3.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 3.6 Objects returned

No change to success bodies.

### 3.7 Routes

`GET /api/v1/users/me/organizations` — behaviour only (OG1).

### 3.8 Request details

None changed.

### 3.9 Errors

None.

### 3.10 Rules worth knowing

A marker minted before this change has no fingerprint and starts the list again at page 1 once — the same as the other lists.

### 3.11 Code changes

- **OGC1** (OG1): `organization.repository.ts` — the shared `computeListFilterFingerprint` and `finishKeysetPage({ filterFingerprint })`.
- **OGC2**: tests — another list's marker returns page 1 with every team; its own markers page through all teams.

### 3.12 Nested sub-domains

None changed.

## 4. Webhook URL checks

Folder: `src/shared/utils/security/ (used by src/domains/notify/sub-domains/webhook/)` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 4.1 Decisions

- **WH1** — `resolveAndPinWebhookUrl` checks the allow list before the DNS lookup; a host off the list answers 400 on `url` with `errors:webhookUrlNotOnAllowlist` ("This address is not on the webhook allow list."); localhost and private networks keep `errors:webhookUrlNotAllowed`. Today: DNS first, one shared message ([D9](decisions.md)).

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 4.4 Permissions

None changed: `webhook:manage`.

### 4.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 4.6 Objects returned

No change to success bodies.

### 4.7 Routes

`POST /api/v1/notify/webhooks`, its update and the webhook test route — behaviour only (WH1). Delivery uses the same function.

### 4.8 Request details

None changed.

### 4.9 Errors

400 on `url`: "This address is not on the webhook allow list." (new); the private-network message unchanged.

### 4.10 Rules worth knowing

The scheme, port and user-info checks still run first; with no allow list configured nothing changes.

### 4.11 Code changes

- **WHC1** (WH1): `webhook-outbound-fetch.util.ts` — the order; the allow-list refusal's own key (en, es).
- **WHC2**: unit tests — off-list host refused without a lookup; a private address keeps its message.

### 4.12 Nested sub-domains

None changed.

## 5. Subscription (card setup)

Folder: `src/domains/billing/sub-domains/subscription/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 5.1 Decisions

- **BL1** — card setup on a team with no billing account (no Stripe customer on its subscription row) answers 422 `errors:billingAccountMissing`, reason `billing_account_missing`: "Choose a plan first: a card can be added once the team has a billing account." Today: `errors:subscriptionNotMutable` ("terminal state") with no reason ([D10](decisions.md)).

### 5.2 Open questions

None.

### 5.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 5.4 Permissions

None changed: `subscription:manage`.

### 5.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 5.6 Objects returned

No change to success bodies.

### 5.7 Routes

`POST /api/v1/billing/payment-methods/setup` — behaviour only (BL1).

### 5.8 Request details

None changed.

### 5.9 Errors

422 `billing_account_missing` (new reason; 422 was already a documented answer of this route).

### 5.10 Rules worth knowing

No Stripe call is made for a team without a billing account.

### 5.11 Code changes

- **BLC1** (BL1): `subscription.service.ts` `createPaymentMethodSetup` — the new error and key (en, es).
- **BLC2**: a test — card setup on a team with no subscription answers 422 with the reason.

### 5.12 Nested sub-domains

None changed.

## 6. Not-found names (translations)

Folder: `src/shared/locales/ (thrown in tracked-link and contact-tag)` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 6.1 Decisions

- **TR1** — "Tracked link" and "Contact tag" join every locale's `errors.resources`; a unit test reads every `NotFoundError('<Resource>')` in `src/` and fails when a locale lacks it. Today: the two names are missing, so the 404 reads "resources.Tracked link not found" ([D11](decisions.md)).

### 6.2 Open questions

None.

### 6.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 6.4 Permissions

None changed.

### 6.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 6.6 Objects returned

No change to success bodies.

### 6.7 Routes

`GET /l/:tracked_link_code` and every contact-tag route that answers its 404 — message only (TR1).

### 6.8 Request details

None changed.

### 6.9 Errors

404 "Tracked link not found" / "Contact tag not found" (es: their Spanish).

### 6.10 Rules worth knowing

The reason codes `tracked_link_not_found` and `contact_tag_not_found` stay.

### 6.11 Code changes

- **TRC1** (TR1): `src/shared/locales/en/errors.json`, `es/errors.json`.
- **TRC2**: the guard test.

### 6.12 Nested sub-domains

None changed.

## 7. Broadcast

Folder: `src/domains/app/sub-domains/broadcast/ (the content check in src/domains/app/sub-domains/automation/)` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 7.1 Decisions

- **BC1** — `assertNoContentProblems` takes the top message key (default the automation's); the broadcast passes `errors:broadcastContentInvalid` ("This broadcast cannot be saved — fix the problems listed."). The field errors are unchanged. Today: the automation's message ([D12](decisions.md)).

### 7.2 Open questions

None.

### 7.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 7.4 Permissions

None changed.

### 7.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 7.6 Objects returned

No change to success bodies.

### 7.7 Routes

`POST /api/v1/app/broadcasts` and the broadcast update route — message only (BC1).

### 7.8 Request details

None changed.

### 7.9 Errors

400: "This broadcast cannot be saved — fix the problems listed."

### 7.10 Rules worth knowing

One content check for both; no second helper.

### 7.11 Code changes

- **BCC1** (BC1): `automation.validator.ts`, `broadcast.validator.ts`, the key (en, es).
- **BCC2**: a unit test of the broadcast message and an unchanged automation one.

### 7.12 Nested sub-domains

None changed.

## 8. Contact email and the automation email step

Folder: `src/domains/app/sub-domains/contact/ (used by src/domains/app/sub-domains/automation/automation-run/)` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 8.1 Decisions

- **CE1** — `normalizeContactEmail` also refuses two dots in a row and a dot at either end of the name part. The constant and `chk_contacts_email` are unchanged ([D13](decisions.md)).
- **CE2** — the email step records in the comment report the email as it was saved, not the raw answer.

### 8.2 Open questions

None.

### 8.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 8.4 Permissions

None changed.

### 8.5 Common to every route

The standard error shape: snake_case `errors[].field`, `error.reason` where set, translated messages.

### 8.6 Objects returned

No change to success bodies.

### 8.7 Routes

No route; the email step of a running automation (CE1, CE2), and every contact write that uses the same check.

### 8.8 Request details

None changed.

### 8.9 Errors

None new; a refused answer asks again, as today.

### 8.10 Rules worth knowing

The stored email is trimmed and lower case, as today.

### 8.11 Code changes

- **CEC1** (CE1): `contact.validator.ts`.
- **CEC2** (CE2): `automation-run.service.ts` — the report's `email_received`.
- **CEC3**: unit tests of the shape and of the report.

### 8.12 Nested sub-domains

None changed.
