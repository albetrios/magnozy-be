# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-eleven-edge-cases-2026-12-21-xehz

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-db-migration-maintainer`, `be-i18n-message-guard`, `be-idempotency-guard`, `be-workers-events`, the naming rules and the server-clock rule). This plan owns the contract with magnozy-fe's sibling iteration (C1–C4, [D6](decisions.md)).

**Route review final — 2026-12-21.** Every sub-domain confirmed ([D17–D20](decisions.md)); the website builds on C1–C4 below without waiting for this plan's approval.

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | User data export (organizations) | `src/domains/user/sub-domains/user-data-export/` (+ the reads in `tenancy/sub-domains/membership/` and `tenancy/sub-domains/organization/`) | 1 (the file its job writes) | none | final (rev 1) |
| 2 | Membership invitation (preview) | `src/domains/tenancy/sub-domains/membership/membership-invitation/` | 1 | none | final (rev 1) |
| 3 | Auth session (the list) | `src/domains/auth/sub-domains/auth-session/` | 1 | none | final (rev 1) |
| 4 | Automation go-live problems | `src/domains/app/sub-domains/automation/`, `src/shared/locales/` | 2 | none | final (rev 1) |
| 5 | Billing entitlement (the DM count's first day) — lead-review addition for #23 | `src/domains/billing/sub-domains/entitlement/` (+ the usage port in `app/sub-domains/instagram-sending/`) | 1 | none | final (lead review, [D23](decisions.md)) |

Domain total: 0 routes added, 0 removed; six routes change what they answer (the sixth, § 5, a lead-review addition). Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape (`reason` is the stable field), the idempotency contract, row-level security and the database-context rules stay as they are.

**The contract with the website (C1–C4):**

- **C1 (#33)** — the export file's `organizations[]` entry is `{ name, slug, role, status, joined_at }`: `role` the main role's name (`string | null`), `status` the membership status (`active`, …).
- **C2 (#80)** — the preview answers `state: "revoked"` for an invitation whose membership ended, accepted or not; `accepted` only while the membership is there.
- **C3 (#83)** — `GET /auth/me/sessions` lists only sessions inside the idle and absolute limits; the item shape is unchanged.
- **C4 (#39)** — the `plan_lacks_feature` problem of go-live and of a live save names the feature in words (`"Ask for their email needs a higher plan."`); `field` and `reason` unchanged.
- **C5 (#23, lead review [D23](decisions.md))** — `GET /billing/entitlements` answers `limits.direct_messages.starts_on` (`YYYY-MM-DD`): the first day of the count `resets_on` ends — the organization's 1st, or the billing period's start. Additive; every other field unchanged.

## 1. User data export (organizations)

Folder: `src/domains/user/sub-domains/user-data-export/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D17](decisions.md))

### 1.1 Decisions

- **UE1 (#33)** — each team's entry names the person's main role in `role` (the role's name: `Owner`, `Admin`, `Editor`, `Viewer` or a custom role's), read through the chooser's SECURITY DEFINER reader `tenancy.resolve_main_roles_for_user` ([D9](decisions.md), [D10](decisions.md)). Today: `role` holds `memberships.status`, and the read selects no role.
- **UE2 (#33)** — the membership status moves to its own `status` field. Today: there is none; it was in `role`.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. Reads: `tenancy.memberships` (adds `organization_id`), `tenancy.organizations` (as today), `tenancy.resolve_main_roles_for_user` (the main roles of those organizations, the person's own active memberships only).

### 1.4 Permissions

None changed (the person's own data, as today).

### 1.5 Common to every route

`POST /users/me/data-export` starts the job; the job writes the file. No request change.

### 1.6 Objects returned

The file's `organizations[]`: `{ name, slug, role: string | null, status: string, joined_at }`. `role` is `null` only for a team the reader answers no role for (no active membership).

### 1.7 Routes

`POST /api/v1/users/me/data-export` — unchanged; its file changes (RC-1).

### 1.8 Request details

None.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

The export runs in the person's user scope: `tenancy.roles` is behind the organization-only tenant policy there, so the role name comes from the one reader the chooser already uses — never a plain join, never a second reader.

### 1.11 Code changes

- **UEC1** — the membership read selects the organization's internal id; the membership service reads the main roles of those organizations through a thin organization-service read in the same unit of work; the export service writes `role` and `status`; the export type, the payload unit test (which copied the mistake) and the membership service unit test (R1).

### 1.12 Nested sub-domains

None.

## 2. Membership invitation (preview)

Folder: `src/domains/tenancy/sub-domains/membership/membership-invitation/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D18](decisions.md))

### 2.1 Decisions

- **MI1 (#80)** — the preview's state tests an ended membership first: `deleted_at` set → `revoked`, accepted or not; then `accepted`, then `revoked_at` → `revoked`, then the expiry ([D11](decisions.md)). A suspended or restored membership keeps `accepted` ([D12](decisions.md)). Today: an accepted invitation answers `accepted` after the person left or was removed, and the page's "Go to workspace" lands on "Page not found".

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed. `tenancy.resolve_membership_invitation_preview` is replaced in place (one new migration, `CREATE OR REPLACE`, the same signature and columns; EXECUTE stays with the two runtime roles).

### 2.4 Permissions

None changed (public, optional bearer; the token hash is the key, as today).

### 2.5 Common to every route

The preview's 30-a-minute per-IP limit, its 404 for a wrong token or unknown id, and its "saves nothing" stay.

### 2.6 Objects returned

No shape change; `state` is `valid`, `accepted`, `expired` or `revoked` as today.

### 2.7 Routes

`POST /api/v1/tenancy/membership-invitations/{membership_invitation_id}/preview` (RC-2).

### 2.8 Request details

None.

### 2.9 Errors

None new. Accepting an invitation whose membership ended answers as today.

### 2.10 Rules worth knowing

The route text already lists the four states; the type's `REVOKED` comment already promises "the invited membership ended" — now true.

### 2.11 Code changes

- **MIC1** — a new migration replacing the resolver's CASE (MI1); the preview integration test (accept, then leave or be removed → `revoked`; still a member → `accepted`) (R2).

### 2.12 Nested sub-domains

None.

## 3. Auth session (the list)

Folder: `src/domains/auth/sub-domains/auth-session/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D19](decisions.md))

### 3.1 Decisions

- **AS1 (#83)** — "List my active sessions" lists only the sessions the refresh would still accept: created within `AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS`, `expires_at` still ahead, last active within `AUTH_SESSION_IDLE_TIMEOUT_SECONDS` — the one rule in `session-lifetime.ts`, at the server clock ([D13](decisions.md)). Today: every session not revoked, so a device the idle limit already signed out stays listed (and counted) for up to 12 hours.
- **AS2 (#83)** — only the list changes; it revokes nothing ([D14](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed. `auth.sessions` read with three more conditions.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

Signed in, the strict rate limit, as today.

### 3.6 Objects returned

No shape change; fewer items.

### 3.7 Routes

`GET /api/v1/auth/me/sessions` (RC-3). Its description says which sessions it lists. `DELETE /auth/me/sessions` and `DELETE /auth/me/sessions/{session_id}` unchanged.

### 3.8 Request details

None.

### 3.9 Errors

None new. The lapsed session's own refresh still answers 401 `idle_timeout` / `session_expired`.

### 3.10 Rules worth knowing

The list and the refresh read the same thresholds, so a listed session is one that can still refresh; the cleanup worker still removes rows past `expires_at` plus its retention.

### 3.11 Code changes

- **ASC1** — `session-lifetime.ts` exports the live thresholds at a time, `findSessionLapse` reads them; the repository's list filters on them; the service passes `serverDate()`; the route description and the sub-domain overview; unit tests (the thresholds, the lapse rule unchanged) and a database test of the list (idle, expired, too old, live) (R3).

### 3.12 Nested sub-domains

None.

## 4. Automation go-live problems

Folders: `src/domains/app/sub-domains/automation/`, `src/shared/locales/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D20](decisions.md))

### 4.1 Decisions

- **AP1 (#39)** — the `plan_lacks_feature` problem's message names the feature in words, from one translated name per channel feature (`errors:channelFeatureNames.*`, en + es) nested in `errors:automationProblems.plan_lacks_feature` ([D15](decisions.md)). Today: `"email_ask" needs a higher plan.`
- **AP2** — the other part messages are unchanged in this lane ([D16](decisions.md)).

### 4.2 Open questions

None.

### 4.3 Tables and relations

None.

### 4.4 Permissions

None changed.

### 4.5 Common to every route

Go-live and a live save list their problems through the one feature check (AU34) and the same `featureProblem` helper, as today.

### 4.6 Objects returned

The 409 `automation_not_ready` `errors[]` item: `{ field: "features.<feature>", reason: "plan_lacks_feature", message: "<feature name> needs a higher plan." }`.

### 4.7 Routes

`POST /api/v1/app/automations/{automation_id}/go-live` (RC-4) and `PATCH /api/v1/app/automations/{automation_id}` on a live automation (RC-5).

### 4.8 Request details

None.

### 4.9 Errors

- 409 `automation_not_ready` — its `plan_lacks_feature` item's message (en): "Ask for their email needs a higher plan." / "Ask for their phone number needs a higher plan." / "Reply like a person needs a higher plan." / …; es likewise.

### 4.10 Rules worth knowing

Every channel feature has a name in every server locale (pinned by a unit test), so the nested name never falls back to a key.

### 4.11 Code changes

- **APC1** — `channelFeatureNames` in `src/shared/locales/{en,es}/errors.json`, the `plan_lacks_feature` text in both; a unit test over every channel feature and locale; the go-live integration test asserts the message (R4).

### 4.12 Nested sub-domains

None.

## 5. Billing entitlement (the DM count's first day) — lead-review addition for #23

Folder: `src/domains/billing/sub-domains/entitlement/` · Status: **final (lead review, 2026-12-21)** ([D23](decisions.md)) · not in `KICKOFF.md` (frozen); recorded in `AS-BUILT.md`

- **Decision — EN-D23 (#23, a website bug)**: `limits.direct_messages` gains `starts_on` (`YYYY-MM-DD`, `format: date`), the first day of the count `resets_on` ends — the calendar 1st in the organization's time zone, or the billing period's start with `BILLING_PERIOD_COUNTERS_ENABLED`. Today the website shows "DMs sent since <day>" as `resets_on` minus a month, wrong for trials and periods anchored on the 29th–31st.
- **Route** — `GET /api/v1/billing/entitlements` (RC-6): one additive field; status, access (`subscription:read`), rate limit and every other field unchanged. Route 64 (`GET /app/usage`) unchanged.
- **Tables, permissions, errors** — none changed.
- **Code changes** — the usage port carries `directMessagesStartsOn` from `MessageMonthCountRead.monthStart` (`InstagramSendingService.readPlanUsage`); `EntitlementPlanUsage`, the unwired default (`'1970-01-01'`), `serializeEntitlements`, the route description and the OpenAPI response map (`tooling/openapi/response-map/schemas/billing.ts`); a serializer and a service unit test, and the entitlements integration test.
