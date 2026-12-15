# Magnozy API — final routes, sub-domain by sub-domain (feat-launch-ui-api-gaps)

**Route review final — 2026-12-13.** Every sub-domain is confirmed ([D41](decisions.md)); the frontend may build on these routes.

Started from `feat/launch-ui-api-gaps` at `main` `72f4263` (2026-12-13). Twelve sub-domains change, none is new: the
user's onboarding goal, the invitation (email link, workspace slug), trusted devices (revoke all), the two-factor
challenge (cookie + read), subscriptions (retry payment), the channel connection (Meta return page, ads consent), the
Instagram account settings (hand-over, quiet hours), conversations (unread, counts by account), contact tags (create),
contact bulk deletions (grace + restore), broadcasts (copy, recipient report) and automations (row counts,
suggestions). Every decision says what the code does today, so it reads before → after. Parts resting on a decision
still *pending your answer* (D5, D7, D8, D10, D13, D15) say so where they apply.

## Legend

Paths are under `/api/v1`; every `{…_id}` is a public id; **Gate** is the permission the caller needs; **Idem** `req` =
`X-Idempotency-Key` required; `*` = required. "Team" = team organizations only (unchanged where the neighbours are).
Ids are prefixed by the sub-domain number (`7-D2`, `11.B-Q3`); `…-Q` / `…-A` rows marked AMBER are defaults taken
while you were away ([D2](decisions.md)) — the final review confirms or changes them.

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Users | `user/` (domain root) | `/users/me`, `/auth/me/context` | 0 new, 3 changed | — | **final (rev 1, confirmed 2026-12-13)**  |
| 2 | Membership invitations | `tenancy/sub-domains/membership/membership-invitation/` | `/tenancy/membership-invitations/{membership_invitation_id}/preview` (+ the invitation email) | 0 new, 1 changed | organizations (slug) | **final (rev 1, confirmed 2026-12-13)** |
| 3 | Trusted devices | `auth/sub-domains/auth-trusted-device/` | `/auth/me/trusted-devices` | 1 new, 0 changed | users | **final (rev 1, confirmed 2026-12-13)** |
| 4 | Two-factor challenge | `auth/sub-domains/auth-mfa/`, `auth/sub-domains/auth-mfa-session/` | `/auth/mfa/challenge`, `/auth/mfa/login`, `/auth/email/login`, `/auth/oauth/{provider}/callback`, `/auth/webauthn/authenticate/verify` | 1 new, 4 changed | users; 3 (a trusted device still skips the step) | **final (rev 1, confirmed 2026-12-13)** |
| 5 | Subscriptions | `billing/sub-domains/subscription/` (+ `src/infrastructure/payment/stripe.client.ts`) | `/billing/subscriptions/{subscription_id}/retry-payment` | 1 new, 0 changed | organizations; Stripe | **final (rev 1, confirmed 2026-12-13)** |
| 6 | Channel connection | `app/sub-domains/channel-connection/` (+ `channel-connection-meta/`) | `/app/social/channel-connections/{provider}/start`, `/{provider}/callback`, `/{provider}/connect-options`, `/{channel_connection_id}/reconnect`, `/{channel_connection_id}/ad-access` | 1 new, 4 changed | channel accounts (scopes); the env schema | **final (rev 1, confirmed 2026-12-13)** (6-D1 on D5, 6-D2–6-D4 on D13, *pending your answer*) |
| 7 | Instagram account settings | `app/sub-domains/instagram-account/instagram-account-settings/` (+ behaviour in `instagram-conversation/instagram-conversation-message/`, `automation/automation-run/`, `instagram-sending/`) | `/app/social/instagram/accounts/{channel_account_id}/settings`, `…/sending-status`, `/app/social/channel-accounts/{channel_account_id}` (+ `pause`, `resume`), `/app/social/instagram/conversations/{instagram_conversation_id}/messages` | 0 new, 6 changed | channel accounts, conversations, automation runs, sending lanes, the organization's time zone | **final (rev 1, confirmed 2026-12-13)** |
| 8 | Instagram conversations | `app/sub-domains/instagram-conversation/` | `/app/social/instagram/conversations/{instagram_conversation_id}/unread`, `…/conversations/counts` | 1 new, 1 changed | channel accounts | **final (rev 1, confirmed 2026-12-13)** |
| 9 | Contact tags | `app/sub-domains/contact/contact-tag/` (+ the list in `contact/`) | `/app/contact-tags` | 1 new, 1 changed | channel accounts, contacts | **final (rev 1, confirmed 2026-12-13)** |
| 10 | Contact bulk deletions | `app/sub-domains/contact/contact-bulk-action/` (+ routes in `contact/`) | `/app/contacts/bulk-deletions` (+ `/{contact_bulk_deletion_id}/restore`) | 1 new, 1 changed | contacts | **final (rev 1, confirmed 2026-12-13)** |
| 11 | Broadcasts | `app/sub-domains/broadcast/` (+ nested `broadcast-recipient/`) | `/app/broadcasts/{broadcast_id}/duplicate`, `/app/broadcasts/{broadcast_id}/recipients` | 2 new, 0 changed | 12 (live automations), contacts, conversations, segments, tracked links | **final (rev 1, confirmed 2026-12-13)** |
| 12 | Automations | `app/sub-domains/automation/` | `/app/automations`, `/app/automations/suggestions` | 1 new, 1 changed | automation runs, conversation messages, channel accounts | **final (rev 1, confirmed 2026-12-13)** |

Domain total: **10 new routes, 22 changed**, nothing removed. No new folder and no new table; eight existing tables
change (one in `auth`, seven in `app`), plus one preview function in `tenancy`.

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth; Redis holds only the expiring two-factor ticket and the existing caches.
- **K2** — backward compatibility: responses only gain fields; every new query or body field on an existing route is
  optional; old invitation links keep working (the app redirects them).
- **K3** — access: each new route needs the permission its neighbours need and is team-only where they are; the active
  organization comes from the signed token, never a path segment.
- **K4** — idempotency: the writes that create or charge are `idempotencyRequired`; the payment retry forwards the key
  to Stripe.
- **K5** — every new user-facing message is a translation key, `en` first, then the other locales; reason codes carry
  no copy.
- **K6** — nothing held is lost: hand-over and quiet hours delay messages, never skip them; a bulk delete erases
  nothing before its grace ends.

## Code layout, tables without routes and connections

### Sub-domains 1–6

**Code layout** — no new folder, no new table; each change sits in an existing folder:

- 1 — `user/` domain root: constants, DTO, migration, seed; OpenAPI `tooling/openapi/response-map/schemas/auth-user.ts`.
- 2 — `membership-invitation/` folder root: the event handler (email), repository, types, serializer; the route in
  `membership/membership.routes.ts`; one migration (the preview resolver).
- 3 — `auth-trusted-device/` folder root: the service; route in `auth/auth.routes.ts`, handler in
  `auth/handlers/auth-trusted-device.handlers.ts`, reason in `auth/shared/audit-login.util.ts`.
- 4 — `auth-mfa-session/` (ticket store) and `auth-mfa/` (service, recovery-code read); cookie helpers in
  `auth/auth.http.util.ts`; DTO in `auth/auth.dto.ts`; handlers `auth/handlers/auth-{mfa,email-login,oauth,webauthn}`;
  `auth/shared/complete-first-factor-auth.ts` unchanged; the catalog's access classifier in
  `tooling/openapi/route-catalog/`.
- 5 — `subscription/` folder root (port, Stripe provider, service, controller, routes) +
  `src/infrastructure/payment/stripe.client.ts`.
- 6 — `channel-connection/` folder root and `channel-connection-meta/`; `channel-account/` repository through the
  connection's account port; `src/shared/config/env-schema.ts`, `.env.example`.

**Tables without routes**: none added or changed. Cross-sub-domain writes: 6 removes `ads_read` from
`app.channel_accounts.scopes` through the account port (the `channel-account` sub-domain's own table, as disconnect
writes it). Redis only: 4's ticket `mfa:session:<token>` gains `expires_at`.

**Connections**

```text
1) WHO POINTS AT WHOM                      A ──► B = a column on A points at B
   tenancy.membership_invitations ──► tenancy.memberships ──► tenancy.organizations (slug read by 2's preview)
   auth.trusted_devices ──► auth.users (3)          auth.auth_methods · auth.mfa_recovery_codes ──► auth.users (4 reads)
   app.channel_accounts ──► app.channel_connections (6: scopes — own list, or null = the connection's)

2) WHAT ONE ACTION SETS OFF (same request unless marked worker)
   invite created / resent (2) ──────► invitation email linking /invite/{id}?token=            [worker]
   first factor, 2FA due (4) ────────► ticket in Redis · mfa_challenge cookie set
   challenge read (4) ───────────────► ticket read, not spent · methods read
   2FA finished (4) ─────────────────► session cookie · mfa_challenge cleared
   revoke all trusted devices (3) ───► every live device revoked · trusted_device cookie cleared · audit
   retry payment (5) ────────────────► Stripe invoice read + pay · audit
                                         └► Stripe's subscription event → PAST_DUE/UNPAID → ACTIVE  [existing webhook]
   start / reconnect with_ads (6) ───► login with the ads configuration → callback stores ads_read
   give ads access back (6) ─────────► Meta permission revoke · scopes cleared (connection + accounts)
                                       · ad-list cache generation bumped · audit
   Meta settings read (6) ───────────► return page built from FRONTEND_URL; three settings = configured
```

### Sub-domains 7–12

Code layout: no new folder and no new table. Sub-domain 7's switches live in `instagram-account-settings/`, and the
behaviour they switch lives in the team reply (`instagram-conversation-message/`), the run engine
(`automation-run/`) and the slow lane (`instagram-sending/`). Sub-domain 9's create goes in `contact-tag/`, while
the list stays in `contact/`. Sub-domain 10's restore sits beside the bulk delete in `contact/contact.routes.ts`,
and its row logic lives in `contact-bulk-action/`. Sub-domain 11's copy is at the `broadcast/` folder root and its
report is in `broadcast-recipient/`. Sub-domain 12's counts stay in `automation/` (`automation-count.*`).

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 7 | `app.automation_runs` (+ cancel reason `hand_over`) | `automation/automation-run/` | the run engine; the team reply through the run service (7-D2) |
| 7 | `app.instagram_send_lanes` (+ wait reason `quiet_hours`) | `instagram-sending/` (folder root) | the slow lane's pick; the idle-lane wake |
| 12 | `app.automation_counts` (+ `followers_gained`, `messages_sent`) | `automation/` (folder root) | the run engine (follow check); the conversation-message save (sent DM) |

```text
1) WHO POINTS AT WHOM
   app.instagram_account_settings.channel_account_id ──► app.channel_accounts (one row per account)
   slow-lane quiet-hours read ──(join)──► app.instagram_account_settings + tenancy.organizations.timezone
   app.contact_tags (organization, channel_account, lower(name)) ◄──(spelling)── app.contacts.tags
   app.broadcast_recipients (organization, contact_id) ──► app.contacts ; ──► app.instagram_conversations (per contact)
   app.tracked_links (broadcast_id, contact_id, first_clicked_at) ──(fill + click)──► app.broadcast_recipients.tapped_at
   app.automation_counts (organization, automation, slot) ──► app.automations

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   team reply, hand-over on (7) ──► take (as today) → the contact's open runs cancelled `hand_over`
   team reply, hand-over off (7) ─► message + times only; no take, runs go on
   settings PATCH quiet hours (7) ► after commit: the account's lanes woken
   slow-lane turn (7) ────────────► in 22:00–08:00 with the switch on → only expiring replies, else sleep to 08:00 `quiet_hours`   [worker]
   idle-lane wake (7) ────────────► a `quiet_hours` lane due at 08:00 is woken                                             [worker]
   unread (8) ────────────────────► unread_count ≥ 1, updated_at → the changes feed; nothing to Meta
   create tag (9) ────────────────► row + audit; listed at once with 0
   bulk delete (10) ──────────────► row with `cbac_` id; first piece 10 s later                                        [worker]
   restore (10) ──────────────────► row `cancelled` inside the window; the piece then stops                             [worker]
   duplicate broadcast (11.A) ────► new draft + audit
   broadcast button tap (11.B) ───► broadcast `taps` +1 (today) + recipient `tapped_at` once                            [worker]
   broadcast link click (11.B) ───► link counted (today) + recipient `tapped_at` once
   follow check `following` after an ask (12) ► `followers_gained` +1                                                   [worker]
   automation DM saved as sent (12) ► `dms_sent` day count (today) + `messages_sent` +1                                  [worker]
```

---

## 1. Users — final (rev 1, confirmed 2026-12-13)

Code: the **`user` domain root** — `src/domains/user/` (the user is the domain's main record at its root; its
sub-domains `user-settings/`, `user-notification-preferences/`, `user-data-export/`, `user-bug-report/` do not change).

1.1 Decisions · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes ·
1.12 Nested sub-domains.

Onboarding's "what do you want first" answer (B3). Today `auth.users.goal` is `varchar(20)` with the CHECK
`chk_users_goal` over `USER_GOALS` = `capture_leads` · `drive_sales` · `grow_community` (`user.constants.ts:30`,
`user.schema.ts:46,96-102`, migration `20261124221623_auth_users_onboarding_fields.sql`); `PATCH /users/me` takes it
(`user.dto.ts:64-68`), `GET /users/me` and `GET /auth/me/context` answer it (`user.serializer.ts:35`). Design sources:
`BRIEF.md:23-25`, D7 (*pending your answer*). Checked against be-api-contract-guard, be-sql-design-guard,
be-db-migration-maintainer, be-seed-maintainer. Route numbers run 1-R1–1-R3.

### 1.1 Decisions

| # | Decision |
| --- | --- |
| 1-D1 | **New values** (B3). `goal` = `comments` · `email` · `sell` · `support`, or `null` (skipped). `USER_GOALS` (`user.constants.ts:30`) stays the one list behind the CHECK, the DTO enum, the faker and the OpenAPI enum. Today `capture_leads` · `drive_sales` · `grow_community`; after, any old value is a `400` on `body.goal`. |
| 1-D2 | **Stored answers mapped, not cleared** (D7, *pending your answer*). One migration: drop `chk_users_goal`; `capture_leads → email`, `drive_sales → sell`, `grow_community → comments` (rows with `null` untouched); add the new `chk_users_goal` `NOT VALID`, then `VALIDATE`. It runs as the migrator (BYPASSRLS), so the owner-only FORCE RLS on `auth.users` hides no row; `updated_at` is left as it is (a data move, not the person's edit; no trigger moves it). Today n/a. Other option: set every stored goal to `null` (the person answers again). |
| 1-D3 | **Column unchanged**: `varchar(20)` (the longest new value has 8 characters), nullable, no default, no index (read by key). Today the same. |
| 1-D4 | **Readers follow with no code of their own**: `GET /users/me` and `GET /auth/me/context` pass `goal` through; the OpenAPI enum, description and example (`tooling/openapi/response-map/schemas/auth-user.ts:25-31,53`) and the DTO `describe` (`user.dto.ts:68`) move to the new list. No read cache holds the user (none exists). |

### 1.2 Open questions

| # | Point |
| --- | --- |
| 1-A1 | AMBER — D7 (*pending your answer*): map the three old values as 1-D2. Other option: reset to `null`. |

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `auth.users` (CHANGED) | the person | `goal` in the new four or `null` (`chk_users_goal`); stored old values mapped once (1-D2) |

```text
auth.users (goal)  — no relation changes
```

**PostgreSQL design** (standard columns unchanged; the owner-only FORCE RLS policy unchanged; user-owned, no organization)

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `goal` | `varchar(20)` | yes | | `chk_users_goal`: `goal IN ('comments','email','sell','support')` — was the three old values |

### 1.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| signed in (own profile, no organization code) | 1-R1, 1-R2, 1-R3 (unchanged gate) | everyone signed in |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1` |
| Auth | `Authorization: Bearer <access token>`; both organization types (unchanged) |
| Writes | `PATCH` takes no `X-Idempotency-Key` (unchanged) |
| Success | `200` with `{ data, meta }` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400` (`errors[].field` = `body.goal`), `401`, `429` |

### 1.6 Objects returned

**User** (1-R1, 1-R2; and `user` inside the auth context of 1-R3) — today's fields; **`goal`** answers `comments` ·
`email` · `sell` · `support` · `null`. No field added or removed.

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1-R1 | PATCH | `/users/me` | Change my profile — **new `goal` values** | signed in | |
| 1-R2 | GET | `/users/me` | My profile — **answers the new values** | signed in | |
| 1-R3 | GET | `/auth/me/context` | Sign-in context — **its `user.goal` answers the new values** | signed in | |

### 1.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 1-R1 | — | optional `goal` (`comments` · `email` · `sell` · `support` · `null`); every other field unchanged | User |
| 1-R2, 1-R3 | — | — | User · auth context (shape unchanged) |

### 1.9 Errors

| # | Route | Status · reason | When |
| --- | --- | --- | --- |
| 1-E1 | 1-R1 | `400` · `body.goal` | a value outside the four — `capture_leads`, `drive_sales`, `grow_community` included |

Every other error as today.

### 1.10 Rules worth knowing

- The code and the migration ship in one deploy; for the few seconds of a rolling deploy an old instance writing an
  old value meets the new CHECK and answers `422 errors:databaseCheckViolation` — no wrong value is ever stored.
- A client still sending an old value gets a `400` after the deploy, so magnozy-fe's launch build sends the new four.

### 1.11 Code changes

| # | Change |
| --- | --- |
| 1-C1 | 1-D1, 1-D4: `USER_GOALS` and its TSDoc (`user.constants.ts:23-33`); the `UserGoal` comment (`user.types.ts:39`); the DTO `describe` (`user.dto.ts:68`); the OpenAPI enum, description and example (`auth-user.ts:25-31,53`); the `PATCH /users/me` route description names the values (`user.routes.ts:225`) |
| 1-C2 | 1-D2, 1-D3: migration `<timestamp>_auth_users_goal_values.sql` (drop the CHECK → map → add `NOT VALID` → `VALIDATE`); the Drizzle CHECK already follows `USER_GOALS` (`user.schema.ts:96-102`) |
| 1-C3 | Seed: `user.seed.ts:105` `capture_leads` → `email`; the faker and the bulk seed follow `USER_GOALS` |
| 1-C4 | Tests: `user-profile-organization-chooser.integration.test.ts:79-124` (each new value and `null` saved and read back by 1-R2 and 1-R3; `capture_leads` → `400 body.goal`), `user.serializer.unit.test.ts:16,33`, a migration check that each old value maps (be-db-migration-maintainer); `user.overview.md` |

### 1.12 Nested sub-domains

None — the change sits at the domain root; no sub-domain of `user` changes.

---

## 2. Membership invitations — final (rev 1, confirmed 2026-12-13)

Code: the **`membership-invitation` nested sub-domain** of `membership` —
`tenancy/sub-domains/membership/membership-invitation/` (folder root; its routes are registered in
`membership/membership.routes.ts`, its email in `events/membership-invitation.event-handlers.ts`).

2.1 Decisions · 2.2 Open questions · 2.3 Tables and relations · 2.4 Permissions · 2.5 Common to every route ·
2.6 Objects returned · 2.7 Routes · 2.8 Request details · 2.9 Errors · 2.10 Rules worth knowing · 2.11 Code changes ·
2.12 Nested sub-domains.

The emailed invitation and the invitation page's preview. Today the email links to
`<FRONTEND_URL>/accept-invite/<id>?token=<token>` (`membership-invitation.event-handlers.ts:26-32`), and the preview —
read through the SECURITY DEFINER resolver `tenancy.resolve_membership_invitation_preview` (migration
`20261124091500_tenancy_membership_invitation_preview.sql`) — answers `organization: { name, logo_color }`
(`membership-invitation.serializer.ts:97-112`). Design sources: `BRIEF.md:21-22` (B2), `BRIEF.md:69-70` (B14).
Checked against be-api-contract-guard, be-rls-tenant-isolation-guard, be-db-migration-maintainer, be-workers-events.
Route numbers run 2-R1.

### 2.1 Decisions

| # | Decision |
| --- | --- |
| 2-D1 | **Email link** (B2): `<FRONTEND_URL or DEFAULT_FRONTEND_URL>/invite/<invitation_public_id>?token=<token>`; today `/accept-invite/…`. Id and token unchanged, built where it is today (the event handler, for create and resend alike) — no new constant. Emails already sent keep the old path; the app redirects it (`BRIEF.md:22`). |
| 2-D2 | **The preview names the slug** (B14): `organization` gains `slug` — the organization's slug, `null` for a personal organization (which can never invite, so in practice always set). Today `organization: { name, logo_color }`. Additive. |
| 2-D3 | **One resolver change**: `tenancy.resolve_membership_invitation_preview` gains the output column `organization_slug`. Postgres refuses a new output column on `CREATE OR REPLACE`, so the migration runs `DROP FUNCTION` + `CREATE FUNCTION` + the same `REVOKE … FROM PUBLIC` / `GRANT … TO magnozy_be_app, magnozy_be_maintenance`, in one transaction. Same token-hash match, same four states, same `organization_row.deleted_at IS NULL` filter. No table, index or policy change. Other option: a second resolver for the slug (two calls per preview). |

### 2.2 Open questions

None — B2 and B14 need no choice.

### 2.3 Tables and relations

No table changes — the resolver reads one more existing column.

```text
tenancy.membership_invitations ──> tenancy.memberships ──┬──> tenancy.organizations   name, logo_color, + slug (2-D2)
                                                         └──> tenancy.roles           role_name
```

**PostgreSQL design**: the function's new output column `organization_slug text` (`tenancy.organizations.slug`,
`varchar(100)`, nullable — unchanged). RLS unchanged: the caller holds no organization context; the SECURITY DEFINER
resolver answers only when the SHA-256 of the emailed token matches.

### 2.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| public — the emailed token is the credential (optional bearer for `email_matches`) | 2-R1 (unchanged) | anyone holding the link |

The email itself is sent by invite create (`membership:create`) and resend (`membership:update`) — gates unchanged.

### 2.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/tenancy` |
| Auth | none required; an optional bearer is read (unchanged) |
| Writes | none — the preview is a read sent as `POST` so the token stays out of URLs; no `X-Idempotency-Key` (unchanged) |
| Success | `200` with `{ data, meta }`; 30 a minute per IP (unchanged) |

### 2.6 Objects returned

**Membership invitation preview** (2-R1; CHANGED): `state`, `organization` `{ name, logo_color, **slug** }`,
`role_name`, `inviter_first_name`, `expires_at`, `signed_in`, `email_matches`.

### 2.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 2-R1 | POST | `/membership-invitations/{membership_invitation_id}/preview` | The invitation page's read — **`organization.slug`** | public (emailed token) | — (a read) |

### 2.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 2-R1 | — | `token*` (unchanged) | Membership invitation preview |

### 2.9 Errors

Unchanged — no new reason: `400` on `token` or the path id, `404` for an unknown id, a wrong token or a deleted
organization, `429` over the rate.

### 2.10 Rules worth knowing

- The invite link lives in one place (the event handler); the frontend's `/invite/:invitation_id` page is the target
  and keeps redirecting `/accept-invite/…`.
- The slug is shown before joining only to whoever holds the token — the same people who see the name today.

### 2.11 Code changes

| # | Change |
| --- | --- |
| 2-C1 | 2-D1: the link and its comment (`membership-invitation.event-handlers.ts:26-32`); the unit test (`__tests__/unit/events/membership-invitation.event-handlers.unit.test.ts:84-86`); the sample URL of `invitation.template.unit.test.ts:12,53`; worker-changes row WC-1 |
| 2-C2 | 2-D2, 2-D3: migration `<timestamp>_tenancy_membership_invitation_preview_slug.sql`; the repository's select (`membership-invitation.repository.ts:217-222`); `MembershipInvitationPreviewRow.organization_slug` and the output type (`membership-invitation.types.ts:107-131`); the serializer; the route description (`membership.routes.ts:291`); OpenAPI (`tooling/openapi/response-map/schemas/tenancy.ts`, `route-examples.json`) |
| 2-C3 | Tests: `membership-invite-preview.integration.test.ts` (the slug equals the organization's; every other field unchanged; a wrong token still `404`); `membership-invitation.overview.md` |

### 2.12 Nested sub-domains

None — `membership-invitation/` is itself a nested sub-domain of `membership`; it has none of its own.

---

## 3. Trusted devices — final (rev 1, confirmed 2026-12-13)

Code: the **`auth-trusted-device` sub-domain** — `auth/sub-domains/auth-trusted-device/` (folder root); the route is
registered in `auth/auth.routes.ts`, its handler in `auth/handlers/auth-trusted-device.handlers.ts`.

3.1 Decisions · 3.2 Open questions · 3.3 Tables and relations · 3.4 Permissions · 3.5 Common to every route ·
3.6 Objects returned · 3.7 Routes · 3.8 Request details · 3.9 Errors · 3.10 Rules worth knowing · 3.11 Code changes ·
3.12 Nested sub-domains.

"Trust this device for 30 days" and its Settings › Security list. Today a person lists their live trusted devices and
revokes one at a time behind a strong step-up (`auth.routes.ts:759-792`); "sign out everywhere else"
(`DELETE /auth/me/sessions`) also ends every trusted device but this browser's (`auth-session.handlers.ts:204-231`).
`TrustedDeviceService.revokeAllForUser` already ends all of a person's rows, optionally keeping one
(`auth-trusted-device.service.ts:112-127`). Design sources: `BRIEF.md:67-68` (B13), D24. Checked against
be-api-contract-guard, be-rls-tenant-isolation-guard. Route numbers run 3-R1.

### 3.1 Decisions

| # | Decision |
| --- | --- |
| 3-D1 | **Revoke all** (B13, D24): `DELETE /auth/me/trusted-devices` ends every live trusted device of the caller, **this browser's included** — one `UPDATE … SET revoked_at = now()` through `revokeAllForUser` with no `keepToken`, wrapped by a thin `revokeAll({ userPublicId })` that resolves the person first, as `revokeOne` does (`:174-195`). Today only one by id, or all but this browser's via "sign out everywhere else". |
| 3-D2 | **Same guard as a single revoke** (D24): `requireStrongRecentStepUpPreHandler` (the 2FA code, a settled passkey, or the email code for a person without settled 2FA, on this session, within 10 minutes), `STRICT_AUTHED_RATE_LIMIT`, `planGate` open `IDENTITY` — the config of `auth.routes.ts:776-783`. |
| 3-D3 | **Cookie and audit**: the answer clears this browser's `trusted_device` cookie when it sent one; one `auth.trusted_device.revoke` audit row with every ended id and the new reason `revoked_all_by_user` (added to `TrustedDeviceRevokeReason`, `audit-login.util.ts:185-190`); none when nothing was live (the helper skips an empty list, `:213`). |
| 3-D4 | **Sessions stay** (TD5): every browser stays signed in; its next sign-in asks for the 2FA code. |

### 3.2 Open questions

| # | Point |
| --- | --- |
| 3-A1 | AMBER — no security email, like the single revoke. Other option: the account-security notice "sign out everywhere else" sends (`ACCOUNT_SECURITY_NOTICE`). |
| 3-A2 | AMBER — `204` also when nothing was live (a repeat is safe), unlike the single revoke's `404` for an unknown id. |

### 3.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `auth.trusted_devices` (unchanged) | one trusted browser of a person | `revoked_at` ends a row; no soft delete |

No column, index or policy change: the live-row partial index (`WHERE revoked_at IS NULL`) serves the update; RLS is
the user-owner policy, entered with `PRINCIPAL_SCOPE.VERIFIED({ userPublicId })`. User-owned — no organization, no branch.

### 3.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| signed in + strong recent step-up (own devices only; no organization code) | 3-R1 | everyone signed in |

### 3.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth` |
| Auth | `Authorization: Bearer <access token>`; both organization types |
| Writes | `DELETE` — no `X-Idempotency-Key` (like every `DELETE`) |
| Success | `204`, no body |

### 3.6 Objects returned

None — `204`. `GET /auth/me/trusted-devices` (unchanged) then answers `[]`.

### 3.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 3-R1 | DELETE | `/me/trusted-devices` | Revoke every trusted device, this browser's included **(new)** | signed in + strong step-up | |

### 3.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 3-R1 | — | — | 204 (+ `trusted_device` cookie cleared when sent) |

### 3.9 Errors

| # | Route | Status · reason | When |
| --- | --- | --- | --- |
| 3-E1 | 3-R1 | `401` | no, expired or revoked access token |
| 3-E2 | 3-R1 | `403` · `errors:strongStepUpRequired` | no strong step-up on this session in the last 10 minutes — nothing revoked |
| 3-E3 | 3-R1 | `429` | over the strict authed rate |

No `400` (no path, query or body) and no `404` (3-A2).

### 3.10 Rules worth knowing

- The route sits under `/auth/me` because the `trusted_device` cookie's path is `/api/v1/auth`
  (`csrf-and-session-cookies.md:52-68`): only there can the answer clear it.
- After it, this person's next sign-in on any browser goes through the two-factor challenge (sub-domain 4).

### 3.11 Code changes

| # | Change |
| --- | --- |
| 3-C1 | 3-D1–3-D4: `revokeAll` in `TrustedDeviceService`; `revokeAllTrustedDevices` in `auth-trusted-device.handlers.ts` (clear cookie, audit); the route in `auth.routes.ts` (pre-handler, rate limit, plan gate, schema summary / description / tags `Trusted Device`); `revoked_all_by_user` in `TrustedDeviceRevokeReason` |
| 3-C2 | Docs: `auth-trusted-device.overview.md`, `docs/reference/security/audit-logs.md` (the reason), `csrf-and-session-cookies.md` (who clears the cookie); route catalog, `route-success-statuses.json` (204), OpenAPI `en` + `es` |
| 3-C3 | Tests: integration (two devices + this browser's → all revoked, list `[]`, cookie cleared, one audit row; without the step-up → `403` and nothing revoked; nothing live → `204`, no audit row; another person's devices untouched); the `test:rls-role` lane |

### 3.12 Nested sub-domains

None.

---

## 4. Two-factor challenge — final (rev 1, confirmed 2026-12-13)

Code: the **`auth-mfa` and `auth-mfa-session` sub-domains** — `auth/sub-domains/auth-mfa/`,
`auth/sub-domains/auth-mfa-session/` (the ticket store), with the shared first-factor gate
`auth/shared/complete-first-factor-auth.ts`, the cookie helpers in `auth/auth.http.util.ts` and the handlers in
`auth/handlers/` (`auth-mfa`, `auth-email-login`, `auth-oauth`, `auth-webauthn`).

4.1 Decisions · 4.2 Open questions · 4.3 Tables and relations · 4.4 Permissions · 4.5 Common to every route ·
4.6 Objects returned · 4.7 Routes · 4.8 Request details · 4.9 Errors · 4.10 Rules worth knowing · 4.11 Code changes ·
4.12 Nested sub-domains.

The pending 2FA step of a sign-in. Today the first factor (email code, OAuth, passkey) answers
`{ mfa_required, mfa_session_token }` in the JSON body only (`complete-first-factor-auth.ts:80-88`); the ticket is
`mfa:session:<token>` → `{ user_public_id }` in Redis for 300 s, read with `GETDEL` by `POST /auth/mfa/login`, so the
first submission spends it right or wrong (`auth-mfa-session.ts:29-76`, `auth-mfa.service.ts:235-239`). A page reload
loses it. Design sources: `BRIEF.md:78-80` (B16), D14. Checked against be-api-contract-guard,
`docs/reference/security/csrf-and-session-cookies.md`. Route numbers run 4-R1–4-R5.

### 4.1 Decisions

| # | Decision |
| --- | --- |
| 4-D1 | **The cookie** (B16, D14): when `completeFirstFactorAuth` answers `mfa_required`, the three handlers (`auth-email-login.handlers.ts:64`, `auth-oauth.handlers.ts:131`, `auth-webauthn.handlers.ts:213`) also set `mfa_challenge` = the same ticket token: httpOnly; `Secure` per `COOKIE_SECURE`; `SameSite=Strict` (4-A1); `Path=/api/v1/auth/mfa` (the challenge read and the 2FA sign-in, nothing else); `Max-Age` = `MFA_SESSION_TTL_SECONDS` (300). The body keeps `mfa_session_token` (D14: the body flow is unchanged). Today no cookie. |
| 4-D2 | **The ticket records its end**: `mfa:session:<token>` stores `{ user_public_id, expires_at }`. A ticket minted before the release (no `expires_at`) answers from the key's remaining time. TTL, single use and `401 mfa_session_invalid` unchanged. |
| 4-D3 | **Read without spending** — `GET /auth/mfa/challenge`: the cookie → a plain `GET` of the ticket (never `GETDEL`) → the person's methods under their verified scope → `{ methods, expires_at }`. No cookie, or an unknown, spent or expired ticket → `404 mfa_challenge_not_found` and the cookie cleared (4-A4). Today no such route. |
| 4-D4 | **Methods** (4-A3): `totp` when the person has a live `MFA_TOTP` method (`auth-method.repository.ts:71-86`), `recovery_code` when they hold an unused recovery code — exactly what `POST /auth/mfa/login` takes (`auth.dto.ts:166-178`). No passkey: here a passkey is a first factor and the 2FA step takes none. `[]` only for a person in an organization requiring 2FA who has none (their `POST /auth/mfa/login` already answers `401 errors:mfaNotEnabled`). |
| 4-D5 | **Finishing after a reload** (4-A2): `POST /auth/mfa/login` takes the ticket from the body or, when the body omits `mfa_session_token`, from the cookie (the body wins when both). Without it a reloaded page could read the challenge but never finish (the token is httpOnly). The field turns optional — non-breaking. A success clears the cookie; captcha, the lockout and single use unchanged. Today `mfa_session_token` is required. Other option: body only — the frontend then keeps the token in its own storage. |

### 4.2 Open questions

| # | Point |
| --- | --- |
| 4-A1 | AMBER — `SameSite=Strict` (D14), except `none` when `COOKIE_SAMESITE=none`: a cross-site browser never stores a Strict (or Lax) cookie set on a `fetch` answer — the `trusted_device` / `oauth_nonce` rule (`auth.http.util.ts`). Other option: Strict always (2FA reload never works on a cross-site deployment). |
| 4-A2 | AMBER — the cookie fallback on `POST /auth/mfa/login` (4-D5). |
| 4-A3 | AMBER — methods are `totp` and `recovery_code` only (4-D4). |
| 4-A4 | AMBER — `404` with reason `mfa_challenge_not_found`, and the stale cookie cleared. |

### 4.3 Tables and relations

None — no table changes. Redis only: the ticket `mfa:session:<token>` gains `expires_at` (4-D2). The methods are read
from `auth.auth_methods` and `auth.mfa_recovery_codes` (FORCE RLS, user-owner policy) under
`PRINCIPAL_SCOPE.VERIFIED({ userPublicId })`, as the 2FA sign-in reads them.

### 4.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| the `mfa_challenge` cookie (catalog `TOKEN: mfa-challenge-cookie`, like `/refresh`'s `TOKEN: session-cookie`) | 4-R1 | the browser that passed the first factor |
| public (unchanged) | 4-R2–4-R5 | — |

### 4.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth` |
| Auth | no bearer — sign-in routes; 4-R2 and 4-R5 keep `X-Captcha-Token` |
| Writes | no `X-Idempotency-Key` (sign-in routes, unchanged) |
| Success | `200` with `{ data, meta }`; `STRICT_PUBLIC_RATE_LIMIT` on 4-R1 |
| Cookies | 4-R2–4-R4 set `mfa_challenge` with `mfa_required`; 4-R5 clears it on success; 4-R1 clears a stale one |

### 4.6 Objects returned

**MFA challenge** (4-R1; NEW): `methods` (`totp` · `recovery_code`, in that order), `expires_at` (ISO 8601).

**MFA required** (4-R2–4-R4; body unchanged — `mfa_required`, `mfa_session_token`) + `Set-Cookie: mfa_challenge`.

### 4.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 4-R1 | GET | `/mfa/challenge` | Read the pending 2FA step **(new)** | the `mfa_challenge` cookie | |
| 4-R2 | POST | `/email/login` | Email-code sign-in — **sets `mfa_challenge` when 2FA is due** | public | — (unchanged) |
| 4-R3 | GET | `/oauth/{provider}/callback` | OAuth sign-in — **same** | public (nonce cookie) | |
| 4-R4 | POST | `/webauthn/authenticate/verify` | Passkey sign-in — **same** | public | — (unchanged) |
| 4-R5 | POST | `/mfa/login` | Finish 2FA — **ticket from the cookie when the body has none; clears it** | public | — (unchanged) |

### 4.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 4-R1 | — | — | MFA challenge |
| 4-R2–4-R4 | unchanged | unchanged | unchanged (+ cookie when `mfa_required`) |
| 4-R5 | — | `mfa_session_token` now optional (else the cookie); `totp_code` or `recovery_code`; `trust_device` | unchanged (+ cookie cleared) |

### 4.9 Errors

| # | Route | Status · reason | When |
| --- | --- | --- | --- |
| 4-E1 | 4-R1 | `404` · `mfa_challenge_not_found` | no cookie, or its ticket is unknown, spent or expired |
| 4-E2 | 4-R1 | `429` | over the strict public rate |
| 4-E3 | 4-R5 | `401` · `mfa_session_invalid` | neither the body nor the cookie carries a live ticket (as today) |

Every other error of 4-R2–4-R5 unchanged.

### 4.10 Rules worth knowing

- Reading never extends the ticket: the 5 minutes stand, and a wrong code still spends it — the next read is a `404`
  and the screen restarts sign-in.
- Two tabs signing in: the cookie holds the latest ticket.
- A trusted device (sub-domain 3) still skips the step; after "revoke all" every browser meets it again.

### 4.11 Code changes

| # | Change |
| --- | --- |
| 4-C1 | 4-D1: `MFA_CHALLENGE_COOKIE_NAME`, `getMfaChallengeCookieOptions` (4-A1), set / read / clear in `auth.http.util.ts` beside the trusted-device helpers; the three handlers set it on `mfa_required` |
| 4-C2 | 4-D2–4-D4: `auth-mfa-session.ts` — `expires_at` in the payload, `readMfaSession` (`GET`, no delete); `MfaService.readChallenge` (TOTP via `listMfaMethodsByUserId`, a new unused-recovery-code check in `auth-mfa-recovery-code.repository.ts`); handler, route (rate limit, schema summary / description / tags `MFA`), serializer |
| 4-C3 | 4-D5: `MfaLoginVerifyDto.mfa_session_token` optional; `verifyLoginMfa` falls back to the cookie; cleared on success; the route description (`auth.routes.ts:209`) |
| 4-C4 | i18n `errors:mfaChallengeNotFound` (`en`, then `es`); `response-codes.md` reason; the catalog's access classifier (`tooling/openapi/route-catalog/access-classifier.ts`) → `TOKEN: mfa-challenge-cookie`; route catalog, success statuses, OpenAPI; docs `csrf-and-session-cookies.md` (a `mfa_challenge` table), `frontend-auth-guide.md` (an entry-flow change — be-api-contract-guard sync item 7), `src/FLOWS.md`, `auth-mfa-session.overview.md` |
| 4-C5 | Tests: unit (cookie options per `COOKIE_SAMESITE`; old and new payloads); integration (each first factor sets the cookie with its attributes; 4-R1 answers methods + `expires_at` and the sign-in still completes — with the body token and with the cookie alone; no cookie → `404`; a spent ticket → `404` + cleared); the route in the auth-enforcement security suite as cookie-guarded |

### 4.12 Nested sub-domains

None — both folders are sub-domains of `auth` with no nested sub-domain.

---

## 5. Subscriptions — final (rev 1, confirmed 2026-12-13)

Code: the **`subscription` sub-domain** — `billing/sub-domains/subscription/` (folder root), with the Stripe adapter
`subscription/stripe-payment-provider.ts` and the client `src/infrastructure/payment/stripe.client.ts`.

5.1 Decisions · 5.2 Open questions · 5.3 Tables and relations · 5.4 Permissions · 5.5 Common to every route ·
5.6 Objects returned · 5.7 Routes · 5.8 Request details · 5.9 Errors · 5.10 Rules worth knowing · 5.11 Code changes ·
5.12 Nested sub-domains.

Billing's "Retry payment". Today there is no way to charge a failed invoice again: the Stripe client has no invoice
read or pay (`stripe.client.ts` — invoices are only listed, `:760`), the webhook handles no `invoice.*` event, and a
subscription becomes `PAST_DUE` / `UNPAID` only from Stripe's `customer.subscription.*` events. Neighbour writes
(cancel, resume, change-plan) are `idempotencyRequired`, team-only, `subscription:manage`, and forward the key to
Stripe as `buildStripeIdempotencyKey({ operation, organizationPublicId, clientKey })` (`subscription.service.ts:124`,
`:1848-1920`). Design sources: `BRIEF.md:41-44` (B7), `BRIEF.md:130-131`, D21. Checked against be-api-contract-guard,
be-idempotency-guard, be-contract-test-maintainer. Route numbers run 5-R1.

### 5.1 Decisions

| # | Decision |
| --- | --- |
| 5-D1 | **The route** (B7, D21): `POST /billing/subscriptions/{subscription_id}/retry-payment`, no body; `idempotencyRequired: true`; `requireOrganizationPermission(SUBSCRIPTION_MANAGE)`; `planGate` open `PAYING` (a read-only organization can still pay); team only — `assertTeamOrganization({ capability: 'BILLING' })` before the lookup, as resume does. Today no such route. |
| 5-D2 | **Allowed states** (D21): local status `PAST_DUE` or `UNPAID`; any other (`ACTIVE`, `TRIALING`, `INCOMPLETE`, terminal) → `409 subscription_not_past_due`. |
| 5-D3 | **Which invoice** (5-A1): the Stripe subscription's `latest_invoice` — paid when it is `open` (or `uncollectible`, which Stripe also pays); already `paid` → answer `paid` with its id, nothing charged; none, `draft` or `void`, or no Stripe subscription → `409 no_open_invoice`. Stripe's invoice pay with no `payment_method`, so the default card is charged; the client key forwarded as `invoice-pay:<organization>:<key>`. Two Stripe calls, outside any database context. |
| 5-D4 | **Outcomes, not errors** (5-A2, 5-A3, 5-A4): paid → `paid`; a card refusal (`StripeCardError`, or no card on file) → `200 failed` with `failure_message` — our translated text keyed by Stripe's decline code, a generic one otherwise (Stripe's own English text never reaches the client); Stripe asking for authentication → `requires_action` with `next_action_url` = the invoice's `hosted_invoice_url`. Today a declined card on a plan change is `422 payment_declined` (`stripe-payment-provider.ts:45-48`); the retry is different because a decline is the answer the screen shows. |
| 5-D5 | **Status left to Stripe** (sec-B4): the route writes nothing locally; Stripe's next `customer.subscription.updated` moves `PAST_DUE` / `UNPAID` → `ACTIVE` through the existing webhook. Audit `billing.subscription.retry_payment` (subscription id, `invoice_id`, outcome) like cancel and resume. |

### 5.2 Open questions

| # | Point |
| --- | --- |
| 5-A1 | AMBER — the latest invoice (open or uncollectible); an already-paid one answers `paid`; else `409 no_open_invoice`. |
| 5-A2 | AMBER — a decline is `200 failed` with our translated `failure_message` (not Stripe's text, not `422 payment_declined`). |
| 5-A3 | AMBER — no card on file is also `failed` ("add a card"). Other option: `409 default_card_missing`. |
| 5-A4 | AMBER — 3-D Secure detection is Stripe's error code `invoice_payment_intent_requires_action` — *unverified* against API `2026-05-27.dahlia`; kickoff confirms it with Context7 and a contract fixture. |

### 5.3 Tables and relations

None — no table changes; the invoice lives only in Stripe (as `GET /billing/invoices` reads it).

### 5.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `subscription:manage` | 5-R1 | unchanged (as change-plan, cancel, resume) |

### 5.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/billing` |
| Auth | `Authorization: Bearer`; team organizations only (personal → `422`) |
| Writes | `X-Idempotency-Key` required; forwarded to Stripe prefixed per organization |
| Success | `200` with `{ data, meta }` — for `paid`, `failed` and `requires_action` alike |

### 5.6 Objects returned

**Payment retry** (5-R1; NEW): `status` (`paid` · `failed` · `requires_action`), `invoice_id` (Stripe's `in_…`, as
`GET /billing/invoices` shows it), `next_action_url` (Stripe's hosted invoice page when `requires_action`, else
`null`), `failure_message` (only when `failed`).

### 5.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 5-R1 | POST | `/subscriptions/{subscription_id}/retry-payment` | Charge the open past-due invoice again **(new)** | `subscription:manage` | req |

### 5.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 5-R1 | — | none (absent or `{}`; strict) | Payment retry |

### 5.9 Errors

| # | Route | Status · reason | When |
| --- | --- | --- | --- |
| 5-E1 | 5-R1 | `400` · `params.subscription_id` / `body` | a bad id shape, or any body field |
| 5-E2 | 5-R1 | `403` | without `subscription:manage` |
| 5-E3 | 5-R1 | `404` | the subscription is not this organization's |
| 5-E4 | 5-R1 | `409` · `subscription_not_past_due` | not `PAST_DUE` or `UNPAID` (5-D2) |
| 5-E5 | 5-R1 | `409` · `no_open_invoice` | no invoice to pay (5-D3) |
| 5-E6 | 5-R1 | `409` · `payment_provider_resource_missing` | Stripe no longer has the subscription or invoice (existing reason) |
| 5-E7 | 5-R1 | `409` / `422` | idempotency: the same key in flight / missing or reused with another body |
| 5-E8 | 5-R1 | `422` | a personal organization (capability `BILLING`) |
| 5-E9 | 5-R1 | `503` · `errors:paymentProviderUnavailable` | Stripe down or rate-limiting (`Retry-After`) |

### 5.10 Rules worth knowing

- The same key replays the first answer (ours and Stripe's); trying again after `failed` needs a new key.
- After `paid` the subscription still reads `PAST_DUE` until Stripe's event lands (seconds); the screen re-reads it.
- After `requires_action` the person confirms on Stripe's page; the status then moves by the webhook.

### 5.11 Code changes

| # | Change |
| --- | --- |
| 5-C1 | 5-D3: `stripe.client.ts` — `retrieveStripeSubscriptionLatestInvoice` and `payStripeInvoice` (key forwarded), each in `outboundCall` like the neighbours |
| 5-C2 | 5-D3, 5-D4: `PaymentProvider.retryLatestInvoicePayment` (`payment-provider.port.ts`) and its Stripe implementation — card error, no card and the authentication code mapped to outcomes before `toClientFacingOutboundError` |
| 5-C3 | 5-D1, 5-D2, 5-D5: `SubscriptionService.retryPayment`; DTO (strict empty body), controller handler + audit, serializer, route (`subscription.routes.ts`, schema summary / description / tags `Subscription`) |
| 5-C4 | i18n `errors:subscriptionNotPastDue`, `errors:noOpenInvoice`, the failure messages (`en`, then `es`); `response-codes.md` reasons; route catalog (`req`, `team`), `route-success-statuses.json` (200), OpenAPI response map |
| 5-C5 | Tests: unit (outcome mapping); integration with nock (paid, declined + message, 3-D Secure + URL, already paid, not past due → `409`, no open invoice, personal → `422`, replay, the prefixed Stripe key); contract fixtures in `src/tests/contract/` for the invoice read and pay |

### 5.12 Nested sub-domains

None changed.

---

## 6. Channel connection — final (rev 1, confirmed 2026-12-13)

> **Scope change after the build ([D43](decisions.md), 2026-12-13):** the user dropped B15. Everything below
> about the ads login configuration, `with_ads`, `is_ads_login_offered` and `DELETE …/ad-access` (6-D2–6-D6, 6-A3–6-A8)
> is **not built**; only B1 (the Meta return page from `FRONTEND_URL`) stands.

Code: the **`channel-connection` sub-domain** — `app/sub-domains/channel-connection/` (folder root) with its shared Meta
client `channel-connection-meta/` (`meta-login.ts`, `meta-graph.client.ts`); also the env schema
(`src/shared/config/env-schema.ts`, `.env.example`) and, through the account port, `channel-account/`.

6.1 Decisions · 6.2 Open questions · 6.3 Tables and relations · 6.4 Permissions · 6.5 Common to every route ·
6.6 Objects returned · 6.7 Routes · 6.8 Request details · 6.9 Errors · 6.10 Rules worth knowing · 6.11 Code changes ·
6.12 Nested sub-domains.

The Meta login and what it grants. Today the return page is its own setting `META_REDIRECT_URI`
(`env-schema.ts:521-528`, `.env.example:673` `…/auth/meta/callback`), one of the four required Meta settings
(`meta-graph.client.ts:182-234`), sent by the login address and the code exchange (`meta-login.ts:33-37,84-88`). The
permissions come from a login configuration (`config_id`): `META_CONFIG_ID`, or `META_PAGE_CONFIG_ID` with
`with_page: true` (`channel-connection.dto.ts:128-131`, `channel-connection.service.ts:1617-1650`); `ads_read` is
optional (`channel-connection.constants.ts:53`), stored in `channel_connections.scopes` (and an account's own
`channel_accounts.scopes`), and `has_ads_access` reads it (`channel-connection.serializer.ts:80`). Nothing gives it back
short of "Disconnect business". Design sources: `BRIEF.md:14-17` (B1), `BRIEF.md:74-77` (B15), D5 and D13 (*pending
your answer*). Checked against be-api-contract-guard, be-env-schema-add, be-read-cache-guard. Route numbers run
6-R1–6-R5.

### 6.1 Decisions

| # | Decision |
| --- | --- |
| 6-D1 | **Return page from `FRONTEND_URL`** (B1, D5, *pending your answer*): `readMetaAppSettings` builds `<FRONTEND_URL or DEFAULT_FRONTEND_URL>/callback/meta`; `META_REDIRECT_URI` leaves the schema, `.env.example`, the harness and the docs; "configured" = app id + secret + login configuration (three). Production already requires `FRONTEND_URL` over https (`env-schema.ts:1813-1834`). No API shape change. Other option: keep `META_REDIRECT_URI` as an optional override of the derived address — Google's model, whose `OAUTH_GOOGLE_REDIRECT_URI` is required once Google is configured (`env-schema.ts:1986-1996`) — so a local https tunnel works without moving `FRONTEND_URL`. |
| 6-D2 | **An ads login configuration** (B15, D13, *pending your answer*): new optional `META_ADS_CONFIG_ID` (a GitHub Variable, not secret) beside `META_PAGE_CONFIG_ID` — the default configuration's permissions plus `ads_read`; the owner creates it in the Meta app. Today ads come only if the default configuration grants `ads_read`. |
| 6-D3 | **`with_ads` on start and reconnect**: body `{ with_page?, with_ads? }` (strict). `with_ads: true` → `mintLogin` uses `META_ADS_CONFIG_ID`, carried by the state and stored on `channel_connections.config_id` at the callback, as today. Unset while asked → `400 instagram_ads_login_not_configured` (mirrors `instagram_page_login_not_configured`); both flags true → `400` on `with_ads` (6-A4). |
| 6-D4 | **Give ads access back** — `DELETE /social/channel-connections/{channel_connection_id}/ad-access` (6-A3): (1) team check, the connection (not revoked), its token; no `ads_read` held → `204` at once, no Meta call; (2) outside any unit of work, Meta `DELETE /me/permissions/ads_read` with the token and `appsecret_proof` (6-A8, *unverified*); (3) one commit, connection row locked first (P-D11 order): `ads_read` removed from `channel_connections.scopes` and from each live account's own `channel_accounts.scopes` (an account with `null` follows its connection) — guarded on the token read in (1), so a login that finished meanwhile wins; (4) after commit the connection's list-cache generation is bumped (CC4), so cached ad pages go; (5) audit `app.channel_connection.ads_access_remove` (WARNING, like connect / disconnect). `has_ads_access` then reads `false`; the ad picker answers `meta.ad_access: missing`. Today none. |
| 6-D5 | **Meta's answers to the give-back** (6-A6): down or throttling → `503 instagram_unavailable` + `Retry-After`, nothing cleared; Meta refusing the revoke (the token type included) → cleared here anyway, logged `meta_graph.ads_permission_revoke_refused` (codes only), `204`; the token refused (190) → the connection breaks as everywhere (MC11), `ads_read` still cleared, `204`. |
| 6-D6 | **Connect options say whether ads can be asked** (6-A5): `is_ads_login_offered` (`META_ADS_CONFIG_ID` set), beside `is_page_login_offered` (`channel-connection.service.ts:754`). Additive. |

### 6.2 Open questions

| # | Point |
| --- | --- |
| 6-A1 | AMBER — D5 (*pending your answer*): derive and retire (6-D1). Other option: keep an optional override. |
| 6-A2 | AMBER — D13 (*pending your answer*): a separate ads configuration (6-D2, 6-D3). Other options: `ads_read` in the default configuration; defer. |
| 6-A3 | AMBER — the path is `/ad-access`, not the request's `/ads`: `GET …/{channel_connection_id}/ads` already lists Meta ads, so `DELETE …/ads` would read as deleting ads (the name follows `meta.ad_access`). Other option: the request's `/ads`. |
| 6-A4 | AMBER — `with_page` and `with_ads` both true → `400` (one configuration per login). Other option: a fourth configuration (Page + ads). |
| 6-A5 | AMBER — `is_ads_login_offered` on connect options (6-D6), so the screen hides "Allow ads" when unset. |
| 6-A6 | AMBER — 6-D5's handling of Meta's answers. |
| 6-A7 | AMBER — a reconnect without `with_ads` uses the default configuration, so Meta's new token may lack `ads_read`; the screen sends `with_ads: true` while `has_ads_access` is true. Other option: absent `with_ads` follows the connection's current ads access. |
| 6-A8 | AMBER — *unverified*: Meta documents `DELETE /{user-id}/permissions/{permission}` for user tokens; whether it works for the connection's Business Integration System User token is an owner test (like fix-meta-unified-login O1); 6-D5 keeps the route safe either way. |

### 6.3 Tables and relations

No table changes — `channel_connections.scopes` (`text[]`, ≤ 20) and `channel_accounts.scopes` (`text[]`, nullable,
≤ 20) already exist and keep their CHECKs; 6-D4 only removes one name. `config_id varchar(64)` holds the ads
configuration as it holds the Page one.

```text
app.channel_connections (scopes, config_id) ──< app.channel_accounts (scopes: own list, or null = the connection's)
```

RLS unchanged: organization policy, enabled and forced, on both; the accounts are written through the account port
(`accountPort`), as disconnect revokes them.

### 6.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `channel-account:manage` | 6-R1, 6-R2, 6-R3, 6-R5 (6-R5 new) | unchanged |
| `channel-account:read` | 6-R4 (unchanged) | unchanged |

### 6.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer`; team organizations only (a write on a personal one → `422`, a read → `404 team_organization_required`) |
| Writes | start and reconnect take no `X-Idempotency-Key` (a repeat mints another state — unchanged); the callback requires it (unchanged); `DELETE` takes none |
| Meta | every Meta call: the account's pace check, usage recorded; settings unset → `503 instagram_not_configured` |

### 6.6 Objects returned

**Connect start** (6-R1, 6-R3): `login_url` (now with `redirect_uri=<FRONTEND_URL>/callback/meta` and the chosen
`config_id`), `state_expires_at` — unchanged shape.

**Connect options** (6-R4; CHANGED): today's fields plus **`is_ads_login_offered`** (boolean).

**Channel connection** (unchanged shape): `has_ads_access` turns `false` after 6-R5.

### 6.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 6-R1 | POST | `/social/channel-connections/{provider}/start` | Start a login — **`with_ads`; derived return page** | `channel-account:manage` | — (unchanged) |
| 6-R2 | POST | `/social/channel-connections/{provider}/callback` | Finish it — **the code exchange sends the derived return page** | `channel-account:manage` | req |
| 6-R3 | POST | `/social/channel-connections/{channel_connection_id}/reconnect` | Reconnect — **`with_ads`** | `channel-account:manage` | — (unchanged) |
| 6-R4 | GET | `/social/channel-connections/{provider}/connect-options` | What can be asked — **`is_ads_login_offered`** | `channel-account:read` | |
| 6-R5 | DELETE | `/social/channel-connections/{channel_connection_id}/ad-access` | Give ads access back **(new)** | `channel-account:manage` | |

### 6.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 6-R1, 6-R3 | — | optional `with_page`, **`with_ads`** (booleans, not both `true`) | Connect start |
| 6-R2 | — | unchanged | unchanged |
| 6-R4 | unchanged | — | Connect options |
| 6-R5 | — | — | 204 |

### 6.9 Errors

| # | Route | Status · reason | When |
| --- | --- | --- | --- |
| 6-E1 | 6-R1, 6-R3 | `400` · `with_ads` | `with_page` and `with_ads` both `true` |
| 6-E2 | 6-R1, 6-R3 | `400` · `instagram_ads_login_not_configured` | `with_ads: true` while `META_ADS_CONFIG_ID` is unset |
| 6-E3 | 6-R1–6-R5 | `503` · `instagram_not_configured` | the app id, secret or login configuration unset (the return page no longer counts) |
| 6-E4 | 6-R5 | `400` · `params.channel_connection_id` | a bad id shape |
| 6-E5 | 6-R5 | `404` · `channel_connection_not_found` | not this organization's, or revoked |
| 6-E6 | 6-R5 | `422` | a personal organization |
| 6-E7 | 6-R5 | `503` · `instagram_unavailable` (+ `Retry-After`) | Meta down or throttling — nothing cleared |

### 6.10 Rules worth knowing

- Owner, before the deploy: register `<FRONTEND_URL>/callback/meta` for each environment as a valid OAuth redirect URI
  in the Meta app (both addresses may stay registered meanwhile) — else every login fails at Meta. After merge: delete
  the hosted `META_REDIRECT_URI` Variables by hand (be-env-schema-add › Removing a key); create the ads configuration
  and set `META_ADS_CONFIG_ID` per environment.
- Locally the return page is `http://localhost:5173/callback/meta`; a developer behind an https tunnel moves
  `FRONTEND_URL` (6-A1's other option avoids that).
- 6-R5 leaves live ad automations as they are; the ad picker empties. Whether Meta still sends those ads' comments
  without `ads_read` is unverified.
- Cross-link: the Meta workers stay off while Meta is unconfigured — now three settings decide (worker-changes WC-2).

### 6.11 Code changes

| # | Change |
| --- | --- |
| 6-C1 | 6-D1: `readMetaAppSettings`, `isMetaConfigured`, `MetaAppSettings` (`meta-graph.client.ts:173-234`); the doc of `meta-login.ts:62`; schema field and META block comment (`env-schema.ts:469-482,521-528`); `.env.example:669-673`; `harness-provider-env.ts:73`; `run-sweep-load.sh:79`; tests `meta-login.unit.test.ts:29,67`, `meta-graph.client.unit.test.ts:1357-1372`, `channel-connection.integration.test.ts:920-928`, `env-schema.unit.test.ts:108-139`, `external-credentials.unit.test.ts:22-72` (+ the comment `tooling/dev/external-credentials.ts:30`), `meta-graph.contract.test.ts:377`; docs `credentials-and-env.md:358,378,405-415,485`, `env-catalog.md:132` (regenerated), `channel-connection-meta.overview.md:87`, `src/FLOWS.md:478`; `pnpm tool:sync-env-example` 0 / 0 |
| 6-C2 | 6-D2, 6-D3, 6-D6: `META_ADS_CONFIG_ID` (schema, `.env.example` Variables half, `readMetaAdsConfigId`); `with_ads` + the refine in `channelConnectStartBodyDto`; the choice in `mintLogin`; `instagramAdsLoginNotConfiguredError`; `is_ads_login_offered` (type, service, OpenAPI `tooling/openapi/response-map/schemas/app.ts`); the descriptions of start, reconnect, connect options (`channel-connection.routes.ts:54,97,164`) |
| 6-C3 | 6-D4, 6-D5: `revokeMetaPermission` in the Meta client (`DELETE`, token + proof); `ChannelConnectionService.removeAdAccess`; the guarded `array_remove` on the connection; `removePermissionFromAccountsOfConnection` on the account port (beside `recordPermissionRefused`, `channel-account.repository.ts:495-516`); the generation bump; controller + audit; the route (`planGate` open `ACCOUNT`, `requireOrganizationPermission(CHANNEL_ACCOUNT_MANAGE)`, schema); `docs/reference/security/audit-logs.md` |
| 6-C4 | i18n `errors:instagramAdsLoginNotConfigured` (`en`, then `es`); `response-codes.md` reason; route catalog, `route-success-statuses.json` (204), OpenAPI `en` + `es`; `channel-connection.overview.md` |
| 6-C5 | Tests: unit (the derived address, the configuration choice, the refine); integration with nock (`with_ads` → the ads `config_id` in `login_url`; both flags → `400`; unset → `400`; 6-R5 clears both lists and `has_ads_access` is false; nothing held → `204` with no Meta call; Meta `503` leaves `scopes`; a refusal still clears; another organization's connection → `404`); a contract fixture for the permission `DELETE`; the five cache tests stay green (be-read-cache-guard) |

### 6.12 Nested sub-domains

None changed — `channel-connection-meta/` is shared code of this folder, changed by 6-C1–6-C3.

---

## 7. Instagram account settings — final (rev 1, confirmed 2026-12-13)

Code: the **`instagram-account-settings` sub-domain** — `app/sub-domains/instagram-account/instagram-account-settings/`
(folder root). The two switches live here; the behaviour they switch lives in three other folders, listed in 7.11:
the team reply (`instagram-conversation/instagram-conversation-message/`), the run engine
(`automation/automation-run/`) and the sending lanes (`instagram-sending/`).

7.1 Decisions · 7.2 Open questions · 7.3 Tables and relations · 7.4 Permissions · 7.5 Common to every route ·
7.6 Objects returned · 7.7 Routes · 7.8 Request details · 7.9 Errors · 7.10 Rules worth knowing · 7.11 Code changes ·
7.12 Nested sub-domains.

Today: `PATCH …/accounts/{channel_account_id}/settings` (`instagram-account-settings.routes.ts:27–46`,
`instagram-account:manage`, no idempotency key) takes a strict body with at least one field
(`instagram-account-settings.dto.ts:47–66`) and returns the settings object (`serializer.ts:81–119`), which
`GET /social/channel-accounts/{channel_account_id}`, `pause` and `resume` also return (`channel-account.service.ts:365,
546, 586` → `toAccountOutput` 1774). A team reply in the Inbox (`sendTeamReply` → `teamReplyChange`,
`instagram-conversation-message.service.ts:2158–2181`) sets `waiting_on_contact` and, when nobody holds the
conversation, takes it (`taken_by: 'team_member'`); a taken conversation holds the contact's waiting automation and
broadcast DMs (`instagram-outgoing-message.repository.ts:254–264, 1626`; `instagram-send-gate.service.ts:498–509`)
until it is released or idle 24 h; the contact's automation run goes on. An Instagram-app reply takes it the same
way (`taken_by: 'instagram_app'`, service 1174–1178). Private replies wait in the slow lane
(`instagram-outgoing-message.util.ts:60–107`) and go at any hour the pace allows (`instagram-slow-lane.service.ts`
`pickNextMessage` 154–215). Design sources: `BRIEF.md` B8 (lines 45–52), rule line 135, D9, D10 (*pending*).
Route numbers 7-R1–7-R6.

### 7.1 Decisions

| # | Decision |
| --- | --- |
| 7-D1 | **Two switches on the account's settings**: `is_hand_over_enabled` (default `true`) and `is_quiet_hours_enabled` (default `false`), optional booleans in the PATCH body, returned in the settings object wherever it goes (7-R1–7-R4). Columns on `app.instagram_account_settings` with constant defaults, so existing accounts read today's behaviour (hand-over on, quiet hours off). No plan gate on either (7-Q9). Today neither exists. |
| 7-D2 | **Hand-over on** (D9): today's take-over unchanged (state `waiting_on_contact`, `taken_by: 'team_member'` when nobody holds it, the waiting automation and broadcast DMs held, released when idle 24 h) **plus** the contact's open automation runs stop, cancel reason **`hand_over`** (new value of `AUTOMATION_RUN_CANCEL_REASONS`, `automation-run.constants.ts:62–72`), in the reply's save through `cancelContactOpenRuns` (`automation-run.service.ts:944`). "Marked as waiting on the team" = the take itself (`taken_by` the team) — the state stays `waiting_on_contact`, because the team has just answered (7-Q1). Today the run goes on and only its DMs wait. |
| 7-D3 | **Hand-over off**: a team reply records the message, the times and `waiting_on_contact` as today, but **does not take** the conversation and **does not stop** any run — the contact's automation keeps sending. The explicit `POST …/take` and assignment keep working as today (7-Q5). A conversation already taken stays taken until released or idle 24 h. |
| 7-D4 | **Instagram-app replies** follow the switch for the take: off → no `instagram_app` take. They do not stop runs — D9 names Inbox replies only (7-Q4). Other option: they stop runs too. |
| 7-D5 | **A stopped run's waiting DMs are not dropped** (rule line 135): they stay `waiting` under the take-over hold and go when it is released; the run takes no further step. No new outgoing-message reason. Other option: end them `unsent` with the run (7-Q3). |
| 7-D6 | **Quiet hours — what waits** (*pending your answer (D10)*): the **private replies** (channel `private_reply` — the opening DM that answers a comment, every message of the slow lane) due while the organization's clock is between 22:00 and 08:00. An opening message that goes `direct` is always inside her open chat (the placement allows `direct` only then) — a reply there, not held. **Live** private replies go fast and expire after 240 min (`instagram-sending.constants.ts:599`), so they are not held (7-Q7). Today nothing waits for the time of day. |
| 7-D7 | **Quiet hours — how** (*pending your answer (D10)*): the slow lane's pick reads, on the database clock, whether the account's switch is on and `(now() AT TIME ZONE tenancy.organizations.timezone)::time` is ≥ 22:00 or < 08:00 (the pattern of `instagram-send-day-count.repository.ts:28`; DST handled by Postgres). Inside the window it picks only a private reply whose 7-day limit (`INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS`) ends before the next 08:00 (7-Q8) and otherwise sleeps until the next local 08:00 with the new lane wait reason **`quiet_hours`**. The idle-lane wake wakes a `quiet_hours` lane at its `next_run_at` like a `not_before` one; at 08:00 the backlog drains at the normal pace. |
| 7-D8 | **Switching wakes the lanes**: `is_quiet_hours_enabled` joins the fields that wake the account's lanes after commit (today `LANE_LIMIT_FIELDS`, service 27–33, 300) — turned off, held replies go at once; turned on, the next pick applies it. The window is fixed and not returned (7-Q10); `GET …/sending-status` shows `wait_reason: "quiet_hours"` and `next_run_at` 08:00. Other option: editable hours (D10's third option). |

### 7.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 7-Q1 | What "waiting on the team" sets | AMBER — the take (`taken_by` team); state stays `waiting_on_contact`. Other option: state `waiting_on_us`, which would count the just-answered chat as waiting on us. |
| 7-Q2 | Cancel reason of the stopped run | AMBER — new `hand_over`. Other option: reuse `contact_excluded` (no CHECK change, but analytics can't tell them apart). |
| 7-Q3 | The stopped run's waiting DMs | AMBER — kept, sent at release (never dropped). |
| 7-Q4 | Instagram-app replies | AMBER — the take follows the switch; no run stop. |
| 7-Q5 | Explicit take / assign with hand-over off | AMBER — unchanged (they still hold DMs). |
| 7-Q6 | Which opening messages quiet hours hold | AMBER, *pending your answer (D10)* — private replies only; `direct` openings are inside an open chat. |
| 7-Q7 | Live private replies | AMBER — not held (they would expire before 08:00). |
| 7-Q8 | A private reply whose 7-day limit ends inside the window | AMBER — it still goes during the window, so nothing is dropped. |
| 7-Q9 | Plan gate on the switches | AMBER — none; both open on every plan. |
| 7-Q10 | Window shown or editable | AMBER — fixed 22:00–08:00, not in the settings object; the send estimate ignores it. |

### 7.3 Tables and relations

| Table | Change | Key rules |
| --- | --- | --- |
| `app.instagram_account_settings` | + `is_hand_over_enabled boolean NOT NULL DEFAULT true`, + `is_quiet_hours_enabled boolean NOT NULL DEFAULT false` | constant defaults — no table rewrite; RLS unchanged (organization arm + retention arm) |
| `app.automation_runs` | `cancel_reason` gains `hand_over` | `chk_automation_runs_cancel_reason` (`automation-run.schema.ts:193`) dropped and re-added `NOT VALID`, then `VALIDATE` (split table) |
| `app.instagram_send_lanes` | `wait_reason` gains `quiet_hours` (11 characters, fits `varchar(12)`) | `chk_instagram_send_lanes_wait_reason` (schema 125–126) re-created with the value |

No new table; `EXPECTED_FORCE_RLS_TABLES` unchanged. The quiet-hours read joins `tenancy.organizations` for its
time zone from the lane repository (the documented join exception the day-count repository already uses).

### 7.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `instagram-account:manage` | 7-R1 | unchanged |
| `channel-account:read` · `channel-account:manage` | 7-R2 · 7-R3, 7-R4 | unchanged |
| `instagram-account:read` | 7-R5 | unchanged |
| `contact:update` | 7-R6 | unchanged |

### 7.5 Common to every route

As today: base `/api/v1/app`, Bearer token, team organizations only (a write on a personal one `422`, a read `404
team_organization_required`); 7-R1 takes no idempotency key (unchanged), 7-R6 requires one (unchanged).

### 7.6 Objects returned

| Object | Change |
| --- | --- |
| Instagram account settings (7-R1–7-R4) | **+ `is_hand_over_enabled`** (boolean), **+ `is_quiet_hours_enabled`** (boolean) |
| Sending status (7-R5) | lane `wait_reason` gains the value **`quiet_hours`** |
| Conversation message (7-R6) | unchanged; the behaviour changes (7-D2, 7-D3) |

### 7.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 7-R1 | PATCH | `/social/instagram/accounts/{channel_account_id}/settings` | Change settings — **two switches** | `instagram-account:manage` | |
| 7-R2 | GET | `/social/channel-accounts/{channel_account_id}` | One account — **settings gain both** | `channel-account:read` | |
| 7-R3 | POST | `/social/channel-accounts/{channel_account_id}/pause` | Pause — **settings gain both** | `channel-account:manage` | |
| 7-R4 | POST | `/social/channel-accounts/{channel_account_id}/resume` | Resume — **settings gain both** | `channel-account:manage` | |
| 7-R5 | GET | `/social/instagram/accounts/{channel_account_id}/sending-status` | Sending status — **`quiet_hours` wait** | `instagram-account:read` | |
| 7-R6 | POST | `/social/instagram/conversations/{instagram_conversation_id}/messages` | Team reply — **hand-over** | `contact:update` | req |

### 7.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 7-R1 | — | today's fields + `is_hand_over_enabled`, `is_quiet_hours_enabled` (optional booleans; strict; at least one field, as today) | Instagram account settings |
| 7-R2–7-R6 | unchanged | unchanged | as 7.6 |

### 7.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 7-E1 | `400 invalid_field` (`is_hand_over_enabled` / `is_quiet_hours_enabled`) | not a boolean |

No new reason. A database error in the run stop rolls the reply back, as any save error does today.

### 7.10 Rules worth knowing

- Turning hand-over on stops nothing retroactively — it acts at the next team reply; turning it off releases no
  conversation already taken.
- Hand-over never drops a message (rule line 135): the held DMs wait as today; only the run's further steps stop.
- Quiet hours never drop a message: a held reply waits; one whose limit would end in the window goes before it.
- The window follows `tenancy.organizations.timezone`; a change of time zone moves it at the next pick.
- Quiet hours hold nothing in the fast, reply or broadcast lanes (public comment replies, hides, `direct` DMs,
  Live replies and broadcasts go as today).

### 7.11 Code changes

| # | Change |
| --- | --- |
| 7-C1 | 7-D1: the two columns (schema, migration with constant defaults), row type, DTO (`instagram-account-settings.dto.ts:47–66`), serializer and output type (81–119), the route's response schema and description, OpenAPI copy `en` + `es` |
| 7-C2 | 7-D8: `LANE_LIMIT_FIELDS` → `LANE_WAKE_FIELDS` with `is_quiet_hours_enabled` (service 27–33, 300) |
| 7-C3 | 7-D2, 7-D3: `teamReplyChange` (conversation-message service 2158–2181) takes `isHandOverEnabled` from `settingsService.findSettings` (already a dependency, :199); `sendTeamReply` stops the contact's open runs through a new port to the run service (late-bound in `app.container.ts` like `conversationMessages`) when on |
| 7-C4 | 7-D4: the Instagram-app take (1174–1178) reads the switch |
| 7-C5 | 7-D2: `hand_over` in `AUTOMATION_RUN_CANCEL_REASONS`, the CHECK migration, `cancelContactOpenRuns`' reason type widened (service 3888); its locks keep the one order (contact → automation → runs) — if the reply's unit cannot take them in that order, kickoff moves the stop to its own unit right after the commit |
| 7-C6 | 7-D6, 7-D7: constants `INSTAGRAM_QUIET_HOURS_START_HOUR = 22`, `INSTAGRAM_QUIET_HOURS_END_HOUR = 8` (`instagram-sending.constants.ts`); `quiet_hours` in the lane wait reasons, CHECK and `instagram-sending.serializer.ts:60` type; a lane-repository read `readQuietHours({ organizationId, channelAccountId })` → `{ isQuiet, endsAt }` on the database clock; `pickNextMessage` applies it; the slow pick (repository 1481–1510) gains an optional "expires before" bound; `markIdleLanesDue` (lane repository 186–233) wakes `quiet_hours` lanes at `next_run_at` |
| 7-C7 | Tests: unit (window at 21:59 / 22:00 / 07:59 / 08:00, midnight, a DST night; `teamReplyChange` on / off), integration (PATCH round-trip with defaults; reply with hand-over on stops the run `hand_over`, off leaves it running; a private reply due 23:00 waits until 08:00 on a fake clock), `instagram-sending.overview.md`, `src/FLOWS.md` (hand-over), `src/POLICIES.md` (the window) |

### 7.12 Nested sub-domains

none — no new folder; the behaviour lands in the folders 7.11 names.

---

## 8. Instagram conversations — final (rev 1, confirmed 2026-12-13)

Code: the **`instagram-conversation` sub-domain** — `app/sub-domains/instagram-conversation/` (folder root).

8.1 Decisions · 8.2 Open questions · 8.3 Tables and relations · 8.4 Permissions · 8.5 Common to every route ·
8.6 Objects returned · 8.7 Routes · 8.8 Request details · 8.9 Errors · 8.10 Rules worth knowing · 8.11 Code changes ·
8.12 Nested sub-domains.

Today: `POST …/{instagram_conversation_id}/read` (`instagram-conversation.routes.ts:154–170`, `contact:read`,
`WRITE_CONFIG` — organization rate limit, plan gate open `CONTACT` — no idempotency key, optional
`up_to_message_id`) runs `markConversationRead` (`instagram-conversation.service.ts:593–650`): team check (`422` on a
personal organization), locked row, `unread_count` and `last_read_at` written (schema 67–68), Meta `mark_seen` after
commit when on; no audit. There is no way back to unread. `GET …/conversations/counts` (routes 59–71, no
querystring) counts unread, mine, unassigned and waiting-on-us over the whole organization (repository 344–371). No
read cache covers conversations (no `*.cache.ts` in the folder), so nothing to invalidate. Design sources:
`BRIEF.md` B11 (62–64), B12 (65–66), D23. Route numbers 8-R1–8-R2.

### 8.1 Decisions

| # | Decision |
| --- | --- |
| 8-D1 | **`POST …/{instagram_conversation_id}/unread`, the mirror of `/read`**: same gate `contact:read`, `WRITE_CONFIG` (rate limit, plan gate open `CONTACT`), no idempotency key (a state no-op like `/read`), strict empty body, team only (`422` on a personal organization), no audit. Sets `unread_count = greatest(unread_count, 1)` and stamps `updated_at` (so `GET …/changes` reports it); nothing is sent to Meta (D23). Answers the conversation, as `/read` does. |
| 8-D2 | **`last_read_at` is kept** on unread (8-Q1): it records the last real read. Other option: clear it to `null`. |
| 8-D3 | **Counts by account**: `GET …/counts` takes an optional `channel_account_id` (`cha_…`); with it, all four counts are of that account; without it, the whole organization as today. An unknown or other-organization id answers all zeros, as the conversation list answers an empty page for it (8-Q2). New strict query DTO, registered in `tooling/openapi/query-schema-map.ts`. Served by the existing `idx_instagram_conversations_channel_account`. |

### 8.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 8-Q1 | `last_read_at` on unread | AMBER — kept. |
| 8-Q2 | Counts with an unknown `channel_account_id` | AMBER — zeros (like the list). Other option: `404 channel_account_not_found`. |
| 8-Q3 | Unread on a conversation already unread | AMBER — `200`, count unchanged (`greatest`). |

### 8.3 Tables and relations

none — `unread_count` and `last_read_at` exist (`instagram-conversation.schema.ts:67–68`); the counts filter uses
the existing account index.

### 8.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `contact:read` | 8-R1, 8-R2 (as `/read` and counts today) | unchanged |

### 8.5 Common to every route

As today (base `/api/v1/app`, Bearer, team only, the active organization from the token).

### 8.6 Objects returned

| Object | Change |
| --- | --- |
| Instagram conversation (8-R1) | unchanged shape; `unread_count` ≥ 1 after the call |
| Conversation counts (8-R2) | unchanged shape (`unread`, `mine`, `unassigned`, `waiting_on_us`) |

### 8.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 8-R1 | POST | `/social/instagram/conversations/{instagram_conversation_id}/unread` | Mark unread **(new)** | `contact:read` | |
| 8-R2 | GET | `/social/instagram/conversations/counts` | Counts — **optional account filter** | `contact:read` | |

### 8.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 8-R1 | — | `{}` or none (strict) | Instagram conversation |
| 8-R2 | `channel_account_id` (optional, `cha_…`) | — | Conversation counts |

### 8.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 8-E1 | `404 instagram_conversation_not_found` | 8-R1: not a conversation of the organization (as `/read`) |
| 8-E2 | `422` (team organization required) | 8-R1 on a personal organization (as `/read`) |
| 8-E3 | `400 invalid_field` (`channel_account_id`) | 8-R2: not a `cha_…` id |

### 8.10 Rules worth knowing

- Unread then read: `/read` sets the count back to 0 as today, and sends Meta `mark_seen` when the account's
  switch is on.
- A contact message after unread adds to the count as today.

### 8.11 Code changes

| # | Change |
| --- | --- |
| 8-C1 | 8-D1, 8-D2: route + schema (summary, description, tags), controller handler, `markConversationUnread` in the service (team check, lock, guarded update), the strict empty body (reuse `emptyInstagramConversationActionBodyDto`, dto :112) |
| 8-C2 | 8-D3: `conversationCountsQueryDto` (strict, optional `channel_account_id`), registered in `query-schema-map.ts`; `counts` (repository 344–371) takes the resolved account id (the list's resolve, 220–231) |
| 8-C3 | Tests: integration (unread → list `unread` filter and counts show it; counts per account vs organization; personal organization `422`), `docs/routes.txt`, OpenAPI `en` + `es` |

### 8.12 Nested sub-domains

none — both routes are the conversation's own.

---

## 9. Contact tags — final (rev 1, confirmed 2026-12-13)

Code: the **`contact-tag` sub-domain** — `app/sub-domains/contact/contact-tag/`; the tag list stays in the contact
folder root (`contact/contact.routes.ts:138–151`).

9.1 Decisions · 9.2 Open questions · 9.3 Tables and relations · 9.4 Permissions · 9.5 Common to every route ·
9.6 Objects returned · 9.7 Routes · 9.8 Request details · 9.9 Errors · 9.10 Rules worth knowing · 9.11 Code changes ·
9.12 Nested sub-domains.

Today: `app.contact_tags` (`ctag_`, `name varchar(50)`, `color` default `gray`, per channel account) is created **on
demand** — when the list meets a tag name contacts carry (`describeTagCounts` → `insertMissing`, `ON CONFLICT DO
NOTHING`, repository 76–98); its routes are rename / recolour (`PATCH`), delete and merge (`POST
/contact-tags/merge`, `contact:update`, req, plan gate open `CONTACT`). Names are unique per account **case-sensitive**
(`idx_contact_tags_account_name`, migration `20261210175925_app_contact_tags.sql:43`). The list (`GET
/contact-tags`, `contact.service.ts:1783` → `listTagCounts`, `contact.repository.ts:1403–1444`) reads the counts plus
pending deltas and **leaves out a tag at 0**. Contacts keep tag names in `app.contacts.tags`, added by `PATCH
/contacts/{contact_id}` `add_tags`, bulk `add_tag` and the run's `addContactTags` (`contact.service.ts:2611`,
`mergeContactTags` `contact.validator.ts:287`). Design sources: `BRIEF.md` B4 (26–30), D8 (*pending*).
Route numbers 9-R1–9-R2.

### 9.1 Decisions

| # | Decision |
| --- | --- |
| 9-D1 | **`POST /contact-tags`** `{ channel_account_id*, name*, color* }` — `contact:update`, **req** (rule line 130, like merge), plan gate open `CONTACT`, organization rate limit, audit `app.contact_tag.create` (INFO), in `contact-tag/`. `name` through `contactTagNameSchema` (normalised, trimmed, 1–50), `color` one of `CONTACT_TAG_COLORS`. Per account (*pending your answer (D8)*). Today a tag is never created by itself. |
| 9-D2 | **Unique ignoring case** (*pending your answer (D8)*): the unique index becomes `(organization_id, channel_account_id, lower(name))`; a create whose name matches a tag of the account in any case → `409 contact_tag_name_taken` on `name`. The migration first stops loudly (`RAISE EXCEPTION` naming the clashing account and names) when `app.contact_tags` **or** `app.contact_tag_counts` holds two names of one account equal ignoring case; else it swaps the index. |
| 9-D3 | **The answer is the list's entry**: `id`, `tag`, `name`, `color`, `contact_count`, `updated_at`, `used_by` (`countUsage`, repository 321–377). `contact_count` is the live count — 0 for a new name; if contacts already carry the name (the row was simply not made yet) the create makes the row and shows their count. |
| 9-D4 | **The list shows tags with no contacts** (*pending your answer (D8)*): the account's `app.contact_tags` rows left-joined to the folded counts + deltas, plus counted names with no row yet (still made on demand); order count desc then name A→Z, so empty tags come last; `limit` 1–1,000 unchanged. Today `WHERE count > 0`. |
| 9-D5 | **Adds take the catalogue spelling** (*pending your answer (D8)*): the three tag-add paths map a name equal ignoring case to the account's existing tag name before storing, so "vip" lands as "VIP" and no count hides behind a missing row (9-Q2). Today the name is stored as typed. |
| 9-D6 | **Rename into another tag's name in any case is a merge**, as it is today for the exact name (CG3); a rename to a new case of its own name stays a rename (9-Q3). |
| 9-D7 | **At most 1,000 tags per account** through this route — the list's maximum — `409 resource_limit_reached` past it (9-Q4). Other option: no cap. |

### 9.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 9-Q1 | D8 as a whole | AMBER, *pending your answer (D8)* — per account, 50, unique ignoring case, empty tags listed. |
| 9-Q2 | Tag adds of a name in another case | AMBER — take the existing spelling. Other option: refuse with `409`. |
| 9-Q3 | Rename into another tag's name, other case | AMBER — merge (as the exact-name rename does). |
| 9-Q4 | A cap on tags per account | AMBER — 1,000 (`CONTACT_TAG_LIST_MAX_COUNT`). |

### 9.3 Tables and relations

| Table | Change | Key rules |
| --- | --- | --- |
| `app.contact_tags` | unique index `idx_contact_tags_account_name` (`organization_id`, `channel_account_id`, `name`) → `idx_contact_tags_account_name_lower` (`organization_id`, `channel_account_id`, `lower(name)`) | clash check first (9-D2); `insertMissing`'s `ON CONFLICT DO NOTHING` keeps working on the new index; RLS unchanged |

No new column. `app.contact_tag_counts` keeps counting by stored spelling (9-D5 keeps spellings single).

### 9.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `contact:update` | 9-R1 (as merge) | unchanged |
| `contact:read` | 9-R2 | unchanged |

### 9.5 Common to every route

As today; 9-R1 needs `X-Idempotency-Key` (a missing or reused key `422`, one in flight `409`).

### 9.6 Objects returned

| Object | Change |
| --- | --- |
| Contact tag list entry (9-R1, 9-R2) | unchanged shape; the list also carries tags with `contact_count` 0 |

### 9.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 9-R1 | POST | `/contact-tags` | Create a tag **(new)** | `contact:update` | req |
| 9-R2 | GET | `/contact-tags` | The account's tags — **empty tags included** | `contact:read` | |

### 9.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 9-R1 | — | `channel_account_id*` (`cha_…`), `name*` (1–50), `color*` (`gray` · `red` · `orange` · `yellow` · `green` · `teal` · `blue` · `indigo` · `purple` · `pink`); strict | Contact tag list entry |
| 9-R2 | `channel_account_id*`, `limit` (unchanged) | — | Contact tag list entry[] |

### 9.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 9-E1 | `400 invalid_field` (`name`, `color`, `channel_account_id`) | empty / too long name, unknown colour, malformed id |
| 9-E2 | `404 channel_account_not_found` | 9-R1: the account is not the organization's (as the list) |
| 9-E3 | `409 contact_tag_name_taken` (field `name`) | the account has the name in any case — new reason, registered in `response-codes.md` |
| 9-E4 | `409 resource_limit_reached` | 9-R1 past 1,000 tags (9-D7) |
| 9-E5 | `422` | team organization required; idempotency key missing or reused |

### 9.10 Rules worth knowing

- Two people creating "VIP" and "vip" at once: the unique index lets one in; the other gets `409`.
- A tag created here and never used shows with 0 until deleted; deleting it works as today.
- The migration refuses to run on a database that already holds clashing names — the owner merges them first
  (`POST /contact-tags/merge`), then re-runs it.

### 9.11 Code changes

| # | Change |
| --- | --- |
| 9-C1 | 9-D1: route + schema, controller, `createContactTag` service (team check, account read-back, cap, insert, `countUsage`, serialize), DTO `createContactTagDto`, audit name `app.contact_tag.create`, i18n `en` + `es` |
| 9-C2 | 9-D2: migration (clash check, new unique index, old dropped), Drizzle index; reason `contact_tag_name_taken` in `response-codes.md` and the error factory |
| 9-C3 | 9-D4: `listTagCounts` (repository 1403–1444) built from the tag rows left-joined to counts; service and route description updated |
| 9-C4 | 9-D5, 9-D6: one helper mapping names to the account's spelling, used by `mergeContactTags` callers (PATCH contact, bulk `add_tag`, `addContactTags`); the rename's merge check compares `lower(name)` |
| 9-C5 | Tests: unit (name casing helper), integration (create → list at once with 0; case clash `409` on `name`; unknown colour `400`; add "vip" to a contact when "VIP" exists → counted under "VIP"), the migration's clash refusal |

### 9.12 Nested sub-domains

none — `contact-tag/` is itself the contact sub-domain's nested folder; no new folder.

---

## 10. Contact bulk deletions — final (rev 1, confirmed 2026-12-13)

Code: the **`contact-bulk-action` sub-domain** — `app/sub-domains/contact/contact-bulk-action/`; the routes stay in
`contact/contact.routes.ts` beside the bulk delete (116–131).

10.1 Decisions · 10.2 Open questions · 10.3 Tables and relations · 10.4 Permissions · 10.5 Common to every route ·
10.6 Objects returned · 10.7 Routes · 10.8 Request details · 10.9 Errors · 10.10 Rules worth knowing ·
10.11 Code changes · 10.12 Nested sub-domains.

Today: `POST /contacts/bulk-deletions` (`contact:delete`, req, the expensive rate limit, plan gate open `CONTACT`,
audit `app.contact.bulk_delete` WARNING) runs `startBulkAction` (`contact.service.ts` ~1015–1125): it writes an
`app.contact_bulk_actions` row (token, the selected contact ids snapshot, status `running`) and enqueues the first
piece **at once** (`enqueueFirstRowBackedPiece` 1139 → `app.tasks.ts:100`); each piece erases 100 contacts for good
(`workBulkDeletePiece` 1381, `eraseBulkDeletePiece` 1446) under the row lock (`lockByToken`, repository 130). The
answer is `{ action, matched_count, is_queued: true }` (`contact.types.ts:197–202`); the row has **no public id**
(schema 46–48) and statuses `running | done | failed`. Design sources: `BRIEF.md` B17 (81–83), routes line 123,
D12. Route numbers 10-R1–10-R2.

### 10.1 Decisions

| # | Decision |
| --- | --- |
| 10-D1 | **A public id on bulk actions**: `public_id` on `app.contact_bulk_actions`, prefix **`cbac`**, entity `contactBulkAction`; the path param **`{contact_bulk_deletion_id}`** (the brief's name, line 123) registered in `PARAM_NAME_TO_ENTITY` → `contactBulkAction` (as `data_export_id` → `userDataExport`). Every row gets one (one table); only deletions are addressed (10-Q1). Added with a database default, existing rows filled, then `NOT NULL` + unique. |
| 10-D2 | **10-second grace** (D12): the first delete piece is enqueued **10 s delayed** (`CONTACT_BULK_DELETE_GRACE_SECONDS = 10`); the window ends at `restore_until = started_at + 10 s` (computed, no column). Under its row lock the piece refuses to erase before `restore_until` (re-enqueued for the rest — clocks may differ) and stops on any status but `running`. Nothing is erased inside the window. |
| 10-D3 | **The start answer gains `id` and `restore_until`** on bulk deletions only; `POST /contacts/bulk-actions` is unchanged. |
| 10-D4 | **`POST /contacts/bulk-deletions/{contact_bulk_deletion_id}/restore`** — `contact:delete`, **req** (like `POST /automations/{automation_id}/restore`), plan gate open `CONTACT`, audit `app.contact.bulk_delete_restore` (INFO). Locks the row by public id inside the organization: not found or not a delete → `404 contact_bulk_deletion_not_found`; already `cancelled` → `200` with the same answer; `running`, `now() < restore_until` and `done_count = 0` → status **`cancelled`**, `finished_at = now()` → `200`; otherwise (window over, a piece ran, `done`, `failed`) → **`409 contact_bulk_deletion_started`**. |
| 10-D5 | **Status `cancelled`** joins `running · done · failed` (`chk_contact_bulk_actions_status`); `chk_contact_bulk_actions_finished` holds (finished time set). Kept 90 days like the others; the 15-minute start deadline (`markFailed`, never-started rows) skips it as finished. |

### 10.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 10-Q1 | Prefix and entity | AMBER — `cbac` / `contactBulkAction`, param `{contact_bulk_deletion_id}`. Other option: param `{contact_bulk_action_id}` (path differs from the brief). |
| 10-Q2 | Window over but the first piece has not run yet (a late worker) | AMBER — `409` anyway: the window is the promise, and refusing avoids a race with the piece. |
| 10-Q3 | What the start answer adds | AMBER — `id` and `restore_until` (the screen times its Undo from it). |

### 10.3 Tables and relations

| Table | Change | Key rules |
| --- | --- | --- |
| `app.contact_bulk_actions` | + `public_id varchar(26)` (`cbac_` + 21), unique; status gains `cancelled` | default `'cbac_' \|\| left(replace(gen_random_uuid()::text,'-',''),21)` for the fill (the contact-tags migration's pattern), the service writes `generatePublicId('contactBulkAction')`; RLS unchanged (organization + retention arm) |

### 10.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `contact:delete` | 10-R1, 10-R2 | unchanged |

### 10.5 Common to every route

As today; both routes need `X-Idempotency-Key`.

### 10.6 Objects returned

| Object | Fields |
| --- | --- |
| Bulk deletion started (10-R1) | `action`, `matched_count`, `is_queued` (today) **+ `id`** (`cbac_…`), **+ `restore_until`** (datetime) |
| Bulk deletion restored (10-R2) | `id`, `status` (`cancelled`), `matched_count`, `cancelled_at` |

### 10.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 10-R1 | POST | `/contacts/bulk-deletions` | Bulk delete — **10 s grace, returns its id** | `contact:delete` | req |
| 10-R2 | POST | `/contacts/bulk-deletions/{contact_bulk_deletion_id}/restore` | Undo inside the window **(new)** | `contact:delete` | req |

### 10.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 10-R1 | — | unchanged | Bulk deletion started |
| 10-R2 | — | `{}` or none (strict) | Bulk deletion restored |

### 10.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 10-E1 | `400 invalid_field` (`contact_bulk_deletion_id`) | not a `cbac_…` id |
| 10-E2 | `404 contact_bulk_deletion_not_found` | not the organization's, or not a deletion — new reason |
| 10-E3 | `409 contact_bulk_deletion_started` | the window is over or erasing began — new reason, registered in `response-codes.md` |
| 10-E4 | `422` | team organization required; idempotency key missing or reused |

### 10.10 Rules worth knowing

- The restore and the first piece both take the row lock; whichever commits first wins — a cancel makes the piece
  stop, a started piece makes the restore `409`. Nothing is half-restored.
- Contacts are untouched until the first piece, so the restore changes nothing but the row's status.

### 10.11 Code changes

| # | Change |
| --- | --- |
| 10-C1 | 10-D1, 10-D5: migration (column, fill, `NOT NULL`, unique index, status CHECK), schema, types (`contact-bulk-action.types.ts:4`), prefix `cbac` in `public-id.util.ts` and `contact_bulk_deletion_id` in `PARAM_NAME_TO_ENTITY` |
| 10-C2 | 10-D2, 10-D3: `CONTACT_BULK_DELETE_GRACE_SECONDS` (`contact.constants.ts` beside line 88); `startBulkAction` enqueues the first delete piece with the delay; the piece's grace and status guard; `ContactBulkActionOutput` + `id`, `restore_until` for deletions |
| 10-C3 | 10-D4: route + schema, controller (audit), `restoreBulkDeletion` service, repository `lockByPublicId` and guarded `cancel`; reasons in `response-codes.md`, i18n `en` + `es` |
| 10-C4 | Tests: integration (restore within 10 s → every contact in place, status `cancelled`; restore after the first piece → `409`; repeat restore `200`; bulk-actions answer unchanged), a worker test (a cancelled row's piece erases nothing) |

### 10.12 Nested sub-domains

none — `contact-bulk-action/` is the contact sub-domain's nested folder; no new folder.

---

## 11. Broadcasts — final (rev 1, confirmed 2026-12-13) — nested sub-domains 11.A–11.B

Code: the **`broadcast` sub-domain** — `app/sub-domains/broadcast/` (folder root: the broadcast; nested
`broadcast-recipient/`).

11.1 Decisions · 11.2 Open questions · 11.3 Tables and relations · 11.4 Permissions · 11.5 Common to every route ·
11.6 Objects returned · 11.7 Routes · 11.8 Request details · 11.9 Errors · 11.10 Rules worth knowing ·
11.11 Code changes · 11.12 Nested sub-domains.

Today: broadcasts are created and sent through the automation permissions (`broadcast.routes.ts:61–79`; create
`automation:create`, req, plan gate `feature:broadcasts`); there is no copy route, and recipients (`app.broadcast_recipients`,
weekly-split on `broadcast_started_at`, no public id) are "never listed" — the screen shows only the broadcast's six
numbers. Design sources: `BRIEF.md` B5 (31–33), B6 (34–40), D19, D20. Route numbers 11-R1–11-R2.

### 11.1 Decisions

| # | Decision |
| --- | --- |
| 11-D1 | **Both routes stay in the broadcast's permission family** (rule line 127): the copy `automation:create` (like create), the report `automation:read` (like `GET /broadcasts/{broadcast_id}`); team only. |
| 11-D2 | **The copy lives at the folder root, the report in `broadcast-recipient/`** — each table's own folder. |

### 11.2 Open questions

none at this level — see 11.A.2 and 11.B.2.

### 11.3 Tables and relations

| Table | Holds | Change |
| --- | --- | --- |
| `app.broadcasts` | one broadcast | none (the copy is an ordinary insert) |
| `app.broadcast_recipients` | one contact of a sent broadcast | + `public_id`, + `tapped_at` (11.B.3) |

### 11.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `automation:create` | 11-R1 | unchanged |
| `automation:read` | 11-R2 | unchanged |

### 11.5 Common to every route

As today (base `/api/v1/app`, Bearer, team only); 11-R1 needs `X-Idempotency-Key`; 11-R2 is a keyset list
(`limit` 1–100 default 25, `after`; `{ data, meta: { pagination } }` built with `finishKeysetPage`).

### 11.6 Objects returned

| Object | Where |
| --- | --- |
| Broadcast (unchanged) | 11.A.6 |
| Broadcast recipient (new) | 11.B.6 |

### 11.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 11-R1 | POST | `/broadcasts/{broadcast_id}/duplicate` | Copy as a draft **(new)** | `automation:create` | req |
| 11-R2 | GET | `/broadcasts/{broadcast_id}/recipients` | Per-recipient report **(new)** | `automation:read` | |

### 11.8 Request details

See 11.A.8 and 11.B.8.

### 11.9 Errors

See 11.A.9 and 11.B.9.

### 11.10 Rules worth knowing

- A copy of a sent broadcast is a fresh draft: sending it re-checks everything a send checks today.

### 11.11 Code changes

| # | Change |
| --- | --- |
| 11-C1 | Both routes in `broadcast.routes.ts` (summary, description, tags), `docs/routes.txt`, OpenAPI `en` + `es`; the rest per nested sub-domain |

### 11.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/broadcast/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 11.A Broadcasts | folder root | `app.broadcasts` | 11-R1 | final (rev 1, confirmed 2026-12-13) |
| 11.B Broadcast recipients | `broadcast-recipient/` | `app.broadcast_recipients` | 11-R2 | final (rev 1, confirmed 2026-12-13) |

### 11.A Broadcasts — `broadcast/` (folder root) — final (rev 1, confirmed 2026-12-13)

#### 11.A.1 Decisions

| # | Decision |
| --- | --- |
| 11.A-D1 | **`POST /broadcasts/{broadcast_id}/duplicate` `{ name? }`** — `automation:create`, **req** (rule line 130), plan gate `feature:broadcasts` (as create — a copy is a new broadcast), organization rate limit, audit `app.broadcast.duplicate` (INFO). Modelled on `POST /automations/{automation_id}/duplicate`. Any source status (`draft` … `cancelled`); a deleted source → `404 broadcast_not_found`. |
| 11.A-D2 | **What the copy takes** (B5): the channel account, `messages`, `skip_in_automation`; the **audience** — the source's `segment_id` when it is set and the segment is live, else the source's `conditions` (a sent broadcast's frozen copy), so the draft keeps segment XOR conditions (`chk_broadcasts_conditions`); `start_automation_id` only while that automation is live, else none (11.A-Q1, 11.A-Q2). |
| 11.A-D3 | **What it resets**: status `draft`, mode `now`, `scheduled_at` / `ends_at` / `started_at` and the other send times empty, the six numbers 0, `created_by` = the caller. |
| 11.A-D4 | **Name** (D19): the given `name` (trimmed, 1–255), else the source's name + `" (copy)"`, the name cut so the whole fits 255. One helper shared with the automation copy (today inline at `automation.service.ts` ~1149 with `AUTOMATION_DUPLICATE_NAME_SUFFIX`, `automation.constants.ts:430`) — reuse, not a second copy. |
| 11.A-D5 | **The create's checks run** (`createBroadcast`, `broadcast.service.ts:245–296`): team (`422`), account connected (`404 instagram_not_connected`), the broadcasts feature, `resolveDraftValues`. Answers the full broadcast as `GET /broadcasts/{broadcast_id}` does. |

#### 11.A.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 11.A-Q1 | Audience of a copy whose segment was deleted, or of a sent one | AMBER — live segment, else the frozen conditions. Other option: always the frozen conditions. |
| 11.A-Q2 | `start_automation_id` of a deleted automation | AMBER — dropped (none). |

#### 11.A.3 Tables and relations

none — the copy is an ordinary `app.broadcasts` insert.

#### 11.A.4 Permissions

`automation:create` (11-R1), unchanged holders.

#### 11.A.5 Common to every route

As 11.5.

#### 11.A.6 Objects returned

Broadcast — unchanged.

#### 11.A.7 Routes

11-R1 (11.7).

#### 11.A.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 11-R1 | — | `name` (optional, 1–255, trimmed); strict; an empty body copies with the default name | Broadcast (`status: "draft"`) |

#### 11.A.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 11.A-E1 | `400 invalid_field` (`name`) | empty after trimming or over 255 |
| 11.A-E2 | `404 broadcast_not_found` | not the organization's, or deleted |
| 11.A-E3 | `404 instagram_not_connected` | the source's account is no longer connected (as create) |
| 11.A-E4 | `422` | team organization required; idempotency key missing or reused; the plan lacks broadcasts (plan gate, as create) |

#### 11.A.10 Rules worth knowing

- The copy never sends: it is a draft until someone sends or schedules it.

#### 11.A.11 Code changes

| # | Change |
| --- | --- |
| 11.A-C1 | 11.A-D1–D5: `duplicateBroadcastBodyDto` (strict, optional `name`), controller (audit `app.broadcast.duplicate`), `duplicateBroadcast` service reusing the create's checks and insert |
| 11.A-C2 | 11.A-D4: the copy-name helper moved out of `automation.service.ts` into one app-level helper both services call; the suffix constant shared |
| 11.A-C3 | Tests: integration (copy of a sent broadcast → draft, no schedule, zero numbers, same account / audience / messages / `skip_in_automation`, name ends " (copy)"; given name kept; a 255-character name cut; deleted source `404`) |

### 11.B Broadcast recipients — `broadcast-recipient/` — final (rev 1, confirmed 2026-12-13)

#### 11.B.1 Decisions

| # | Decision |
| --- | --- |
| 11.B-D1 | **`GET /broadcasts/{broadcast_id}/recipients?status=&after=&limit=`** — `automation:read`, team only. One row per recipient of the broadcast. Today recipients are written and counted but never listed. |
| 11.B-D2 | **A public id per recipient**: `public_id` (`brr_` + 21) on `app.broadcast_recipients`, entity `broadcastRecipient`; a database default fills new rows (the service may write `generatePublicId`), the migration fills existing rows part by part, then `NOT NULL` and unique `(public_id, broadcast_started_at)` (a split table's unique key carries the split column). No route takes it as a path param. |
| 11.B-D3 | **`tapped`** (D20) = a broadcast button tap **or** a broadcast link click by that recipient: new `tapped_at`, stamped once (`WHERE tapped_at IS NULL`) by `recordBroadcastTap` (`broadcast-recipient.service.ts:801`, which today only adds 1 to the broadcast's `taps` — it gains the contact) and by the tracked-link counted click when the link names a broadcast and a contact (`tracked-link.repository.ts` `recordClick`, through the recipient service, same unit). The migration fills link clicks from `app.tracked_links.first_clicked_at`; button taps before the release are not recorded per person (11.B-Q1). |
| 11.B-D4 | **Row fields**: `id`, `contact_id` (`con_…`), `username`, `full_name`, `profile_picture_url` (from `app.contacts`), `status`, `reason`, `replied` (`replied_at` set), `tapped` (`tapped_at` set), `sent_at`, `conversation_id` (`igcv_…`, the contact's conversation, unique per contact). An **erased contact** (row kept, personal columns cleared, conversation gone) shows the row with `contact_id`, the three profile fields and `conversation_id` `null` (11.B-Q2). |
| 11.B-D5 | **Statuses** (D20): `waiting`, `sent`, `skipped`, `failed` as stored; `unknown` (Meta did not confirm; may later settle to `sent`, repository 490–524) → **`sent`**, its `sent_at` falling back to `updated_at` (11.B-Q3). `reason` only when `skipped` or `failed`: the nine skip reasons, and a failed row's stored channel reason passed through as stored (11.B-Q4). |
| 11.B-D6 | **Filter** `status` (one value): `waiting · sent · skipped · failed · replied · tapped`; `sent` includes `unknown`; `replied` / `tapped` match those facts whatever the status. Absent = every row. |
| 11.B-D7 | **Order** (B6): `waiting` last, then `coalesce(sent_at, updated_at)` newest first, then `public_id` desc; the opaque `after` cursor carries those three; pages built with `finishKeysetPage` from a `limit + 1` read. New index `(organization_id, broadcast_id, (status = 'waiting'), coalesce(sent_at, updated_at) DESC, public_id DESC)`. Every read filters `broadcast_started_at = broadcasts.started_at`, so only that week's part is read. |
| 11.B-D8 | **No recipients**: a draft or a broadcast never started → empty page. After the 90-day keep (`app.broadcast_recipients` retention; parts dropped at 98 days with scaled sweeps) → empty page; every answer carries `meta.recipients_kept_until` (the start + 90 days, `null` when not started) so the screen can say the report expired (11.B-Q5). |

#### 11.B.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 11.B-Q1 | Taps before the release | AMBER — link clicks filled from tracked links; button taps before the release show `tapped: false`. |
| 11.B-Q2 | Erased contacts | AMBER — row kept, contact fields `null`. Other option: leave them out. |
| 11.B-Q3 | `unknown` | AMBER — shown as `sent`, `sent_at` = `updated_at` when empty. |
| 11.B-Q4 | Failed reasons outside the nine | AMBER — passed through as stored. Other option: `null`. |
| 11.B-Q5 | After the purge | AMBER — empty page + `meta.recipients_kept_until`. Other option: an empty page with no date. |

#### 11.B.3 Tables and relations

| Column / index on `app.broadcast_recipients` | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `public_id` | `varchar(25)` | no (after the fill) | `'brr_' \|\| left(replace(gen_random_uuid()::text,'-',''),21)` | unique with `broadcast_started_at` |
| `tapped_at` | `timestamptz` | yes | | set once, never cleared |
| `idx_broadcast_recipients_report` | index | | | 11.B-D7's order |

Joins: `(organization_id, contact_id)` → `app.contacts` (existing key, `ON DELETE RESTRICT`); `(organization_id,
contact_id)` → `app.instagram_conversations` (its unique index). RLS unchanged (organization arm + retention arm).

#### 11.B.4 Permissions

`automation:read` (11-R2), unchanged holders.

#### 11.B.5 Common to every route

As 11.5.

#### 11.B.6 Objects returned

**Broadcast recipient**: `id` · `contact_id` · `username` · `full_name` · `profile_picture_url` · `status`
(`waiting | sent | skipped | failed`) · `reason` (`null` unless skipped or failed) · `replied` · `tapped` ·
`sent_at` · `conversation_id`. Page `meta`: `pagination` + `recipients_kept_until`.

#### 11.B.7 Routes

11-R2 (11.7).

#### 11.B.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 11-R2 | `status` (optional, 11.B-D6), `after`, `limit` (1–100, default 25); strict; registered in `query-schema-map.ts` | — | Broadcast recipient[] |

#### 11.B.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 11.B-E1 | `400 invalid_field` (`status`, `after`, `limit`) | unknown value, bad cursor, out of range |
| 11.B-E2 | `404 broadcast_not_found` | not the organization's, or deleted |
| 11.B-E3 | `404 team_organization_required` | a personal organization (a read) |

#### 11.B.10 Rules worth knowing

- A row can move while paging (`waiting` → `sent`): the keyset never repeats a row, but one may move past the cursor.
- `tapped` and `replied` stay true once set; a contact who taps twice counts once (the broadcast's `taps` total is
  unchanged in meaning).

#### 11.B.11 Code changes

| # | Change |
| --- | --- |
| 11.B-C1 | 11.B-D2, 11.B-D3, 11.B-D7: migration (columns, default, part-by-part fill, `NOT NULL`, unique, report index, the tracked-link fill), schema; prefix `brr` in `public-id.util.ts` |
| 11.B-C2 | 11.B-D3: `recordBroadcastTap` takes `contactId` (caller `instagram-webhook-intake.processor.ts:1195` passes it) and stamps `tapped_at`; the tracked-link click calls the recipient service's `recordLinkTap` |
| 11.B-C3 | 11.B-D1, D4–D8: `listBroadcastRecipientsQueryDto`, controller, `listRecipients` service + repository (joins, mapping, keyset), `serializeBroadcastRecipient` |
| 11.B-C4 | Tests: integration (each status filter incl. `replied` / `tapped`; `unknown` shown `sent`; order with `waiting` last; paging with `after`; erased contact; draft → empty), unit (status mapping, cursor), the RLS matrix row unchanged |

---

## 12. Automations — final (rev 1, confirmed 2026-12-13)

Code: the **`automation` sub-domain** — `app/sub-domains/automation/` (folder root), counted from the run engine
(`automation-run/`) and the conversation-message save.

12.1 Decisions · 12.2 Open questions · 12.3 Tables and relations · 12.4 Permissions · 12.5 Common to every route ·
12.6 Objects returned · 12.7 Routes · 12.8 Request details · 12.9 Errors · 12.10 Rules worth knowing ·
12.11 Code changes · 12.12 Nested sub-domains.

Today: list rows (`serializeAutomationListRow`, `automation.serializer.ts:229–255`) read `app.automation_counts`
(16 slot rows per automation, `runs_started` / `taps` / `typed_answers`, written in the event's commit,
`automation-count.schema.ts:37–62`, repository `increment` 53 / `listForAutomations` 86). A follow check's result
(`applyFollowCheckResult`, `automation-run.service.ts` ~3304–3337) saves `following` / `not_following` on the
contact and, when not following, asks (`follow_asks` in the run's `version_numbers`); nothing records the flip. A
sent automation DM is saved once per Meta id by `recordSentMessage` (conversation-message service 1204–1266), which
adds `dms_sent` to the day counts (kept 13 months) — only direct-message types reach it, so public replies, hides
and follow checks never do (`instagram-outgoing-message.service.ts:1660`). There is no suggestions route; live
automations per trigger type are indexed (`idx_automations_live_triggers`). Design sources: `BRIEF.md` B9 (56–58),
B19 (85–87), B18 (84), D11, D25, D15 (*pending*). Route numbers 12-R1–12-R2.

### 12.1 Decisions

| # | Decision |
| --- | --- |
| 12-D1 | **Two counters on `app.automation_counts`**: `followers_gained`, `messages_sent` (`bigint NOT NULL DEFAULT 0`), written with the slot rows like `runs_started` (slot = run id mod 16, `INSERT … ON CONFLICT DO UPDATE`, last in the lock order); `increment`'s counter union widens. No by-version split (12-Q2). |
| 12-D2 | **`followers_gained` +1** (D11) in `applyFollowCheckResult` when the check is `sent` with reason `following` and the run already asked (`version_numbers.follow_asks > 0`) — the not following → following flip. From the release on; no fill (D11). |
| 12-D3 | **`messages_sent` +1** in `recordSentMessage` after its insert (once per Meta id), when the sender is `automation` and the message carries `automation_id` — D11's "DMs, excluding public replies and follow checks". Broadcast messages are the broadcast's, not counted (12-Q3). The migration fills it once from `app.instagram_conversation_messages` (`sender_type = 'automation'`, grouped by automation; kept 365 days) into slot 0 (12-Q1). |
| 12-D4 | **List rows gain `followers_count` and `messages_count`** (the slots summed, as `runs_started`); list rows only (12-Q4). |
| 12-D5 | **`GET /automations/suggestions?channel_account_id=`** — `automation:read`, team only (a personal organization `404 team_organization_required`): `{ data: [{ trigger_type, reason: "unused" }] }`, every trigger type of `AUTOMATION_TRIGGER_TYPES` (`automation.constants.ts:19–38`, their order) with **no live automation** on the account — status `live`, not deleted (D25; a live one stopped by the system still counts as live, 12-Q5). One read of the distinct live trigger types over `idx_automations_live_triggers`. `channel_account_id` required; an unknown account → `404 channel_account_not_found` (12-Q6). A static path, matched before `/{automation_id}`. |
| 12-D6 | **B18 `new_follower` trigger is out of scope** (*pending your answer (D15)*): no type, no route, no worker. |

### 12.2 Open questions

| # | Question | Default (AMBER) |
| --- | --- | --- |
| 12-Q1 | `messages_count` "all time" before the release | AMBER — filled from conversation messages (last 365 days; older DMs are lost). |
| 12-Q2 | Counts per version | AMBER — none. |
| 12-Q3 | DMs of a broadcast's message | AMBER — not counted to the automation. |
| 12-Q4 | The counts on `GET /automations/{automation_id}` | AMBER — list rows only. |
| 12-Q5 | A live automation stopped by the system (`stopped_reason`) | AMBER — counts as live. |
| 12-Q6 | Suggestions for an unknown account | AMBER — `404 channel_account_not_found`. Other option: empty `data`, as the automation list answers an empty page. |

### 12.3 Tables and relations

| Table | Change | Key rules |
| --- | --- | --- |
| `app.automation_counts` | + `followers_gained bigint NOT NULL DEFAULT 0`, + `messages_sent bigint NOT NULL DEFAULT 0` | `chk_automation_counts_values` extended (`>= 0`); survive the 90-day run delete; RLS unchanged (organization arm) |

### 12.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `automation:read` | 12-R1, 12-R2 | unchanged |

### 12.5 Common to every route

As today (base `/api/v1/app`, Bearer, team only).

### 12.6 Objects returned

| Object | Change |
| --- | --- |
| Automation list row (12-R1) | **+ `followers_count`** (number), **+ `messages_count`** (number) |
| Automation suggestion (12-R2, new) | `trigger_type`, `reason` (`unused`) |

### 12.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 12-R1 | GET | `/automations` | List — **two counts per row** | `automation:read` | |
| 12-R2 | GET | `/automations/suggestions` | Unused trigger types **(new)** | `automation:read` | |

### 12.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 12-R1 | unchanged | — | Automation list row[] |
| 12-R2 | `channel_account_id*` (`cha_…`); strict; registered in `query-schema-map.ts` | — | Automation suggestion[] (no pagination — at most 16) |

### 12.9 Errors

| # | Status · reason | When |
| --- | --- | --- |
| 12-E1 | `400 invalid_field` (`channel_account_id`) | 12-R2: missing or not a `cha_…` id |
| 12-E2 | `404 channel_account_not_found` | 12-R2: not the organization's account |
| 12-E3 | `404 team_organization_required` | 12-R2 on a personal organization |

### 12.10 Rules worth knowing

- Both counts only grow; deleting a contact or a run does not lower them (the slot rows outlive the runs).

### 12.11 Code changes

| # | Change |
| --- | --- |
| 12-C1 | 12-D1: migration (two columns, CHECKs, the one-time `messages_sent` fill), schema, `increment` counter union, `listForAutomations` sums |
| 12-C2 | 12-D2: `applyFollowCheckResult` increments `followers_gained` through `AutomationCountService` |
| 12-C3 | 12-D3: `recordSentMessage` increments `messages_sent` through a count port (late-bound in `app.container.ts`), after the day counts |
| 12-C4 | 12-D4: serializer, list output type, route response schema |
| 12-C5 | 12-D5: `automationSuggestionsQueryDto`, route (registered before `/:automation_id`), controller, `listSuggestions` service, repository `listLiveTriggerTypes` |
| 12-C6 | Tests: integration (a follow flip and a sent DM raise the counts; a follow check `following` with no prior ask does not; suggestions = types minus live ones; unknown account `404`), `docs/routes.txt`, OpenAPI `en` + `es` |

### 12.12 Nested sub-domains

none — the counts are the automation's own table; `automation-run/` only calls the count service.
