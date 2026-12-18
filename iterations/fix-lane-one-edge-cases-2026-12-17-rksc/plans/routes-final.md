# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-one-edge-cases-2026-12-17-rksc

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, the naming rules).

**Route review final** — every sub-domain confirmed 2026-12-17 ([D11–D13](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Shared text checks | `src/shared/utils/validation/`, `src/shared/middlewares/core/` and the DTOs that take free text | behaviour of every free-text route | none | final (rev 1) |
| 2 | Instagram conversation message | `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` | 2 | none | final (rev 1) |
| 3 | Upload | `src/domains/upload/` | 2 + one background job | none | final (rev 1) |

Domain total: 0 routes added, 0 removed, 4 named routes plus every free-text route changing behaviour. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay as they are.

## 1. Shared text checks

Folder: `src/shared/utils/validation/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D11](decisions.md))

### 1.1 Decisions

- **TX1** — a NUL (U+0000) in request text is refused with the 400 validation error, in the shared string helpers. Today: it passes validation and Postgres fails the write with 500. Other option: strip it, as `storable-text.util.ts` does for webhooks ([D6](decisions.md)).
- **TX2** — DTOs that take free text with a bare `z.string()` move to the shared helpers or get the same check. Today: some fields bypass the helpers.
- **TX3** — the emptiness check counts whitespace plus invisible format characters as empty; stored text is not rewritten ([D7](decisions.md)). Today: only whitespace is trimmed.
- **TX4** — the error handler maps SQLSTATE `22021` and `22P05` to 400. Today: they fall to the generic 500.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed.

### 1.4 Permissions

None changed.

### 1.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages.

### 1.6 Objects returned

No change to success bodies.

### 1.7 Routes

No route added; every free-text route changes behaviour as TX1–TX4.

### 1.8 Request details

None changed.

### 1.9 Errors

400 `validation_error` for a NUL or an empty-after-invisible value; 400 for a mapped database byte error.

### 1.10 Rules worth knowing

The check runs before any query; the mapped error is the safety net.

### 1.11 Code changes

- **TXC1** (TX1, TX3): the shared helpers in `validation.util.ts`, with one exported emptiness helper.
- **TXC2** (TX2): the DTOs at the test run's pointers.
- **TXC3** (TX4): `error-handler.middleware.ts` maps the two SQLSTATEs.
- **TXC4**: i18n keys (en first), unit tests for the helpers and the mapping, integration or e2e tests for a team and an inbox or contact path.

### 1.12 Nested sub-domains

None changed.

## 2. Instagram conversation message

Folder: `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D12](decisions.md))

### 2.1 Decisions

- **CM1** — a resend of the same reply after a failed send leaves no second retryable copy and reaches the customer once ([D8](decisions.md)). Today: a 503 frees the idempotency key, the resend makes a new row, and the old row keeps its Retry.
- **CM2** — state, assignment, response time and the analytics response count move only once Instagram accepts the message ([D9](decisions.md)). Today: they move before the send and stay after a failure.
- **CM3** — a later successful Retry applies CM2's changes then.

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed (no column added).

### 2.4 Permissions

`contact:update`, as today.

### 2.5 Common to every route

`X-Idempotency-Key` required, as today.

### 2.6 Objects returned

No change to the message object's shape.

### 2.7 Routes

`POST …/messages` and `POST …/messages/:instagram_conversation_message_id/retry`, behaviour as CM1–CM3.

### 2.8 Request details

None changed.

### 2.9 Errors

As today (503 when Instagram fails; 409/422 as documented).

### 2.10 Rules worth knowing

Writes keep the existing lock order.

### 2.11 Code changes

- **CMC1** (CM1–CM3): `instagram-conversation-message.service.ts` and its repository, with service and e2e tests.

### 2.12 Nested sub-domains

None changed.

## 3. Upload

Folder: `src/domains/upload/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D13](decisions.md))

### 3.1 Decisions

- **UP1** — confirm locks the upload row and moves it only while pending; a confirmed upload answers OK again ([D10](decisions.md)). Today: read-then-write with no lock, and a second confirm can mark it failed.
- **UP2** — delete takes the same lock and removes the object at its real key. Today: it removes only the pending key.
- **UP3** — the tombstone clean-up removes the object at its real key. Today: the pending key only.

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed (the lock is a read `FOR UPDATE`).

### 3.4 Permissions

As today.

### 3.5 Common to every route

As today.

### 3.6 Objects returned

No change to the upload object's shape.

### 3.7 Routes

`POST /api/v1/uploads/:upload_id/confirm`, `DELETE /api/v1/uploads/:upload_id`, behaviour as UP1–UP2.

### 3.8 Request details

None changed.

### 3.9 Errors

As today.

### 3.10 Rules worth knowing

RLS and the database-context rules stay; the clean-up uses its worker database context.

### 3.11 Code changes

- **UPC1** (UP1, UP2): `upload.service.ts` and `upload.repository.ts`.
- **UPC2** (UP3): the tombstone retention processor.
- **UPC3**: e2e tests for two confirms at once and confirm-vs-delete.

### 3.12 Nested sub-domains

None changed.
