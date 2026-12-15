# Magnozy API — final routes, sub-domain by sub-domain (feat-launch-ui-api-remainder)

**Route review final — 2026-12-14.** Every sub-domain confirmed under the user's /goal (D20).

Started from `feat/launch-ui-api-remainder` at `8470c2d` (2026-12-14). Eight sub-domains change, two of them new (the
onboarding checklist and the AI writer): the channel connection (business name, callback account details, ad-account
counts), channel accounts (followers on the list), segment conditions (any automation, username), contacts (two list
filters), automations (list summary), the onboarding checklist, uploads (preview URL) and the AI writer. Every
decision says what the code does today, so it reads before → after. The user's `/goal` collapses the step reviews
([D1](decisions.md)): every sub-domain is `rev 1 — awaiting your OK` until the final review.

## Legend

Paths are under `/api/v1`; every `{…_id}` is a public id; **Gate** is the permission the caller needs; **Idem** `req` =
`X-Idempotency-Key` required; `*` = required. "Team" = team organizations only, like the neighbours. Ids are
prefixed by the sub-domain number (`1-D2`, `8-Q1`); `…-Q` rows are defaults taken under the `/goal` (AMBER).

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes | Builds on | Lane | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Channel connection | `app/sub-domains/channel-connection/` (+ `channel-connection-meta/`, `workers/`) | `/app/social/channel-connections`, `/{channel_connection_id}`, `/{provider}/callback`, `/{channel_connection_id}/ad-accounts` | 0 new, 4 changed | organizations; automations (ad ids, read) | B | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 2 | Channel accounts | `app/sub-domains/channel-account/` (+ the Instagram extension read in `instagram-account/`) | `/app/social/channel-accounts` | 0 new, 1 changed | 1 | B | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 3 | Segment conditions | `app/sub-domains/broadcast/broadcast-segment/` | `/app/segments`, `/{segment_id}`, `/audience-count`; `/app/broadcasts`, `/{broadcast_id}` (the tree) | 0 new, 5 changed | contacts, automation runs | C | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 4 | Contacts | `app/sub-domains/contact/` | `/app/contacts` | 0 new, 1 changed | 3 | C | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 5 | Automations | `app/sub-domains/automation/` | `/app/automations` | 0 new, 1 changed | — | C | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 6 | Onboarding checklist | `app/sub-domains/onboarding-checklist/` (NEW) | `/app/onboarding/checklist` | 1 new | channel accounts, automations, conversation messages, broadcasts (read) | C | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 7 | Uploads | `upload/` (domain root) | `/uploads/{upload_id}` | 0 new, 1 changed | organizations; object storage | D | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |
| 8 | AI writer | `app/sub-domains/ai-writer/` (NEW) + `src/shared/config/env-schema.ts` | `/app/ai/suggestions`, `/app/ai/broadcast-message` | 2 new | channel accounts (read); the env schema | D | **rev 1 — confirmed (user /goal 2026-12-14, D20)** |

Domain total: **3 new routes, 13 changed**, nothing removed. One existing table gains one column
(`app.channel_connections.business_name`); no new table. Two new sub-domain folders (6, 8), neither with a table.

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth; Meta is read live where the brief asks for Meta's facts (ad accounts
  of ads, assigned accounts' name and followers), never cached beyond the caches that exist today.
- **K2** — backward compatibility: responses only gain fields; every new query or body field is optional; no field is
  renamed or removed (`BRIEF.md:66`).
- **K3** — access: the organization comes from the signed `org` claim and RLS, never a path segment; each route keeps or
  takes its neighbours' permission and team rule (`BRIEF.md:60`).
- **K4** — idempotency: the changed POSTs keep their current rule; the two AI POSTs write nothing and take no
  idempotency key (`BRIEF.md:62`).
- **K5** — every new user-facing message and error reason is a translation key, `en` first, then the other locales;
  OpenAPI copy in every locale (`be-openapi-multilingual`).
- **K6** — lists stay one query per page (no N+1): the automation summary and the ad-account count are built per page,
  not per row.

## Code layout, tables without routes and connections

**Code layout**

- 1 — `channel-connection/` folder root: schema (column), repository, service (connect path), serializer, types,
  callback serializer and types; `channel-connection-meta/meta-graph.client.ts` (the portfolio-name read, the
  assigned-accounts fields, the ads' account read); `workers/channel-connection-token-check.processor.ts`; one
  migration; reads `ad_comment` automations through the automation sub-domain's port.
- 2 — `channel-account/` folder root: serializer, types, the list's repository read joins the Instagram extension's
  followers (already loaded for the picture).
- 3 — `broadcast-segment/`: condition DTO and constants, condition repository (the SQL of each condition), condition
  service (the reference checks).
- 4 — `contact/` folder root: DTO, repository (the two filters through their twin conditions).
- 5 — `automation/` folder root: types, serializer, repository (the list's select).
- 6 — NEW `onboarding-checklist/` sub-domain folder: routes, controller, service, repository (read model), types,
  serializer, overview; registered in `app.routes.ts`; no schema file.
- 7 — `upload/` domain root: types, service (`getUpload`), serializer.
- 8 — NEW `ai-writer/` sub-domain folder: routes, controller, DTO, service, the writer port with the `local` writer, types,
  overview; registered in `app.routes.ts`; `env-schema.ts`, `.env.example`, the test setup.

**Tables without routes**: none added. Lanes C and D both register one sub-domain in `app.routes.ts` — each adds only
its own line.

**Connections**

```text
1) WHO POINTS AT WHOM                      A ──► B = a column on A points at B
   app.channel_connections ──► tenancy.organizations          (1: + business_name)
   app.channel_accounts ──► app.channel_connections            (2 reads the Instagram extension's followers)
   app.automations (ad_comment, ad_id) ··· Meta ad ──► ad account   (1 counts, read live — D9)

2) WHAT ONE ACTION SETS OFF (same request unless marked worker)
   Meta connect callback (1) ───► identity read · portfolio name read · assigned accounts (+ name, followers)
   token check (1) ─────────────► portfolio name read → business_name                    [worker]
   ad accounts read (1) ────────► Meta ad accounts · one batched read of the ads' accounts
   segment count / broadcast send (3) ► any-automation and username conditions            [worker]
   AI write (8) ────────────────► the configured writer; nothing stored
```

---

## 1. Channel connection — rev 1 (2026-12-14) — confirmed (D20)

Code: `app/sub-domains/channel-connection/`. Three of the brief's items: the business name (3), the callback's account
details (4) and the ad accounts' automation count (2). Route numbers 1–4.

### 1.1 Decisions

| # | Decision |
| --- | --- |
| 1-D1 | **`business_name`** on `app.channel_connections`, nullable text. Today none is stored (`channel-connection.types.ts:22-44`). Served on `ChannelConnectionOutput`, so the list, the detail and the callback's `channel_connection` all carry it ([D5](decisions.md)). |
| 1-D2 | **Read at connect and at each token check**: after `readMetaBusinessIdentity` (`meta-graph.client.ts:2292-2322`, called at `channel-connection.service.ts:1379`), read the portfolio's `name` (`GET /{client_business_id}?fields=name`). The token check (`channel-connection-token-check.processor.ts`) does not read the identity today; it gains this one read. A refusal or an empty name keeps the stored value and never fails the connect or the check ([D10](decisions.md)). Other option: none — the name exists only at Meta. |
| 1-D3 | **Callback accounts**: the assigned-accounts read asks `fields=id,username,name,followers_count` (today `id,username`, `meta-graph.client.ts:2434-2460`); `ChannelConnectAccountOutput` (`channel-connection.types.ts:54-64`) gains `name` and `followers_count`, each `null` when Meta leaves it out ([D11](decisions.md)). The token check uses the same read and ignores the two fields. `account_type` stays out ([D6](decisions.md)). |
| 1-D4 | **`automations_count`** on `MetaAdAccountOutput` (`channel-connection.types.ts:133-139`): the organization's not-deleted `ad_comment` automations (any status) whose ad belongs to that ad account. The automation stores only `ad_id` (`automation.schema.ts:103`), so the ad accounts read gains **one batched Meta read** of those ad ids' `account_id` (≤ 50 ids per call); counts are per page of ad accounts, never per row ([D9](decisions.md)). Other option: store the ad account on the automation. |

### 1.2 Open questions

- 1-Q1 (AMBER, D10) — Meta's answer to the portfolio `name` read is *unverified*; kickoff checks it with a contract test
  and, if Meta refuses it for this login, keeps `business_name` `null` and records it.
- 1-Q2 (AMBER, D9) — the ads' `account_id` read through `?ids=` is *unverified*; if Meta refuses it, kickoff falls back to
  the other option (store at save) as a scope decision.

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.channel_connections` | one Meta login for one business portfolio | + `business_name` text, nullable, ≤ 200 characters (trimmed); no index; RLS policy unchanged |

Reads only: `app.automations` (`trigger_type = 'ad_comment'`, `deleted_at IS NULL`, `ad_id`) through the automation
sub-domain's port. Expand-only migration (an added nullable column) — safe for the previous release.

### 1.4 Permissions

Unchanged: `channel-account:read` (routes 1, 2, 4), `channel-account:manage` (route 3); team organizations.

### 1.5 Common to every route

The organization from the signed token; the connection's `chc_…` id; the existing error envelope.

### 1.6 Objects returned

- **Channel connection** (`ChannelConnectionOutput`) + `business_name: string | null`.
- **Connect account** (`ChannelConnectAccountOutput`) + `name: string | null`, `followers_count: number | null`.
- **Ad account** (`MetaAdAccountOutput`) + `automations_count: number` (≥ 0).

### 1.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 1 | GET | `/app/social/channel-connections` | `channel-account:read` | — | + `business_name` |
| 2 | GET | `/app/social/channel-connections/{channel_connection_id}` | `channel-account:read` | — | + `business_name` |
| 3 | POST | `/app/social/channel-connections/{provider}/callback` | `channel-account:manage` | req | + `channel_connection.business_name`; `accounts[]` + `name`, `followers_count` |
| 4 | GET | `/app/social/channel-connections/{channel_connection_id}/ad-accounts` | `channel-account:read` | — | + `automations_count` |

### 1.8 Request details

No request changes.

### 1.9 Errors

No new error. A refused name read or ads read degrades (name `null` / kept; `automations_count` from what Meta
answered, `0` for an ad account with none), never a new failure of the route.

### 1.10 Rules worth knowing

- The connection-list cache generation (`channel-connection-list-cache-generation.cache.ts`) is bumped when the token
  check writes a changed `business_name`, as for any other connection change (`be-read-cache-guard`).
- The ad-accounts answer's existing cache (`channel-connection-ads.cache.ts`) must not hold a stale count after an
  `ad_comment` automation is created or deleted — kickoff either computes the count outside the cached Meta part or
  bumps it (`be-read-cache-guard`).

### 1.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 1C1 | migration + schema: `business_name`; seed a name on the seeded connections | 1-D1 |
| 1C2 | Graph client: portfolio name read; assigned-accounts fields; batched ads' account read; contract tests | 1-D2, 1-D3, 1-D4 |
| 1C3 | service (connect), token-check processor: read and store the name | 1-D2 |
| 1C4 | types, serializers (connection, callback accounts, ad accounts), OpenAPI response map | 1-D1, 1-D3, 1-D4 |
| 1C5 | integration tests: list/detail/callback carry the name; callback accounts carry name and followers; ad accounts carry the count | A-2, A-3, A-4 |

### 1.12 Nested sub-domains

None.

## 2. Channel accounts — rev 1 (2026-12-14) — confirmed (D20)

Code: `app/sub-domains/channel-account/`. Brief item 1. Route 5.

### 2.1 Decisions

| # | Decision |
| --- | --- |
| 2-D1 | The list row's `instagram` part (`channel-account.types.ts:21-42`, built by `serializeChannelAccountSummary`, `channel-account.serializer.ts:33-63`) gains `followers_count` from the Instagram extension, already stored for the detail (`instagram-account.types.ts:44`). `null` when the extension has no number (another channel keeps `instagram: null`). |

### 2.2 Open questions

None.

### 2.3 Tables and relations

Reads `app.instagram_accounts` (followers) with the picture it already reads; no change.

### 2.4 Permissions

Unchanged: `channel-account:read`, team.

### 2.5 Common to every route

As 1.5.

### 2.6 Objects returned

Channel account summary: `instagram: { message_access, followers_count: number | null } | null`.

### 2.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 5 | GET | `/app/social/channel-accounts` | `channel-account:read` | — | + `instagram.followers_count` |

### 2.8 Request details

No change.

### 2.9 Errors

No change.

### 2.10 Rules worth knowing

One read per page, the same join that brings the picture; the detail route keeps its own `followers_count`.

### 2.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 2C1 | repository read, serializer, types, OpenAPI | 2-D1 |
| 2C2 | integration test: list rows carry the number (and `null` without one) | A-1 |

### 2.12 Nested sub-domains

None.

## 3. Segment conditions — rev 1 (2026-12-14) — confirmed (D20)

Code: `app/sub-domains/broadcast/broadcast-segment/`. Brief item 5 (conditions). Routes 6–10 take the tree.

### 3.1 Decisions

| # | Decision |
| --- | --- |
| 3-D1 | **`automation` condition, `automation_id` optional** (today required, `broadcast-segment-condition.dto.ts:57-67`). Absent = the runs of any automation of the account, every state, the same 90-day lookback (`ran`: every stored run) ([D13](decisions.md)). |
| 3-D2 | **New `username` condition**: `{ field: 'username', match: 'contains' \| 'is', value }`, `value` 1–30 characters after trimming and stripping a leading `@`; ignores case ([D14](decisions.md)). Joins `segmentConditionSchema` (`:265`), so segments, broadcasts and the contacts list's `conditions` take it. |

### 3.2 Open questions

None.

### 3.3 Tables and relations

No change. Reads `app.contacts.username`, `app.automation_runs`. Kickoff checks the existing indexes serve the
any-automation lookup (`be-sql-design-guard`); a `contains` match on the handle uses the trigram support the `q` search
already uses, or records why not.

### 3.4 Permissions

Unchanged: segments `contact:read` / `contact:update`; broadcasts `automation:create` / `automation:update`.

### 3.5 Common to every route

The tree's limits (depth, count, length) are unchanged; the new condition counts like any other.

### 3.6 Objects returned

The stored tree is returned as saved (segments, broadcasts).

### 3.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 6 | POST | `/app/segments` | `contact:update` | req | new shapes accepted |
| 7 | PATCH | `/app/segments/{segment_id}` | `contact:update` | — | new shapes accepted |
| 8 | POST | `/app/segments/audience-count` | `contact:read` | req | new shapes counted |
| 9 | POST | `/app/broadcasts` | `automation:create` | req | new shapes accepted |
| 10 | PATCH | `/app/broadcasts/{broadcast_id}` | `automation:update` | — | new shapes accepted |

### 3.8 Request details

`automation`: `automation_id?`, `state*`, `message_number` (with `got_message`). `username`: `match*`, `value*`.

### 3.9 Errors

`400` on a bad `match` or `value` (`errors[].field`), with the existing validation keys plus one new key for the handle
length if none fits.

### 3.10 Rules worth knowing

The count job and the broadcast send's audience use the same condition SQL (WC-2), so a saved segment counts and sends
the same audience.

### 3.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 3C1 | DTO and constants; OpenAPI copy | 3-D1, 3-D2 |
| 3C2 | condition repository (SQL) and service (reference checks skip a missing id) | 3-D1, 3-D2 |
| 3C3 | tests: any-automation per state, username contains / is, audience count | A-5 |

### 3.12 Nested sub-domains

None.

## 4. Contacts — rev 1 (2026-12-14) — confirmed (D20)

Code: `app/sub-domains/contact/`. Brief item 5 (list filters). Route 11.

### 4.1 Decisions

| # | Decision |
| --- | --- |
| 4-D1 | **`username`** filter on the list (today only `q`, 3–200 characters across several fields, `contact.dto.ts:108-115`, `:182`): contains, 1–30, any case, leading `@` stripped — the twin of the `username` condition `contains` (3-D2), like the existing flat filters map to their twin conditions ([D14](decisions.md)). |
| 4-D2 | **`in_any_automation`** (`true` \| `false`): any stored run of any automation of the account, or none — the twin of `automation` `ran` without an id (3-D1). `is_in_automation` (open run, `contact.dto.ts:132-138`) is unchanged ([D12](decisions.md)). |

### 4.2 Open questions

None.

### 4.3 Tables and relations

No change.

### 4.4 Permissions

Unchanged: `contact:read`, team.

### 4.5 Common to every route

`channel_account_id` required as today; the filters AND with each other and with `conditions`.

### 4.6 Objects returned

Unchanged rows.

### 4.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 11 | GET | `/app/contacts` | `contact:read` | — | + `username`, `in_any_automation`; the tree takes 3's shapes |

### 4.8 Request details

`username` (1–30), `in_any_automation` (`true` \| `false`), both optional.

### 4.9 Errors

`400` at `querystring.username` when empty or too long.

### 4.10 Rules worth knowing

The bulk actions' `filter` (`contactBulkFilterSchema`, `contact.dto.ts:352`) is built from the same filter shape, so it takes the two filters too; it is strict on re-read, so a rollback fails such a stored action instead of widening it (as designed).

### 4.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 4C1 | DTO, repository (twin conditions), OpenAPI | 4-D1, 4-D2 |
| 4C2 | tests: each filter, with and without `q` | A-5 |

### 4.12 Nested sub-domains

None.

## 5. Automations — rev 1 (2026-12-14) — confirmed (D20)

Code: `app/sub-domains/automation/`. Brief item 6. Route 12.

### 5.1 Decisions

| # | Decision |
| --- | --- |
| 5-D1 | Each list row (`AutomationListRowOutput`, `automation.types.ts:185-206` — no keywords, no steps today; the detail has both, `:120-176`) gains `summary: { keywords: string[], first_message: string \| null, first_button_title: string \| null, message_count: number }` ([D15](decisions.md)). |
| 5-D2 | **Built in the list's one query**: the select reads `keywords` and the few step paths it needs (hello on and its first version text and button; the first message's text or first version text and first button; the messages' count) as computed columns — the steps object (up to 64 KB) is not shipped whole, and no per-row read (K6). |

### 5.2 Open questions

None.

### 5.3 Tables and relations

No change; reads `app.automations.keywords`, `steps`.

### 5.4 Permissions

Unchanged: `automation:read`, team.

### 5.5 Common to every route

As today.

### 5.6 Objects returned

Automation list row + `summary`.

### 5.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 12 | GET | `/app/automations` | `automation:read` | — | + `summary` |

### 5.8 Request details

No change.

### 5.9 Errors

No change.

### 5.10 Rules worth knowing

A draft with no message answers `first_message: null`, `message_count: 0`; `keywords` is `[]` for a way to start that has
none.

### 5.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 5C1 | repository select, types, serializer, OpenAPI | 5-D1, 5-D2 |
| 5C2 | tests: hello on / off, text message with versions, no messages; one query per page | A-6 |

### 5.12 Nested sub-domains

None.

## 6. Onboarding checklist — rev 1 (2026-12-14) — confirmed (D20)

Code: NEW `app/sub-domains/onboarding-checklist/` (read model, no table). Brief item 7. Route 13.

### 6.1 Decisions

| # | Decision |
| --- | --- |
| 6-D1 | **A read model**: today only `auth.users.onboarding_completed_at` exists (`user.schema.ts:55-58`). The four booleans are computed per request for the active organization, each an `EXISTS` ([D16](decisions.md)): `account_connected` — a channel account connected now; `first_automation_live` — an automation ever live (`published_at` set, deleted ones included); `first_inbox_reply` — a conversation message with sender `team_member` (`instagram-conversation-message.schema.ts:98-99`); `first_broadcast_sent` — a broadcast in `sending`, `waiting_for_chats` or `done`. |
| 6-D2 | **Gate `automation:read`, team** — the checklist sits on the automations home. Other option: no permission beyond membership. |
| 6-D3 | **Its own sub-domain folder** under `app/` (it reads four sub-domains through their ports), path `/app/onboarding/checklist`. |

### 6.2 Open questions

None.

### 6.3 Tables and relations

None; reads `app.channel_accounts`, `app.automations`, `app.instagram_conversation_messages`, `app.broadcasts` under the
organization's RLS context.

### 6.4 Permissions

`automation:read` — no new code; the permission matrix gains the route's row.

### 6.5 Common to every route

The organization from the token.

### 6.6 Objects returned

`{ account_connected: boolean, first_automation_live: boolean, first_inbox_reply: boolean, first_broadcast_sent: boolean }`.

### 6.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 13 | GET | `/app/onboarding/checklist` | `automation:read` | — | NEW |

### 6.8 Request details

None.

### 6.9 Errors

`403` without the permission; `404 team_organization_required` on a personal organization (as the neighbours).

### 6.10 Rules worth knowing

Four `EXISTS` reads, each on an indexed organization-leading key; no cache.

### 6.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 6C1 | new sub-domain folder (`be-domain-generator` shape, no schema), routes, OpenAPI, overview, permission matrix | 6-D1–6-D3 |
| 6C2 | tests: each boolean false then true; another organization's data never counts (RLS role test) | A-7 |

### 6.12 Nested sub-domains

None.

## 7. Uploads — rev 1 (2026-12-14) — confirmed (D20)

Code: `upload/` domain root. Brief item 8. Route 14.

### 7.1 Decisions

| # | Decision |
| --- | --- |
| 7-D1 | **Change the existing `GET /uploads/{upload_id}`** (`docs/routes.txt:316`, `upload.controller.ts:74-83`; the brief called it new — coverage R1): `UploadDetailOutput` (`upload.types.ts:55-65`) gains `download_url: string \| null`. Today a signed read exists only for the sending engine (`UsableMessageFile`, `upload.types.ts:68-77`; `upload.service.ts:705`) ([D8](decisions.md)). |
| 7-D2 | **When it is set**: the upload is confirmed (`uploaded`) and belongs to the caller's organization (organization-scoped row); a 15-minute signed read (`PRESIGNED_URL_EXPIRY_SECONDS`, `ttl.constants.ts:316`) with the file name. Otherwise `null` — a pending upload, a user's own file (avatars already have their own public path). Access to the route is unchanged: another organization's upload is `404` (`upload.service.ts:1018-1035`). |

### 7.2 Open questions

None.

### 7.3 Tables and relations

No change.

### 7.4 Permissions

Unchanged: signed in; the upload's owner or a member of its organization.

### 7.5 Common to every route

As today.

### 7.6 Objects returned

Upload detail + `download_url`.

### 7.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 14 | GET | `/uploads/{upload_id}` | signed in | — | + `download_url` |

### 7.8 Request details

No change.

### 7.9 Errors

Unchanged: `404` for an unknown or foreign upload.

### 7.10 Rules worth knowing

The signed address is never logged or cached; a storage failure while signing answers the detail with
`download_url: null` and a warning log rather than failing the read (kickoff confirms against
`be-production-hardening-guard`).

### 7.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 7C1 | service, types, serializer, OpenAPI | 7-D1, 7-D2 |
| 7C2 | tests: confirmed organization upload → URL; pending → `null`; another organization → `404` | A-8 |

### 7.12 Nested sub-domains

None.

## 8. AI writer — rev 1 (2026-12-14) — confirmed (D20)

Code: NEW `app/sub-domains/ai-writer/` + the env schema. Brief item 9. Routes 15–16.

### 8.1 Decisions

| # | Decision |
| --- | --- |
| 8-D1 | **One env flag `AI_WRITER_PROVIDER`** (`off` \| `local`), static schema default `off` (production-safe); `.env.example` (local) and the test setup set `local`; a Variable, not a Secret (`be-env-schema-add`). No `NODE_ENV` branching. Today no AI provider or variable exists ([D4](decisions.md)). |
| 8-D2 | **A writer port** with one implementation, `local`: a deterministic template writer (same input → same answer), English copy keyed by `target` and `trigger_type`, folding the `context` words / broadcast name in. A real provider is a later implementation of the same port. |
| 8-D3 | **`off` → `404 ai_writer_disabled`** on both routes, checked before the body is read further; the frontend hides the AI buttons. |
| 8-D4 | **Gate `automation:update`, team** for both ([D7](decisions.md) — the brief's `automation:manage` / `broadcast:manage` do not exist; broadcasts use the automation codes). No idempotency key: nothing is written (K4). |
| 8-D5 | **Shapes** ([D17](decisions.md)): suggestions `{ target*, trigger_type*, context? }` → `{ suggestions: string[] }` (3–5 for `keywords`, `replies`, `tags`; one for `hello`, `follow`, `message`); broadcast `{ channel_account_id*, broadcast_name?, current_text? }` → `{ text }`; `channel_account_id` must be the organization's (else `404`). |

### 8.2 Open questions

- 8-Q1 (AMBER) — whether a real provider later needs a per-organization limit; out of scope now (the local writer costs
  nothing). The routes take the default rate limit.

### 8.3 Tables and relations

None — nothing stored.

### 8.4 Permissions

`automation:update`; the permission matrix gains the two rows.

### 8.5 Common to every route

`off` check first; body validated; the organization from the token.

### 8.6 Objects returned

`{ suggestions: string[] }` · `{ text: string }`.

### 8.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 15 | POST | `/app/ai/suggestions` | `automation:update` | — | NEW |
| 16 | POST | `/app/ai/broadcast-message` | `automation:update` | — | NEW |

### 8.8 Request details

`target` ∈ `keywords` · `replies` · `hello` · `follow` · `message` · `tags`; `trigger_type` one of the automation trigger
types; `context` ≤ 500; `broadcast_name` ≤ 100; `current_text` ≤ 1,000.

### 8.9 Errors

`400` validation (`errors[].field`); `403` without the permission; `404 ai_writer_disabled` when off; `404` for an
unknown `channel_account_id`.

### 8.10 Rules worth knowing

The writer never sees another organization's data; the `local` writer makes no outside call, so the routes are safe in
CI and E2E.

### 8.11 Code changes

| # | Change | Lands |
| --- | --- | --- |
| 8C1 | env schema, `.env.example`, validators, test setup, env docs (`be-env-schema-add`) | 8-D1 |
| 8C2 | new sub-domain folder: port, `local` writer, service, DTO, controller, routes, OpenAPI, overview, i18n reason key | 8-D2–8-D5 |
| 8C3 | tests: `local` answers per target (deterministic); `off` → `404 ai_writer_disabled`; gate; foreign account | A-9 |

### 8.12 Nested sub-domains

None.
