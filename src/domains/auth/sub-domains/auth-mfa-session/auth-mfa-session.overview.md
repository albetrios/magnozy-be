`src/domains/auth/sub-domains/auth-mfa-session/`

# MFA challenge ticket store

Parent: [auth](../../auth.overview.md)

## Purpose

Redis-backed store for the short-lived "user has proven primary credential, awaiting second factor" tickets that bridge primary auth and second-factor verification. `completeFirstFactorAuth` (`src/domains/auth/shared/complete-first-factor-auth.ts`) mints a ticket after any first factor — email code, OAuth or a [auth-webauthn](../auth-webauthn/auth-webauthn.overview.md) passkey — when the user has MFA enabled (and the browser is not a [trusted device](../auth-trusted-device/auth-trusted-device.overview.md)) or belongs to an organization that requires it; the [auth-mfa](../auth-mfa/auth-mfa.overview.md) login-verify step (TOTP or recovery code) consumes it. The first-factor handlers also write the ticket into the httpOnly `mfa_challenge` cookie (path `/api/v1/auth/mfa`, `Max-Age` = the TTL — feat-launch-ui-api-gaps § 4), so after a reload `GET /auth/mfa/challenge` can read it (`readMfaSession`) and `POST /auth/mfa/login` can take it when the body has no `mfa_session_token`.

## Key invariants

- **Stored shape**: `mfa:session:<token>` (a random 32-byte hex token) holds only `{ user_public_id, expires_at }` — no privileges are granted until the second factor passes. `expires_at` (ISO, mint time + TTL) is what the challenge read answers; a ticket minted before it existed answers from the key's remaining time (`PTTL`).
- **TTL exactly `MFA_SESSION_TTL_SECONDS`** (5 min). Tickets cannot be refreshed — a slow user must restart login.
- **Single-use**: the login-verify step reads the ticket with an atomic `GETDEL` before it checks the code, so the first submission consumes it whether the code is right or wrong; a replay, or a retry after a wrong code, yields 401 and the user restarts login.
- **Read without spending**: `readMfaSession` (behind `GET /auth/mfa/challenge`) is a plain `GET` — never `GETDEL` or `DEL`, never a TTL change — so reading the pending step any number of times leaves it finishable and never extends it.
- **Token length**: `MFA_SESSION_TOKEN_MAX_LENGTH` (128) caps the body field and the cookie alike; a longer value never reaches Redis.
- **Bound to the user only**: the ticket records no IP address or user agent, and none is checked on submission — possession of the token within its TTL is the whole binding.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> issued: primary credential ok, MFA required
  issued --> issued: challenge read (GET, never spent)
  issued --> consumed: second factor submitted (right or wrong)
  issued --> expired: 5 min TTL passes
  consumed --> [*]
  expired --> [*]
```

## Failure modes

- **Missing, expired or already-consumed ticket** → 401 `errors:mfaInvalidOrExpiredSession`, reason `mfa_session_invalid`.
- **Malformed stored payload** (not JSON, no `user_public_id`, or a non-string `expires_at`) → 401 `errors:mfaInvalidOrExpiredSession`, reason `mfa_session_invalid`; the entry is consumed all the same.
- **Read of a missing, expired or malformed ticket** → `readMfaSession` answers `null` (nothing is deleted); the challenge read turns that into 404 `mfa_challenge_not_found` and clears the cookie.

## Policy constants

- `MFA_SESSION_TTL_SECONDS = 300` — also the `mfa_challenge` cookie's `Max-Age`
- `MFA_SESSION_TOKEN_MAX_LENGTH = 128` — in `src/shared/constants/security.constants.ts` (the body schema and the cookie reader both read it)
