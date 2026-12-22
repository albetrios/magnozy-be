# Magnozy API — final routes, sub-domain by sub-domain — fix-account-disconnect-readd-2026-12-21-srty

**Route review final — 2026-12-21.** Every sub-domain in scope is confirmed ([D12](decisions.md)); magnozy-fe's iteration of the same name may build against these routes now.

The route review for a fix: no route, table, permission or status is added or removed, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-route-schema-doc-guard`, `be-rls-tenant-isolation-guard`, `be-test-generator`, `be-tsdoc-export-guard`, the naming rules).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Channel account (with the automation write it calls) | `src/domains/app/sub-domains/channel-account/` (+ `automation/automation.repository.ts`) | 1 (behaviour) + business disconnect through its revoke helper | none | final (rev 1, confirmed 2026-12-21) |
| 2 | Channel connection | `src/domains/app/sub-domains/channel-connection/` | 2 (callback output; business disconnect description) | none | final (rev 1, confirmed 2026-12-21) |

Domain total: 0 routes added, 0 removed, 3 routes change behaviour. Code layout: unchanged. Tables without routes: `app.automations` gets one new write (live → paused by account). Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay. Connections: a connection holds accounts; an account holds automations — unchanged.

## 1. Channel account

Folder: `src/domains/app/sub-domains/channel-account/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D12](decisions.md))

### 1.1 Decisions

- **DA1** (bug 10, [D3](decisions.md)) — revoking an account pauses its `live` automations in the same unit. Today: `revokeAccount` (the one helper of `disconnectAccount` and `revokeAccountsOfConnection`, i.e. both disconnect paths, [D7](decisions.md)) revokes and clears the Instagram extension only; route 8's description says "Automations stay live".
- **DA2** — the pause is the owner's `keep` pause ([D6](decisions.md)): status `paused`, health cleared, the 10-second lock started, `updated_at` moved, the last editor kept ([D9](decisions.md)); no lock check before it ([D8](decisions.md)); no starter-question sync ([D10](decisions.md)).
- **DA3** — the write lives in the automation repository (one guarded update by organization + channel account, `status = 'live'` and not deleted), called from the channel account service as the sending services already use `AutomationRepository` within the app domain (reuse; no new port).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. `app.automations` gets one more writer (DA3), organization-scoped (both keys in the WHERE; RLS as today).

### 1.4 Permissions

None changed (`channel-account:manage`).

### 1.5 Common to every route

As today.

### 1.6 Objects returned

No change (204 bodies).

### 1.7 Routes

| # | Route | Change |
| --- | --- | --- |
| RC-3 | `DELETE /api/v1/app/social/channel-accounts/{channel_account_id}` | the account's live automations paused in the commit (DA1); description updated |

### 1.8 Request details

None changed.

### 1.9 Errors

Unchanged: a repeat disconnect answers 404 `channel_account_not_found` and pauses nothing (the revoke runs first and returns `null`).

### 1.10 Rules worth knowing

Re-adding the account (pick or reconnect) never changes automation status — the owner resumes. Automations of other accounts are untouched.

### 1.11 Code changes

- **CAC1**: `AutomationRepository.pauseLiveOfChannelAccount({ organizationId, channelAccountId })` — the guarded bulk update; TSDoc.
- **CAC2**: `ChannelAccountService.revokeAccount` calls it after a successful revoke; the `disconnectAccount` TSDoc ("Automations … stay") updated.
- **CAC3**: route 8's description in `channel-account.routes.ts`; the channel-account overview where it says automations stay.
- **CAC4**: tests — an integration test: disconnect pauses only live automations of that account (draft, paused, other account unchanged); a business disconnect pauses every account's live automations; a matching comment after re-add starts no run (or the engine's live-only candidate list returns none).

### 1.12 Nested sub-domains

None touched.

## 2. Channel connection

Folder: `src/domains/app/sub-domains/channel-connection/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D12](decisions.md))

### 2.1 Decisions

- **DC1** (bug 7, [D4](decisions.md), [D11](decisions.md)) — the callback answers `outcome: reconnected` and `is_reconnect: true` only when the business had a live connection before the login (`isBusinessConnected`, read once before the commit and reused by the nothing-shared check). Today: `isReconnect` is "the upsert updated an existing row", revoked included, so a revoked business answers `reconnected` with 0 reconnected accounts. The row and its public id are still reused; the audit event follows `is_reconnect`.
- **DC2** (bug 10) — "Disconnect business" pauses through the account sub-domain's revoke helper (DA1); only its description changes here.

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed.

### 2.4 Permissions

None changed.

### 2.5 Common to every route

As today; the callback keeps `X-Idempotency-Key` (`channel-connect:<state>`).

### 2.6 Objects returned

Channel connect result: same shape; `outcome` / `is_reconnect` per DC1.

### 2.7 Routes

| # | Route | Change |
| --- | --- | --- |
| RC-1 | `POST /api/v1/app/social/channel-connections/{provider}/callback` | output per DC1; description says when `reconnected` is answered |
| RC-2 | `DELETE /api/v1/app/social/channel-connections/{channel_connection_id}` | description: the accounts' live automations are paused (DC2) |

### 2.8 Request details

None changed.

### 2.9 Errors

Unchanged. A login sharing nothing for a revoked business still answers 422 `provider_no_accounts_shared` (the same check).

### 2.10 Rules worth knowing

A reconnect started from a bound connection (route 40) always has a live connection, so it stays `reconnected`.

### 2.11 Code changes

- **CCC1**: `ChannelConnectionService.connect` reads `isBusinessConnected` once, passes it to `assertLoginAcceptable` and uses it with the upsert's flag for `outcome` / `is_reconnect`; TSDoc.
- **CCC2**: the callback's and business disconnect's descriptions in `channel-connection.routes.ts`; the channel-connection overview where it describes the outcome.
- **CCC3**: tests — the callback answers `connected` for a business whose only account was disconnected (that account `free`), and `reconnected` for a live business.

### 2.12 Nested sub-domains

None touched.
