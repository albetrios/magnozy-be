# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-seven-edge-cases-2026-12-19-lsvq

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, `be-db-migration-maintainer`, `be-workers-events`, the naming rules). This plan owns the contract with magnozy-fe's sibling iteration (C1–C4, [D6](decisions.md)).

**Route review final** — every sub-domain confirmed 2026-12-19 ([D20–D23](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Contact (email check) | `src/domains/app/sub-domains/contact/` | 0 (background work) | none | final (rev 1) |
| 2 | Automation run, backfill and the Instagram webhook intake | `src/domains/app/sub-domains/automation/`, `src/domains/app/sub-domains/instagram-webhook/` | 0 (background work) | none | final (rev 1) |
| 3 | Step-up (shared) | `src/shared/middlewares/core/`, `src/shared/utils/auth/` | every route behind a strong step-up | none | final (rev 1) |
| 4 | Organization API key | `src/domains/tenancy/sub-domains/organization/organization-api-key/` | 6 | § 3 | final (rev 1) |
| 5 | Organization settings and sign-in | `src/domains/tenancy/sub-domains/organization/organization-settings/`, `src/domains/auth/shared/` | 1 + the three sign-in completions | § 3 | final (rev 1) |

Domain total: 0 routes added, 0 removed; the six API key routes, PATCH settings, every strong step-up route and the sign-in completions change what they answer. Tables without routes: `app.contacts` (its email check, § 1). Rules across sub-domains: the uniform method → status policy, the error shape (`reason` is the stable field) and the idempotency contract stay as they are.

## 1. Contact (email check)

Folder: `src/domains/app/sub-domains/contact/` · Status: **final (rev 1, confirmed 2026-12-19)** ([D20](decisions.md))

### 1.1 Decisions

- **CE1** — the email a person types to an automation's email question is saved only when it passes the real-world shape: whole ≤ 254, one `@`, the name part 1–64 of `[a-z0-9._%+-]` with no dot at either end and no `..`, the domain two or more labels of 1–63 `[a-z0-9-]` with a letter or digit at both ends, ending in letters (2–63) or punycode `xn--…` ([D8](decisions.md)). Today: `qa@-example.com`, `qa@example-.com` and a 70-letter label are saved.
- **CE2** — the database check `chk_contacts_email` accepts a punycode ending ([D9](decisions.md)). Today: it would refuse `qa@xn--80ak6aa92e.xn--p1ai`.
- **CE3** — sign-up and invite emails keep their own rule ([D10](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

`app.contacts.email`: the check `chk_contacts_email` is widened (two migrations: `NOT VALID`, then `VALIDATE`). No column, index or policy changes.

### 1.4 Permissions

None changed.

### 1.5 Common to every route

No route.

### 1.6 Objects returned

No change. The comment report keeps showing the email as saved (bug #46's first fix).

### 1.7 Routes

None. The automation run's email answer (background work) asks again for a refused email, as today.

### 1.8 Request details

None.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

Rows saved before the fix keep their value (the check is widened, not tightened).

### 1.11 Code changes

- **CEC1** — `normalizeContactEmail` holds the real-world rule (CE1); `CONTACT_EMAIL_PATTERN` and two migrations widen `chk_contacts_email` (CE2); the unit table and the email-answer test (R1).

### 1.12 Nested sub-domains

None.

## 2. Automation run, backfill and the Instagram webhook intake

Folders: `automation/automation-run/`, `automation/automation-backfill/`, `instagram-webhook/` · Status: **final (rev 1, confirmed 2026-12-19)** ([D20](decisions.md))

### 2.1 Decisions

- **NA1 (#15)** — a keyword comment whose time is at or before the contact's `opted_out_at` is passed over as `opted_out`: no clear, no run ([D11](decisions.md)). Today: any keyword comment clears the opt-out, so the go-live read's re-check of an old comment undoes her STOP and DMs her.
- **NA2 (#16)** — the missed-comments read (go-live read, "Answer missed comments") re-checks a comment with no comment log when its own webhook event was `processed`, beside the "only ever `nothing_matched`" ones ([D12](decisions.md)). Today: a comment from a time when no comment automation was live has no log and is never re-checked. The engine stays channel-neutral: the automation side lists logged comments, the Instagram side reads its own events.
- **NA3 (#19)** — a re-check event leaves `comment_count` as it was ([D13](decisions.md)). Today: each re-check adds one.

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed. Reads: `app.automation_comment_logs` (grouped per comment as today), `app.instagram_webhook_events` (the original events' status, by event key within the read window).

### 2.4 Permissions

None changed.

### 2.5 Common to every route

No route.

### 2.6 Objects returned

The read's counts keep their meaning: a comment re-checked under NA2 counts as queued like any other re-check.

### 2.7 Routes

None changed. `POST /app/automations/{automation_id}/go-live` and the past-comments read route already promise these comments are answered; they now are.

### 2.8 Request details

None.

### 2.9 Errors

None new.

### 2.10 Rules worth knowing

A comment whose event is still waiting is left to that event; a skipped one is not re-checked; a comment with any log other than `nothing_matched` stays out.

### 2.11 Code changes

- **NAC1** — the comment gate compares the comment's time with `opted_out_at` (NA1, R2).
- **NAC2** — the backfill lists logged comments with whether every log was `nothing_matched`; the past-comment read adds the unlogged ones whose own event was `processed` (NA2, R3).
- **NAC3** — one re-check key marker shared by the read and the intake; the contact skips the count for a re-check (NA3, R4).

### 2.12 Nested sub-domains

None (automation-run and automation-backfill are nested in automation; their changes are listed above).

## 3. Step-up (shared)

Folders: `src/shared/middlewares/core/recent-step-up.middleware.ts`, `src/shared/utils/auth/recent-step-up.util.ts` · Status: **final (rev 1, confirmed 2026-12-19)** ([D21](decisions.md))

### 3.1 Decisions

- **SU1 (C1, #27)** — every strong step-up refusal is 403 `errors:strongStepUpRequired` with reason `strong_step_up_required`; when this session's window is `provisional_mfa` the reason is `email_code_step_up_required` ([D14](decisions.md)). Today: no reason, and the text says a 2FA code works when a 2FA app added less than 3 days ago does not.

### 3.2 Open questions

None.

### 3.3 Tables and relations

None.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

Every route with `requireStrongRecentStepUpPreHandler` or `requireStrongRecentStepUpWhenBodyHas`: `auth` (sessions, MFA, passkeys, sign-in ways, email change), `user` (admin status edit and the two super-admin routes), the API key create and rotate, and (§ 5) PATCH settings with `security_policy`.

### 3.6 Objects returned

No change to success bodies.

### 3.7 Routes

No route added; the refusal above changes on each.

### 3.8 Request details

None.

### 3.9 Errors

- 403 `strong_step_up_required` — `errors:strongStepUpRequired` (en: "This action needs a fresh confirmation: a passkey, your 2FA code, or an email code if you have no 2FA app or added it less than 3 days ago.").
- 403 `email_code_step_up_required` — the same message.
- `recent_step_up_required` (the weaker gate) unchanged.

### 3.10 Rules worth knowing

The shared middleware reads only the session's window, never the 2FA table: a first refusal with no window says `strong_step_up_required`; after a provisional app code it says `email_code_step_up_required`, so the website never loops on the app code.

### 3.11 Code changes

- **SUC1** — the strong preHandler reads the session's window factor and throws with the reason (SU1); `errors.json` en + es; the route descriptions that said "no `reason`" (R5).

### 3.12 Nested sub-domains

None.

## 4. Organization API key

Folder: `src/domains/tenancy/sub-domains/organization/organization-api-key/` · Status: **final (rev 1, confirmed 2026-12-19)** ([D22](decisions.md))

### 4.1 Decisions

- **AK1 (C2, #29)** — every API key object carries `can_manage` ([D16](decisions.md)). Today: absent; the website shows Rotate and Revoke on keys the caller can never change.
- **AK2 (C2, #29)** — the refusal for a key whose creator outranks the caller is 403 `errors:apiKeyCreatorOutranksCaller`, reason `api_key_creator_outranks_caller`. Today: the member message `errors:cannotManageMemberWithPermissionsNotHeld`, no reason.
- **AK3 (C3, #22)** — rotating a key whose `expires_at <= now` is 409 `errors:apiKeyExpired`, reason `api_key_expired`; nothing is deleted ([D15](decisions.md)). Today: the expired key is deleted and a dead key (same past expiry) is made.

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed.

### 4.4 Permissions

None changed.

### 4.5 Common to every route

The role ordering (B2-11) is unchanged; `can_manage` is computed from the same rule.

### 4.6 Objects returned

The API key object gains `can_manage: boolean`.

### 4.7 Routes

- `GET /api/v1/tenancy/organization/api-keys` — each item carries `can_manage`.
- `GET /api/v1/tenancy/organization/api-keys/{api_key_id}` — carries `can_manage`.
- `POST /api/v1/tenancy/organization/api-keys` — `api_key.can_manage: true`; the strong step-up refusal per § 3.
- `PATCH /api/v1/tenancy/organization/api-keys/{api_key_id}` — carries `can_manage`; AK2.
- `DELETE /api/v1/tenancy/organization/api-keys/{api_key_id}` — AK2.
- `POST /api/v1/tenancy/organization/api-keys/{api_key_id}/rotate` — `api_key.can_manage: true`; AK2, AK3; the strong step-up refusal per § 3.

### 4.8 Request details

None changed.

### 4.9 Errors

- 403 `api_key_creator_outranks_caller` — en: "This key was made by someone with a higher role. Ask them to change it."
- 409 `api_key_expired` — en: "This key has expired. Create a new key instead."

### 4.10 Rules worth knowing

Order on rotate: step-up (§ 3) → the role ordering (AK2) → expired (AK3) → the retire. An API key caller's held set is its scopes, as today.

### 4.11 Code changes

- **AKC1** — one "holds every code" predicate in `assert-grantable-permissions.util.ts`; the key service computes `can_manage` with it and throws the key refusal (AK1–AK2, R7).
- **AKC2** — rotate refuses an expired key before the retire (AK3, R6).
- **AKC3** — the serializer, types, route descriptions and the overview (R6, R7).

### 4.12 Nested sub-domains

None.

## 5. Organization settings and sign-in

Folders: `organization/organization-settings/`, `src/domains/auth/shared/` · Status: **final (rev 1, confirmed 2026-12-19)** ([D23](decisions.md))

### 5.1 Decisions

- **OS1 (C4, #28)** — a PATCH that carries `security_policy` needs a recent strong step-up (§ 3; an API key is refused), the Owner (403 `owner_only`), and to set `mfa_required: true` a session that proved 2FA (403 `mfa_required`) ([D17](decisions.md), [D19](decisions.md)). Today: `organization:update` alone, so an Admin or an API key can turn the rule on and lock the Owner out.
- **OS2 (C4, #28)** — sign-in of a person without 2FA in a team that requires it issues a session whose token leaves that team out; the team stays closed (403 `mfa_required`) until 2FA is set up ([D18](decisions.md)). Today: `{ mfa_required: true }` with a 2FA step that offers no method — a dead end.

### 5.2 Open questions

None.

### 5.3 Tables and relations

None changed.

### 5.4 Permissions

`organization:update` stays the route's permission; the Owner rule is a service check on the field.

### 5.5 Common to every route

A body without `security_policy` is unchanged.

### 5.6 Objects returned

No change.

### 5.7 Routes

- `PATCH /api/v1/tenancy/organization/settings` — OS1.
- The sign-in completions (`POST /auth/email/login`, the OAuth callbacks `GET /auth/oauth/{provider}/callback` and `POST /auth/oauth/apple/callback`, `POST /auth/webauthn/authenticate/verify`) — OS2.
- `POST /api/v1/auth/switch-to-organization` — unchanged: 403 `mfa_required` for a session that has not proved 2FA.

### 5.8 Request details

None changed.

### 5.9 Errors

- 403 `strong_step_up_required` / `email_code_step_up_required` (§ 3).
- 403 `owner_only` — `errors:onlyOwnerCanChangeSecurityPolicy`, en: "Only the owner can change the team's security rules."
- 403 `mfa_required` — `errors:organizationMfaRuleNeedsOwnMfa`, en: "Set up two-factor authentication and sign in with it before you require it for the team."

### 5.10 Rules worth knowing

The rule that leaves an unmet MFA team out of a token is one function, used by refresh and sign-in. A person with 2FA in such a team still gets the 2FA step at sign-in, never skipped on a trusted device.

### 5.11 Code changes

- **OSC1** — PATCH settings gains `requireStrongRecentStepUpWhenBodyHas('security_policy')`; the service checks the Owner (the organization service's owner check, shared) and the caller's own 2FA (OS1, R8).
- **OSC2** — `withoutUnmetOrganizationMfa` moves to the MFA policy module; `completeFirstFactorAuth` asks for the 2FA step only from a person with 2FA and leaves an unmet team out of the token (OS2, R8).

### 5.12 Nested sub-domains

None.
