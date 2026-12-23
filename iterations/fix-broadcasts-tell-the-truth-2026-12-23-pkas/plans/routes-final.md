# Magnozy API — final routes, sub-domain by sub-domain — fix-broadcasts-tell-the-truth-2026-12-23-pkas

**Route review final — 2026-12-23.** Every sub-domain is confirmed; the frontend may kick off on these routes.

The route review for a fix: no route, table or permission is added. This plan owns the contract with magnozy-fe's sibling iteration (C1–C5).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Broadcast | `src/domains/app/sub-domains/broadcast/` | 7 | none | final (rev 1) |
| 2 | Broadcast recipient (nested in 1) | `src/domains/app/sub-domains/broadcast/broadcast-recipient/` | 0 | 1 | final (rev 1) |
| 3 | Channel account | `src/domains/app/sub-domains/channel-account/` | 1 | 1 | final (rev 1) |
| 4 | Channel connection | `src/domains/app/sub-domains/channel-connection/` | 1 | 3 | final (rev 1) |

Domain total: 0 routes added, 0 removed; nine change what they take or answer. Rules across sub-domains: the uniform method → status policy, the error shape (`reason` is the stable field), the idempotency contract, row-level security and the database-context rules stay as they are.

**The contract with the website (C1–C5):**

- **C1 (bugs 16, 17)** — `POST /app/broadcasts/{broadcast_id}/send` takes an optional `replaces_broadcast_id`: the scheduled or waiting broadcast this draft replaces, on the same account. In one step it is cancelled and the draft is sent; on any refusal nothing changes. `409 broadcast_already_started` when it is `sending` or `done`; `409 transition_not_allowed` when it is a draft or cancelled; `404 broadcast_not_found` when it is absent, deleted, another account's or another organization's.
- **C2 (bug 17)** — `POST /app/broadcasts/{broadcast_id}/cancel` takes an optional `only_if_not_started` (default `false`): with `true`, a `sending` or `done` broadcast answers `409 broadcast_already_started` and goes on.
- **C3 (bug 16)** — `segment_id` of a Broadcast is `null` once its segment is deleted; `conditions` holds the copy it sends to.
- **C4 (bugs 22, 23)** — `numbers.sent` includes the people whose message Instagram took without a clear answer; `numbers.unconfirmed` says how many of `sent` they are; `numbers.taps` is the number of people who tapped or opened a tracked link.
- **C5 (bugs 19, 26)** — `cancel_reason` may be `disconnected`. `sending_stop` is `null` or `{ reason, stop_until }`: Instagram's stop of the account's broadcasts, while this one is `sending` or `waiting_for_chats`; `stop_until` is `null` when the owner must act.

## 1. Broadcast

Folder: `src/domains/app/sub-domains/broadcast/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D20](decisions.md))

### 1.1 Decisions

- **BT1 (bug 16)** — the send replaces a scheduled or waiting broadcast in its own unit ([D8](decisions.md)). Today: the website cancels first and saves second.
- **BT2 (bug 16)** — a deleted segment is no longer named by the broadcast ([D9](decisions.md)). Today: its id is answered and then refused.
- **BT3 (bug 17)** — the guarded cancel ([D10](decisions.md), [D11](decisions.md)). Today: a cancel stops a broadcast that just started.
- **BT4 (bug 19)** — `disconnected` ends the active broadcasts of a disconnected account; the end duty does the same for one it finds ([D12](decisions.md), [D13](decisions.md)).
- **BT5 (bug 26)** — `sending_stop` on the object ([D17](decisions.md), [D18](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

`app.broadcasts`: `unconfirmed` added (a whole number, 0 by default, never above `sent`); `cancel_reason` takes `disconnected`. See [db-changes.md](db-changes.md).

### 1.4 Permissions

None changed: reads `automation:read`, send and cancel `automation:update`.

### 1.5 Common to every route

As today: team organizations, the `org` claim, the idempotency key on send and cancel.

### 1.6 Objects returned

The Broadcast object: `numbers.unconfirmed` and `sending_stop` added; `segment_id` as C3.

### 1.7 Routes

`GET /app/broadcasts` (RC-1), `GET /app/broadcasts/{broadcast_id}` (RC-2), `POST …/send` (RC-3), `POST …/cancel` (RC-4); create, update and duplicate (RC-5 to RC-7) answer the same object.

### 1.8 Request details

`send`: `replaces_broadcast_id` optional. `cancel`: `only_if_not_started` optional; an absent or empty body cancels as today. Both strict.

### 1.9 Errors

`409 broadcast_already_started` — new, with its message in every server locale.

### 1.10 Rules worth knowing

The replaced broadcast is locked and checked in the unit that sends the draft, so a start at the same moment either waits and finds it cancelled, or wins and the draft stays a draft. After `stop_until` passes, `sending_stop` is `null`: the lane tries again.

### 1.11 Code changes

- **BTC1** — dto, validator, service, repository view, i18n, route descriptions, tests (R1).
- **BTC2** — the guarded cancel and its tests (R2).
- **BTC3** — the cancel by account, the end duty's read, the check in a migration (R3).
- **BTC4** — the lane's stop in the view, the serializer (R6).

### 1.12 Nested sub-domains

Section 2.

## 2. Broadcast recipient (nested in Broadcast)

Folder: `src/domains/app/sub-domains/broadcast/broadcast-recipient/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D20](decisions.md))

### 2.1 Decisions

- **BR1 (bug 22)** — an `unknown` result adds to `sent` and `unconfirmed`; a late proof takes it out of `unconfirmed` only ([D14](decisions.md)). Today: it adds to no number, and a late proof adds to `sent`.
- **BR2 (bug 23)** — `taps` moves only when the person's row takes its first tap or link opening ([D16](decisions.md)). Today: every button tap adds one and a link opening adds none.
- **BR3 (bugs 22, 23)** — one recount of the kept broadcasts ([D15](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed; the numbers are the parent's.

### 2.4 Permissions

None changed.

### 2.5 Common to every route

As today.

### 2.6 Objects returned

None changed.

### 2.7 Routes

`GET …/recipients` keeps its shape and its filters.

### 2.8 Request details

None.

### 2.9 Errors

None.

### 2.10 Rules worth knowing

A person whose answer was unclear is still never sent the broadcast again. The row is written before the parent's number, as every other result does, so the lock order stays one.

### 2.11 Code changes

- **BRC1** — the numbers, the migration's recount, tests (R4). **BRC2** — the tap, the link opening, the recount, tests (R5).

## 3. Channel account

Folder: `src/domains/app/sub-domains/channel-account/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D20](decisions.md))

### 3.1 Decisions

- **CA1 (bug 19)** — revoking an account cancels its active broadcasts in the same unit, beside the pause of its automations ([D12](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed (`channel-account:manage`).

### 3.5 Common to every route

As today.

### 3.6 Objects returned

None changed.

### 3.7 Routes

`DELETE /app/social/channel-accounts/{channel_account_id}` (RC-8).

### 3.8 Request details

None.

### 3.9 Errors

None.

### 3.10 Rules worth knowing

A pause is not a disconnect: a paused account keeps its broadcasts and sends them on Resume.

### 3.11 Code changes

- **CAC1** — one step in the one revoke helper (R3).

### 3.12 Nested sub-domains

None.

## 4. Channel connection

Folder: `src/domains/app/sub-domains/channel-connection/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D20](decisions.md))

### 4.1 Decisions

- **CC1 (bug 19)** — disconnecting a business goes through the same revoke helper, so its accounts' broadcasts end too.

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed.

### 4.4 Permissions

None changed.

### 4.5 Common to every route

As today.

### 4.6 Objects returned

None changed.

### 4.7 Routes

`DELETE /app/social/channel-connections/{channel_connection_id}` (RC-9).

### 4.8 Request details

None.

### 4.9 Errors

None.

### 4.10 Rules worth knowing

None beyond section 3.

### 4.11 Code changes

- **CCC1** — a test of the business disconnect (R3).

### 4.12 Nested sub-domains

None.
