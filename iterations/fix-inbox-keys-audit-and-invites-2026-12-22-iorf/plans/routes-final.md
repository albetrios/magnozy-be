# Magnozy API — final routes, sub-domain by sub-domain — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

**Route review final — 2026-12-22.** Every sub-domain is confirmed; the frontend may kick off on these routes.

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour. This plan owns the contract with magnozy-fe's sibling iteration (C1–C4, [D6](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Instagram conversation message | `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` | 2 | none | final (rev 1) |
| 2 | Organization API key | `src/domains/tenancy/sub-domains/organization/organization-api-key/` | 1 | none | final (rev 1) |
| 3 | Audit | `src/domains/audit/` | 2 | none | final (rev 1) |
| 4 | Membership invitation | `src/domains/tenancy/sub-domains/membership/membership-invitation/` | 3 | 3 (the owner's order) | final (rev 1) |

Domain total: 0 routes added, 0 removed; eight routes change what they answer. Rules across sub-domains: the uniform method → status policy, the error shape (`reason` is the stable field), the idempotency contract, row-level security and the database-context rules stay as they are.

**The contract with the website (C1–C4):**

- **C1 (bug 12)** — the server sends a conversation's replies one at a time and answers each with its own `sent_at`; the thread's order is `sent_at`, newest first, then the id. `503 instagram_unavailable` still means that nothing was sent.
- **C2 (bug 34)** — an API key carries `status` (`ACTIVE` or `REVOKED`) in the list and the detail; `PATCH … { "status": "ACTIVE" }` turns it on; `POST …/rotate` of a turned-off key answers `409` `api_key_revoked`.
- **C3 (bug 36)** — an audit row's `created_at` is the time of the event.
- **C4 (bug 38)** — the preview's `state` is `revoked` for the first invite of a person invited again; accept and decline answer `invitation_revoked`.

## 1. Instagram conversation message (team reply and retry)

Folder: `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D16](decisions.md))

### 1.1 Decisions

- **IM1 (bug 12)** — a team reply and a retry run one at a time per conversation, under the existing `withRedisLock` with one key per conversation ([D9](decisions.md)). Today: every send calls Instagram at once, so a slow first reply arrives after the second.
- **IM2 (bug 12)** — `sent_at` (and a retry's new `sent_at`) is stamped after the lock is taken, so the thread's order is the order Instagram got them.
- **IM3 (bug 12)** — no turn within 15 seconds → `503 instagram_unavailable`, nothing saved, nothing sent; a transient Redis error on taking the lock lets the reply through (`failOpen`) ([D10](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. `app.instagram_conversation_messages.sent_at` is written at the reply's turn.

### 1.4 Permissions

None changed (`contact:update`, team organization, a member or an API key as today).

### 1.5 Common to every route

The idempotency key, the reply window, the hand-over rule and the settlement stay as they are.

### 1.6 Objects returned

No shape change.

### 1.7 Routes

`POST …/messages` (RC-1), `POST …/messages/{instagram_message_id}/retry` (RC-2).

### 1.8 Request details

None.

### 1.9 Errors

None new: `503 instagram_unavailable` also answers a reply whose turn did not come. It means what it means today: nothing reached Instagram, sending again is safe.

### 1.10 Rules worth knowing

The guards, the reads and the file's Meta id come before the lock; inside it are the stamp, the save, Meta's send and the settlement. The lock outlives the longest send (two 10-second Meta calls), and no database connection is held while a reply waits.

### 1.11 Code changes

- **IMC1** — the reply and the retry wrapped in one private helper of the message service; unit tests of the order, the stamp, the 503 and another conversation; an integration test with a slow first send (R1).

### 1.12 Nested sub-domains

None.

## 2. Organization API key (rotate)

Folder: `src/domains/tenancy/sub-domains/organization/organization-api-key/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D16](decisions.md))

### 2.1 Decisions

- **AK1 (bug 34)** — rotating a key whose status is `REVOKED` answers `409` with the reason `api_key_revoked`; the key is untouched and no key is made ([D11](decisions.md)). Today: it is retired and replaced by a fresh `ACTIVE` key with the same scopes.

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed.

### 2.4 Permissions

None changed (`api-key:manage`, the step-up and the creator-rank check, as today and in the same order).

### 2.5 Common to every route

As today.

### 2.6 Objects returned

No shape change; the list and the detail already carry `status` (`ACTIVE` or `REVOKED`).

### 2.7 Routes

`POST …/api-keys/{api_key_id}/rotate` (RC-3).

### 2.8 Request details

None.

### 2.9 Errors

`409` `api_key_revoked` — new, beside the expired key's refusal.

### 2.10 Rules worth knowing

Turning a key on (`PATCH … { "status": "ACTIVE" }`) checks that the caller may give every right the key holds; rotating skipped that check.

### 2.11 Code changes

- **AKC1** — the check in the service's rotate, the message in every server locale, the route description, the overview, the response-codes and frontend docs; unit and route tests (R2).

### 2.12 Nested sub-domains

None.

## 3. Audit (the drain and the list)

Folder: `src/domains/audit/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D16](decisions.md))

### 3.1 Decisions

- **AL1 (bug 36)** — the drain writes the outbox row's `created_at` into `audit.logs.created_at`, to the microsecond ([D12](decisions.md)). Today: the column is left to its default, so every row of a batch carries the time of the drain.
- **AL2 (bug 36)** — a claimed batch is written in the order of the outbox row's time, then its id, so rows that share a time keep their order in the list (which sorts by time, then id). Today: in whatever order the claim returned them.

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

As today.

### 3.6 Objects returned

No shape change; `created_at` now is the event's time.

### 3.7 Routes

`GET /tenancy/organization/audit-logs` (RC-4), `GET /audit/logs` (RC-5).

### 3.8 Request details

None.

### 3.9 Errors

None.

### 3.10 Rules worth knowing

Rows already written keep their times ([D13](decisions.md)). The list, its `from` / `to` filters, its cursor and the export all read `created_at`, so they follow without a change.

### 3.11 Code changes

- **ALC1** — the drain's row builder and its batch order; the drain integration test, the overview (R3).

### 3.12 Nested sub-domains

None.

## 4. Membership invitation (preview, accept, decline)

Folder: `src/domains/tenancy/sub-domains/membership/membership-invitation/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D16](decisions.md))

### 4.1 Decisions

- **MI1 (bug 38)** — the preview answers `revoked` for an accepted invitation whose membership is `invited` again ([D14](decisions.md)). Today: the new invite reuses the membership row, so the first link reads `accepted` for a person who is not in the team.
- **MI2 (bug 38)** — accepting or declining that first invitation answers `invitation_revoked`. Today: `invitation_already_accepted`.

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed. `tenancy.resolve_membership_invitation_preview` is replaced in place (one new migration, `CREATE OR REPLACE`, the same signature, columns and grants).

### 4.4 Permissions

None changed (public, optional bearer; the token hash is the key, as today).

### 4.5 Common to every route

As today.

### 4.6 Objects returned

No shape change.

### 4.7 Routes

`POST …/preview` (RC-6), `POST …/accept` (RC-7), `POST …/decline` (RC-8).

### 4.8 Request details

None.

### 4.9 Errors

None new.

### 4.10 Rules worth knowing

An active or suspended member's accepted invitation keeps `accepted`; an ended membership keeps `revoked` (the rule of 21 December).

### 4.11 Code changes

- **MIC1** — the migration, the open-invitation check of the service, the preview integration test and the accept / decline tests, the type's comment and the overview (R4, after R3).

### 4.12 Nested sub-domains

None.
