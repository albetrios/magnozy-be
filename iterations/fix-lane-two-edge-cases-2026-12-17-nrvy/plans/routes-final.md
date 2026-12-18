# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-two-edge-cases-2026-12-17-nrvy

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, the naming rules).

**Route review final** — every sub-domain confirmed 2026-12-17 ([D19–D26](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Organization ownership transfer | `src/domains/tenancy/sub-domains/organization/` | 1 | none | final (rev 1) |
| 2 | Organization settings | `src/domains/tenancy/sub-domains/organization/organization-settings/` | 1 | none | final (rev 1) |
| 3 | Webhook | `src/domains/notify/sub-domains/webhook/` | 1 | none | final (rev 1) |
| 4 | Notification dispatch | `src/domains/notify/sub-domains/notification/` | 0 (background behaviour) | none | final (rev 1) |
| 5 | Instagram comment | `src/domains/app/sub-domains/instagram-account/instagram-comment/` | 1 | none | final (rev 1) |
| 6 | Instagram outgoing message and saved reply fill-in | `src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/` | 0 (every send that fills a name) | none | final (rev 1) |
| 7 | Automation | `src/domains/app/sub-domains/automation/` | 2 | none | final (rev 1) |
| 8 | Auth method | `src/domains/auth/sub-domains/auth-method/` | 2 | none | final (rev 1) |

Domain total: 0 routes added, 0 removed, 8 named routes plus the notification dispatch and every name fill-in changing behaviour. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay as they are.

## 1. Organization ownership transfer

Folder: src/domains/tenancy/sub-domains/organization/ (repository + service) and one call in src/domains/tenancy/sub-domains/membership/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D19](decisions.md))

### 1.1 Decisions

- **OW1** — Two transfers at once leave one owner: the owner write also requires `owner_user_id` to still be the owner the request checked; the losing request matches nothing, re-reads the organization and answers 403 `errors:onlyOwnerCanTransfer` (owner moved) or the existing 409 `ownershipTransferTargetNotActive` ([D10](decisions.md)). Today: both requests pass the owner check, both writes land and both new members end with the Owner role.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 1.4 Permissions

None changed.

### 1.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 1.6 Objects returned

No change to success bodies.

### 1.7 Routes

No route added or removed; behaviour changes on `POST /api/v1/tenancy/organization/transfer-ownership`.

### 1.8 Request details

None changed.

### 1.9 Errors

403 `errors:onlyOwnerCanTransfer` for the losing request (already a documented answer of this route); 409 `ownershipTransferTargetNotActive` as today; 404 when the organization itself is gone on the re-read ([D34](decisions.md)).

### 1.10 Rules worth knowing

The flip is the transfer's first write, so a losing request changes nothing; `membership.service.ts` changes one call only ([D8](decisions.md)), because Lanes 4 and 6 change the same file.

### 1.11 Code changes

- **OWC1** (OW1): `organization.repository.ts` `updateOwner` takes the expected current owner; `organization.service.ts` `transferOrganizationOwnership` re-reads on no match and answers 403 or 409; `membership.service.ts` passes the owner it checked.
- **OWC2** (OW1): Unit test for the service's no-match branch; an e2e test that sends two transfers at once and finds one Owner.

### 1.12 Nested sub-domains

None changed.

## 2. Organization settings

Folder: src/domains/tenancy/sub-domains/organization/organization-settings/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D20](decisions.md))

### 2.1 Decisions

- **OS1** — `security_policy.mfa_required`, when sent, must be a boolean; anything else is refused with 400 `errors:validation.mfaRequiredNotBoolean` on field `body.security_policy` over HTTP ([D11](decisions.md), [D29](decisions.md)). Today: `"true"`, `1` or `"yes"` is saved and shown as on, while sign-in enforces only `=== true`.

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 2.4 Permissions

None changed.

### 2.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 2.6 Objects returned

No change to success bodies.

### 2.7 Routes

No route added or removed; behaviour changes on `PATCH /api/v1/tenancy/organization/settings`.

### 2.8 Request details

None changed.

### 2.9 Errors

400 `validation_error`, field `body.security_policy` over HTTP ([D29](decisions.md)), message `errors:validation.mfaRequiredNotBoolean`.

### 2.10 Rules worth knowing

Every other `security_policy` key keeps today's value union; stored values are not rewritten ([D9](decisions.md)).

### 2.11 Code changes

- **OSC1** (OS1): A refine on `updateOrganizationSettingsDto.security_policy` in `organization-settings.dto.ts`.
- **OSC2** (OS1): Validator unit test (string, number, yes refused; true/false accepted) and an integration test of the route's 400.

### 2.12 Nested sub-domains

None changed.

## 3. Webhook

Folder: src/domains/notify/sub-domains/webhook/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D21](decisions.md))

### 3.1 Decisions

- **WH1** — Adding an address a live webhook of the team already has answers 409 `errors:webhookUrlExists` (the URL named, the update path's message — [D30](decisions.md)) with reason `webhook_url_in_use`; the upsert's update runs only for a soft-deleted row, so a deleted webhook still revives ([D12](decisions.md)). Today: the upsert overwrites the live row's secret, events and enabled state and answers 200.

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 3.4 Permissions

None changed.

### 3.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 3.6 Objects returned

No change to success bodies.

### 3.7 Routes

No route added or removed; behaviour changes on `POST /api/v1/notify/webhooks`.

### 3.8 Request details

None changed.

### 3.9 Errors

409 `conflict`, reason `webhook_url_in_use`, message `errors:webhookUrlExists` ([D30](decisions.md)). A restored webhook drops the rotated secret's overlap ([D31](decisions.md)).

### 3.10 Rules worth knowing

The per-team cap and its advisory lock stay as they are; the conflict is settled by the database (`ON CONFLICT … DO UPDATE … WHERE deleted_at IS NOT NULL`), not by a read before the insert.

### 3.11 Code changes

- **WHC1** (WH1): `webhook.repository.ts` `create` adds `setWhere: isNotNull(webhooks.deleted_at)` and returns null on a live conflict; `webhook.service.ts` answers 409; the route schema documents 409.
- **WHC2** (WH1): Integration or e2e test: a live address answers 409 and its secret is unchanged; a deleted address revives.

### 3.12 Nested sub-domains

None changed.

## 4. Notification dispatch

Folder: src/domains/notify/sub-domains/notification/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D22](decisions.md))

### 4.1 Decisions

- **NT1** — A team rule decides each channel in this order: a live mute silences it; else `is_mandatory` sends it; else the person's own stored choice; else the rule's `default_enabled`; else the kind's default ([D13](decisions.md)). Today: only `muted_until` is read; `default_enabled` and `is_mandatory` are stored and ignored.

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 4.4 Permissions

None changed.

### 4.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 4.6 Objects returned

No change to success bodies.

### 4.7 Routes

No route added or removed; behaviour changes on none (the notification dispatch job).

### 4.8 Request details

None changed.

### 4.9 Errors

None (background).

### 4.10 Rules worth knowing

A locked channel stays on unless muted; a type outside the grid keeps going out on every offered channel not muted; the dispatch keeps its database context wrappers.

### 4.11 Code changes

- **NTC1** (NT1): `notification.repository.ts` reads the full rule rows for the type; `notification-dispatch.service.ts` `decideRecipientChannels` applies the order.
- **NTC2** (NT1): Unit tests of the decision table; an e2e or integration test for an off-by-default rule and a mandatory rule.

### 4.12 Nested sub-domains

None changed.

## 5. Instagram comment

Folder: src/domains/app/sub-domains/instagram-account/instagram-comment/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D23](decisions.md))

### 5.1 Decisions

- **IC1** — A reply that Instagram answers 'comment gone' is answered 404 `instagram_comment_not_found` and the comment is saved deleted with its unconfirmed reply cleared, as hide already does ([D14](decisions.md)). Today: the reply branch runs before the gone branch, so the comment is saved as answered by the team.

### 5.2 Open questions

None.

### 5.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 5.4 Permissions

None changed.

### 5.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 5.6 Objects returned

No change to success bodies.

### 5.7 Routes

No route added or removed; behaviour changes on `POST /api/v1/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies`.

### 5.8 Request details

None changed.

### 5.9 Errors

404 `not_found`, reason `instagram_comment_not_found` (already a documented answer of this route) — only once a read of the comment confirms it gone; a 100/33 the read does not confirm answers the existing 503 `instagram_unavailable` and writes nothing ([D32](decisions.md)).

### 5.10 Rules worth knowing

The reply lock and the idempotency contract are unchanged; the 404 frees the idempotency key like any other error.

### 5.11 Code changes

- **ICC1** (IC1): `instagram-comment.service.ts` `readCallAndSave` settles a reply only when the outcome is not `gone`.
- **ICC2** (IC1): Unit or e2e test: a reply against a gone comment answers 404 and leaves the comment deleted, not answered.

### 5.12 Nested sub-domains

None changed.

## 6. Instagram outgoing message and saved reply fill-in

Folder: src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/ and src/domains/app/sub-domains/saved-reply/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D24](decisions.md))

### 6.1 Decisions

- **NM1** — The customer's name goes in as written: a replacer function, so `$'`, `` $` ``, `$&` and `$1` are plain text; the saved-reply fill fills `{username}` first and `{first_name}` / `{name}` last, so the name is never re-read as a placeholder ([D15](decisions.md)). Today: `String.replace` with the name as the replacement string runs its `$` patterns.

### 6.2 Open questions

None.

### 6.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 6.4 Permissions

None changed.

### 6.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 6.6 Objects returned

No change to success bodies.

### 6.7 Routes

No route added or removed; behaviour changes on none (automation, broadcast and saved-reply sends).

### 6.8 Request details

None changed.

### 6.9 Errors

None.

### 6.10 Rules worth knowing

The length budget (`limit`) and the fallback when the name is empty stay as they are.

### 6.11 Code changes

- **NMC1** (NM1): `instagram-outgoing-message-compose.util.ts` `fillInstagramName` uses a replacer and takes an optional `placeholder`; `saved-reply-placeholder.util.ts` reuses it in the new order.
- **NMC2** (NM1): Unit tests with `$'$'$'`, `$&`, `$1` and a name holding `{name}` for both fills.

### 6.12 Nested sub-domains

None changed.

## 7. Automation

Folder: src/domains/app/sub-domains/automation/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D25](decisions.md))

### 7.1 Decisions

- **AT1** — A `specific` target must be one of the account's stored posts, read through the same `storedPosts` port `from_post` uses; go-live and a live save that changes the target answer 409 `automation_not_ready` with `target_post_not_found` on `target_instagram_media_id` ([D16](decisions.md)). Today: any non-empty id goes live. A `story_reply` story id is not checked (stories are not kept as posts).

### 7.2 Open questions

None.

### 7.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 7.4 Permissions

None changed.

### 7.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 7.6 Objects returned

No change to success bodies.

### 7.7 Routes

No route added or removed; behaviour changes on `POST /api/v1/app/automations/:automation_id/go-live`, `PATCH /api/v1/app/automations/:automation_id`.

### 7.8 Request details

None changed.

### 7.9 Errors

409 `automation_not_ready` with the problem `target_post_not_found` (already a documented problem of go-live) — also for a stored post Instagram reported gone or a stored story ([D33](decisions.md)). The post picker (`GET …/accounts/{channel_account_id}/media`) stores the posts it shows, so a post picked there is stored before go-live checks it ([D35](decisions.md)).

### 7.10 Rules worth knowing

A paused or draft automation may still save any id; only going live (or staying live) is checked.

### 7.11 Code changes

- **ATC1** (AT1): `automation.service.ts` `listGoLiveProblems` and `listLiveSaveAccountProblems` add the stored-post check for `specific` media.
- **ATC2** (AT1): Unit test of the problem list; an e2e test: go-live with an unknown post answers 409, a stored post goes live.

### 7.12 Nested sub-domains

None changed.

## 8. Auth method

Folder: src/domains/auth/sub-domains/auth-method/ · Status: **final (rev 1, confirmed 2026-12-17)** ([D26](decisions.md))

### 8.1 Decisions

- **AM1** — A second 'add email-code sign-in' answers 409 `errors:emailCodeAlreadyAdded` with reason `email_code_already_added`, checked under the existing per-user credential lock ([D17](decisions.md)). Today: every call inserts another row.
- **AM2** — An email-code row can be removed while another live email-code row of the person remains; the last stays always on (409 `email_code_always_on`) ([D18](decisions.md)). Today: every email-code row is refused, so extra copies are stuck.

### 8.2 Open questions

None.

### 8.3 Tables and relations

None changed ([db-changes.md](db-changes.md)).

### 8.4 Permissions

None changed.

### 8.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages, a `reason` where documented.

### 8.6 Objects returned

No change to success bodies.

### 8.7 Routes

No route added or removed; behaviour changes on `POST /api/v1/auth/me/auth-methods`, `DELETE /api/v1/auth/me/auth-methods/:auth_method_id`.

### 8.8 Request details

None changed.

### 8.9 Errors

409 `conflict`, reason `email_code_already_added` (create); 409 `email_code_always_on` for the last row (delete, as today).

### 8.10 Rules worth knowing

The per-user cap and the credential mutation lock stay as they are.

### 8.11 Code changes

- **AMC1** (AM1, AM2): `auth-method.service.ts` `create` refuses a second live email-code row; `delete` allows a duplicate; the route schema documents the 409.
- **AMC2** (AM1, AM2): Unit or e2e tests: second add 409; duplicate removable; last refused.

### 8.12 Nested sub-domains

None changed.
