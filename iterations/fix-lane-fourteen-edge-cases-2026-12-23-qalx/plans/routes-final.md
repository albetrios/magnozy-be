# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-fourteen-edge-cases-2026-12-23-qalx

The route review for a fix: no route, table, column, index, policy or permission is added, so every section says what changes in behaviour, before → after. Started from `main` `9bd38f8`. Agent-os was checked up front (`be-api-contract-guard`, `be-sql-design-guard`, `be-rls-tenant-isolation-guard`, `be-workers-events`, `be-i18n-message-guard`, the naming rules). One section per contract item; this plan owns the contract with magnozy-fe's sibling iteration (C1–C3, [D6](decisions.md)).

**Route review final — 2026-12-23.** Every sub-domain is confirmed ([D18–D20](decisions.md)); the frontend may kick off on these routes.

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Instagram sending — her name in replies and titles (C1, #12) | `instagram-sending/`, `instagram-sending/instagram-outgoing-message/` | 0 | none | final (rev 1, confirmed 2026-12-23) |
| 2 | Instagram sending — one count month (C2, #10) | `src/worker-containers.ts` (wiring) | 2 | none | final (rev 1, confirmed 2026-12-23) |
| 3 | Broadcast segment — calendar-day windows (C3, #8) | `broadcast/broadcast-segment/` | 4 | none | final (rev 1, confirmed 2026-12-23) |

Domain total: 0 routes added, removed or renamed. Tables without routes: none touched. Code layout: unchanged.

**The contract with the website (C1–C3):**

- **C1 (#12)** — `{name}` is her name, else her username, else left out, in the public reply, every message text and every button title. A title holds at most 20 characters after the fill: her name is cut to the room left. The mention (`@username` and a space) stands before the reply only when `is_public_reply_mention_enabled` is on.
- **C2 (#10)** — no shape change; the DM count moves with every DM sent.
- **C3 (#8)** — a day window in `conditions` (`days`, `within_days`, `last_message_within_days`, `first_seen_within_days`) starts at midnight in the organization's time zone, N − 1 days before today. "First interaction" is `{ "field": "active", "first_seen_within_days": N }`, as saved segments already store it.

## 1. Instagram sending — her name in replies and titles (C1, #12)

Folder: `src/domains/app/sub-domains/instagram-sending/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D18](decisions.md))

### 1.1 Decisions

- **NT1** — the public reply line is filled by the one name fill before the mention is put in front ([D9](decisions.md), [D12](decisions.md)). Today: `instagram-reply-lane.service.ts:689-692` sends the line as written.
- **NT2** — every button title is filled within the 20-character title limit ([D10](decisions.md)). Today: `composeInstagramMessage` passes titles through.
- **NT3** — a title that fills to nothing takes a default title ([D11](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed; `sent_content` stores the titles as sent.

### 1.4 Permissions

None changed.

### 1.5 Common to every route

n/a — background sending.

### 1.6 Objects returned

None changed.

### 1.7 Routes

None.

### 1.8 Request details

None.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

- The saved title counts `{name}` as its 6 written characters, so a title at the limit leaves at least 6 for her name.
- A name goes in by a replacer function, so `$` signs stay plain text (Round 1 bug CBI-10).
- The reply sent is what the comment log stores, so the log shows her name too.

### 1.11 Code changes

- **NTC1** — `instagram-outgoing-message-compose.util.ts`: one title fill (`AUTOMATION_BUTTON_TITLE_MAX_LENGTH`) used by the hello, nudge, follow ask, link buttons, cards and quick replies, and by the stored content.
- **NTC2** — `instagram-reply-lane.service.ts`: the picked line filled with her name.
- **NTC3** — `tapButtonTitle` in `common.json`, English and Spanish.
- **NTC4** — tests: the compose unit test, the reply lane database test.

### 1.12 Nested sub-domains

None.

## 2. Instagram sending — one count month (C2, #10)

Folder: `src/worker-containers.ts` · Status: **final (rev 1, confirmed 2026-12-23)** ([D19](decisions.md))

### 2.1 Decisions

- **CM1** — the worker's app container gets billing's quota-period reader, as the API's does ([D13](decisions.md)). Today: `worker-containers.ts:79-86` leaves it out, so the worker adds to the calendar-month row.
- **CM2** — counts already frozen are not repaired ([D14](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

`app.message_month_counts`: the row the worker adds to, flag on.

### 2.4 Permissions

None changed.

### 2.5 Common to every route

n/a.

### 2.6 Objects returned

None changed.

### 2.7 Routes

RC-5, RC-6 read the count.

### 2.8 Request details

None.

### 2.9 Errors

None new. A billing read that fails gives the send's ticket back, as documented on `readMonthPeriod`.

### 2.10 Rules worth knowing

- With the flag off `readMonthPeriod` answers "calendar month" before any read, in both processes.
- The period is read before the claim's transaction opens, so no nested connection.
- A DM given back uses the period its claim read.

### 2.11 Code changes

- **CMC1** — `createDomainContainers` passes `quotaPeriodReader: billingDomain.subscriptionService`.
- **CMC2** — a composition test: the worker's own month-count service answers the billing period with the flag on and the calendar month with it off.

### 2.12 Nested sub-domains

None.

## 3. Broadcast segment — calendar-day windows (C3, #8)

Folder: `src/domains/app/sub-domains/broadcast/broadcast-segment/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D20](decisions.md))

### 3.1 Decisions

- **DW1** — one window start for every day window an owner picks ([D15](decisions.md)). Today: `daysAgo(days)` is `now()` less N × 24 hours (`broadcast-segment-condition.repository.ts:100`).
- **DW2** — the time zone is one of the tree's resolved references, read once and only when the tree has a day window ([D16](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

Reads `tenancy.organizations.timezone` through the existing organization-day read.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

The read runs in the caller's own organization context.

### 3.6 Objects returned

None changed.

### 3.7 Routes

RC-1 to RC-4.

### 3.8 Request details

None: the same keys, 1–365 (1–90 for a clicked link).

### 3.9 Errors

None new.

### 3.10 Rules worth knowing

- A day that crosses a clock change keeps its real length: the start is a local midnight turned back into a moment.
- `no_broadcast` with N days means none since that midnight.
- A clicked link without `within_days` keeps the fixed 90-day lookback.
- The segment count's copy lives 60 seconds ([D17](decisions.md)).

### 3.11 Code changes

- **DWC1** — `ConditionReferences` carries the time zone; the repository builds the window start from it; a day window without one throws (a wiring error, as for the inbox port).
- **DWC2** — `BroadcastSegmentConditionService` resolves it in `resolveConditionReferences` and `buildContactFilterSql`.
- **DWC3** — the field docs, the sub-domain overview and the contact list's route description say calendar days.
- **DWC4** — tests: the condition repository's and service's tests, at a fixed offset around midnight.

### 3.12 Nested sub-domains

None.
