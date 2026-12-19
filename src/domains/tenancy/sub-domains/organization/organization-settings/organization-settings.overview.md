`src/domains/tenancy/sub-domains/organization/organization-settings/`

# Organization settings (nested resource)

Parent: [organization](../organization.overview.md)

## Purpose

Read/write service for the per-organization settings row — email-notification toggle, default locale and the security policy (MFA-required flag) — exposed under the active-organization resource (`/tenancy/organization/settings`). Also provides two unscoped helpers consumed during authentication, before any tenant context exists.

## Layout

- `organization-settings.controller.ts` / `organization-settings.service.ts` — thin HTTP + application layer
- `organization-settings.repository.ts` / `organization-settings.schema.ts` — persistence for the settings row
- `organization-settings.dto.ts` / `organization-settings.validator.ts` / `organization-settings.serializer.ts` / `organization-settings.types.ts` — request/response shaping
- `i18n-locale.cache.ts` — cached default-locale lookup used by the i18n middleware
- `organization-mfa-policy.ts` — cached (60 s Redis, falls back to Postgres on a Redis error) "does this organization require MFA?" lookup, read at organization switch, refresh and every organization-permission check
- `organization-mfa-active-organization.ts` — `withoutUnmetOrganizationMfa`: the organization a new token may carry for a session that has not proved 2FA (an organization requiring it is swapped for the personal organization, else none) — used by refresh and by the first-factor sign-in of a person without 2FA (fix-lane-seven-edge-cases #28)
- `seed/` — seed contribution for settings rows
- `__tests__/unit/` — validator/serializer/service unit suites

## Key invariants

- PATCH semantics: only provided fields change (`omitUndefined` in the service); the settings row is lazily upserted on first write, so an organization without a row behaves as all-defaults.
- `resolveDefaultLocaleForOrganization` (falls back to `'en'`), `userHasOrganizationRequiringMfa` and `organizationRequiresMfa` intentionally run **without** organization RLS context — they execute at login/i18n/authorization time before the tenant GUC is set (the MFA ones through the SECURITY DEFINER resolvers `tenancy.user_has_organization_requiring_mfa` / `tenancy.organization_requires_mfa`); every other read/write is organization-scoped.
- **`mfa_required` holds after login, not only at it**: an organization requiring MFA admits only a session that has proved a second factor (`auth.sessions.mfa_verified_at`, mirrored in the access token's `amr: ['mfa']`). Organization switch refuses an unverified session (403, reason `mfa_required`), refresh stops minting that organization into its token, and `requireOrganizationPermission` refuses an unverified token on every organization route. A PATCH of `security_policy` drops the cached policy, so turning `mfa_required` on applies to existing sessions on their next request.
- **Who may write `security_policy`** (fix-lane-seven-edge-cases #28 ACC-4): a body that carries it needs, after `organization:update`, a recent **strong** step-up on this session (route preHandler `requireStrongRecentStepUpWhenBodyHas('security_policy')` — 403 `strong_step_up_required` / `email_code_step_up_required`; an API key is refused), the organization **Owner** (403 `owner_only`, `errors:onlyOwnerCanChangeSecurityPolicy`), and, to set `mfa_required: true`, a token carrying `amr: ['mfa']` from an account that holds 2FA now (`users.is_mfa_enabled`, read only for that body — a token minted before the last 2FA method was removed is refused; 403 `mfa_required`, `errors:organizationMfaRuleNeedsOwnMfa`) — so the Owner cannot lock themself out with their own rule. A body without it (locale, email notifications) is unchanged.
- **A person without 2FA is never locked out by the rule**: sign-in (email code, Google/Apple, passkey) skips the 2FA step they could not pass and leaves the team out of the token (`withoutUnmetOrganizationMfa`); the team stays closed (switch and every team route: 403 `mfa_required`) until they set up 2FA, whose confirmation marks the session as having proved it. A person with 2FA in such a team still gets the 2FA step, never skipped on a trusted device.
- **`mfa_required` is a boolean or absent**: enforcement reads only `security_policy.mfa_required === true`, so the PATCH refuses any other value (`"true"`, `1`, `"yes"`, `null`) with 400 `errors:validation.mfaRequiredNotBoolean` on `security_policy` rather than save a switch that shows as on and enforces nothing. Other keys keep the scalar union. A non-boolean stored before this rule stays as it is and reads as off until the organization saves the setting again.
