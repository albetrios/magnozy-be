# DB changes — feat-launch-ui-api-gaps-2026-12-13-oxfv

Mode initial (Baseline `none`) · Intake mode brief · Intake hash `dc9e43dba2d5` · 2026-12-13. Logical types only; kickoff
decides the physical design (`be-schema-generator`, `be-sql-design-guard`, `be-db-migration-maintainer`,
`be-rls-tenant-isolation-guard`) and records differences in `AS-BUILT.md`. Design per sub-domain:
[`routes-final.md`](routes-final.md) § n.3. Parts resting on a decision still *pending your answer* say so.

No new table. Eight existing tables change (one in `auth`, seven in `app`); no relationship is added or removed except
the recipient's link to the tracked-link click it is stamped from (a read, not a reference column).

Only one table changes. Not tables, listed for completeness: the preview resolver
`tenancy.resolve_membership_invitation_preview` gains the output column `organization_slug` (2-D3, a function
re-create — no table, index or policy change); `app.channel_connections.scopes` / `app.channel_accounts.scopes` lose
`ads_read` by data writes only (6-D4 — no schema change); the two-factor ticket is Redis only (4-D2).

Overview fragment: `user["user · CHANGED · auth.users"]` — no relationship changes.

## Overview

```mermaid
erDiagram
  user["user · CHANGED · auth.users"]
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  instagram_account_settings["instagram_account_settings · CHANGED · app.instagram_account_settings"]
  instagram_send_lane["instagram_send_lane · CHANGED · app.instagram_send_lanes"]
  automation["automation · EXISTING · app.automations"]
  automation_run["automation_run · CHANGED · app.automation_runs"]
  automation_count["automation_count · CHANGED · app.automation_counts"]
  contact["contact · EXISTING · app.contacts"]
  contact_tag["contact_tag · CHANGED · app.contact_tags"]
  contact_bulk_action["contact_bulk_action · CHANGED · app.contact_bulk_actions"]
  broadcast["broadcast · EXISTING · app.broadcasts"]
  broadcast_recipient["broadcast_recipient · CHANGED · app.broadcast_recipients"]
  channel_account ||--|| instagram_account_settings : "is configured by"
  channel_account ||--o{ instagram_send_lane : "sends through"
  channel_account ||--o{ contact_tag : "owns"
  channel_account ||--o{ automation : "runs"
  automation ||--o{ automation_run : "starts"
  automation ||--o{ automation_count : "is counted in"
  contact ||--o{ automation_run : "is the subject of"
  broadcast ||--o{ broadcast_recipient : "is sent to"
  contact ||--o{ broadcast_recipient : "receives"
```

## Stage 1 — Users (ROUTE: sub-domain 1)

### auth.users — CHANGED

#### auth.users — CHANGED

- **Holds**: the person; here only their onboarding goal (what they want first, or skipped).
- **Table**: `auth.users`
- **Sources**: `src/domains/user/user.schema.ts:46,96-102`, `src/domains/user/user.constants.ts:30`,
  `migrations/20261124221623_auth_users_onboarding_fields.sql`, `intake-files/BRIEF.md:23-25`, `:142`
- **Replaced**: the allowed goals `capture_leads` · `drive_sales` · `grow_community` → `comments` · `email` · `sell` ·
  `support` (B3); stored answers mapped `capture_leads → email`, `drive_sales → sell`, `grow_community → comments`
  (D7, *pending your answer*).
- **Open**: D7 — map (planned) or reset stored goals to none.
- **Built** ([R1](../AS-BUILT.md), `b335bae`): `auth.users.goal` keeps its name and type; the allowed values are now `comments` · `email` · `sell` · `support`, stored answers mapped as planned (D7). Migration `20261213100100_auth_users_goal_values.sql` also adds the expand-phase trigger `trg_users_goal_values`, which maps an old value written by a not-yet-updated release; it is dropped in the next release (see `pending-and-deferred.md`).

```mermaid
erDiagram
  user["user · CHANGED · auth.users"] {
    id id PK
    choice goal "CHANGED: comments, email, sell, support or none - was capture_leads, drive_sales, grow_community; stored answers mapped"
  }
```

## Stage 2 — Instagram account settings, hand-over and quiet hours (ROUTE: sub-domain 7)

### Instagram account settings — two switches

- **Holds:** one Instagram account's sending and behaviour settings.
- **Table:** `app.instagram_account_settings`.
- **Sources:**
  - `instagram-account-settings.schema.ts:32–146`
  - dto `:47–66`
  - serializer `:81–119`
  - `BRIEF.md:45–52`
- **Added:** `is_hand_over_enabled` (default true) and `is_quiet_hours_enabled` (default false).
- **Replaced:** none.
- **Open:**
  - no plan gate (7-Q9);
  - window fixed (7-Q10, *pending your answer (D10)*).
- **Stage:** CHANGE table, in sub-domain 7's row before its routes.
- **Built** ([R7](../AS-BUILT.md), `b335bae`): `app.instagram_account_settings.is_hand_over_enabled` (boolean, default true) and `is_quiet_hours_enabled` (boolean, default false), as planned.

```mermaid
erDiagram
  instagram_account_settings["instagram_account_settings · CHANGED · app.instagram_account_settings"] {
    id id PK
    id channel_account_id "unique per organization"
    boolean is_hand_over_enabled "ADDED"
    boolean is_quiet_hours_enabled "ADDED"
  }
```

### Automation runs — cancel reason `hand_over`

- **Holds:** one automation run of a contact.
- **Table:** `app.automation_runs` (split table, key `(id, started_at)`).
- **Sources:**
  - `automation-run.constants.ts:62–72`
  - `automation-run.schema.ts:83, 192–193`
  - `automation-run.service.ts:944, 3888`
  - `BRIEF.md:48–50`
- **Added:** the value `hand_over`; the CHECK is re-added `NOT VALID`, then `VALIDATE`.
- **Replaced:** none.
- **Open:** 7-Q2 (a new reason vs reusing `contact_excluded`).
- **Stage:** CHANGE table, in sub-domain 7's row.
- **Built** ([R7](../AS-BUILT.md), `b335bae`): `app.automation_runs.cancel_reason` takes `hand_over` (check `chk_automation_runs_cancel_reason`), as planned.

```mermaid
erDiagram
  automation_runs["automation_runs · CHANGED · app.automation_runs"] {
    id id PK
    datetime started_at PK
    choice cancel_reason "CHANGED: + hand_over"
  }
```

### Sending lanes — wait reason `quiet_hours`

- **Holds:** one sending lane of an account and why it sleeps.
- **Table:** `app.instagram_send_lanes`.
- **Sources:**
  - `instagram-send-lane.schema.ts:58, 125–126`
  - lane repository `:186–233`
  - `instagram-slow-lane.service.ts:154–215`
  - `instagram-sending.serializer.ts:60`
  - `BRIEF.md:51–52`
- **Added:** the value `quiet_hours`.
- **Replaced:** none.
- **Open:** 7-Q6–7-Q8, *pending your answer (D10)*.
- **Stage:** CHANGE table, in sub-domain 7's row.
- **Built** ([R7](../AS-BUILT.md), `b335bae`): `app.instagram_send_lanes.wait_reason` takes `quiet_hours` (check `chk_instagram_send_lanes_wait_reason`), as planned.

```mermaid
erDiagram
  instagram_send_lanes["instagram_send_lanes · CHANGED · app.instagram_send_lanes"] {
    id id PK
    choice wait_reason "CHANGED: + quiet_hours"
  }
```

## Stage 3 — Contact tags (ROUTE: sub-domain 9)

### Contact tags — unique ignoring case

- **Holds:** one tag of an Instagram account.
- **Table:** `app.contact_tags`.
- **Sources:**
  - `contact-tag.schema.ts:45–64`
  - migration `20261210175925_app_contact_tags.sql:43`
  - `contact.repository.ts:1403–1444`
  - `BRIEF.md:26–30`
- **Added:** the unique `(organization_id, channel_account_id, lower(name))` and a clash check that stops the migration.
- **Replaced:** the case-sensitive `idx_contact_tags_account_name`.
- **Open:** 9-Q1–9-Q4, *pending your answer (D8)*.
- **Stage:** CHANGE table, in sub-domain 9's row before its route.
- **Built** ([R9](../AS-BUILT.md), `b335bae`, then restaged at Close — [D45](decisions.md)): **no change to the table in this release.** The `lower(name)` unique index and its clash check moved to the contract migration (DS-2 in `pending-and-deferred.md`), because the previous release's on-demand insert names the case-sensitive index as its `ON CONFLICT` target. 9-D2 is held by the code meanwhile.

```mermaid
erDiagram
  contact_tags["contact_tags · CHANGED · app.contact_tags"] {
    id id PK
    id channel_account_id
    text name "CHANGED: unique per account ignoring case"
  }
```

## Stage 4 — Contact bulk deletions (ROUTE: sub-domain 10)

### Contact bulk actions — public id and `cancelled`

- **Holds:** one bulk action over contacts and its progress.
- **Table:** `app.contact_bulk_actions`.
- **Sources:**
  - `contact-bulk-action.schema.ts:46–48, 58–144`
  - `contact-bulk-action.types.ts:4`
  - `contact.constants.ts:88, 107`
  - `contact.types.ts:197–202`
  - `public-id.util.ts:13, 188`
  - `BRIEF.md:81–83`
- **Added:** `public_id` (`cbac_`, unique, existing rows filled) and the status `cancelled`.
- **Replaced:** none.
- **Open:** 10-Q1 (prefix and param), 10-Q2.
- **Stage:** CHANGE table, in sub-domain 10's row before its routes.
- **Built** ([R10](../AS-BUILT.md), `b335bae`): `app.contact_bulk_actions.public_id` (`cbac_…`, varchar(28), unique) and status `cancelled`. `restore_until` is not a column: it is the start time plus 10 seconds, answered by the routes.

```mermaid
erDiagram
  contact_bulk_actions["contact_bulk_actions · CHANGED · app.contact_bulk_actions"] {
    id id PK
    id public_id "ADDED"
    choice status "CHANGED: + cancelled"
  }
```

## Stage 5 — Broadcast recipients (ROUTE: sub-domain 11.B)

### Broadcast recipients — public id and tapped

- **Holds:** one contact of a sent broadcast and what happened to her message.
- **Table:** `app.broadcast_recipients` (weekly split on `broadcast_started_at`).
- **Sources:**
  - `broadcast-recipient.schema.ts:66–125`
  - `broadcast-recipient.service.ts:801`
  - `tracked-link.schema.ts:42–60`
  - `tracked-link.repository.ts` `recordClick`
  - `BRIEF.md:34–40`
- **Added:**
  - `public_id` (`brr_`, unique with `broadcast_started_at`, filled part by part);
  - `tapped_at` (link clicks filled from `app.tracked_links`);
  - the report index.
- **Replaced:** "never listed".
- **Open:** 11.B-Q1–11.B-Q5.
- **Stage:** CHANGE table, in sub-domain 11.B's row before its route.
- **Built** ([R12](../AS-BUILT.md), `b335bae`): `app.broadcast_recipients.public_id` (`brr_…`, varchar(28), unique with `broadcast_started_at`) and `tapped_at`; indexes `idx_broadcast_recipients_public_id` and `idx_broadcast_recipients_report`.

```mermaid
erDiagram
  broadcast_recipients["broadcast_recipients · CHANGED · app.broadcast_recipients"] {
    id id PK
    datetime broadcast_started_at PK
    id public_id "ADDED"
    datetime tapped_at "ADDED"
  }
  contacts["contacts · app.contacts"] {
    id id PK
  }
  broadcast_recipients }o--|| contacts : "names"
```

## Stage 6 — Automation counts (ROUTE: sub-domain 12)

### Automation counts — followers and messages

- **Holds:** an automation's all-time numbers in 16 slot rows.
- **Table:** `app.automation_counts`.
- **Sources:**
  - `automation-count.schema.ts:37–86`
  - `automation-count.repository.ts:53, 86`
  - `automation-run.service.ts` ~3304–3337
  - `instagram-conversation-message.service.ts:1204–1266`
  - `BRIEF.md:56–58`
- **Added:** `followers_gained` and `messages_sent` (`>= 0`); `messages_sent` is filled once from the conversation messages.
- **Replaced:** none.
- **Open:** 12-Q1–12-Q4.
- **Stage:** CHANGE table, in sub-domain 12's row before its routes.
- **Built** ([R13](../AS-BUILT.md), `b335bae`): `app.automation_counts.followers_gained` and `messages_sent` (`messages_sent` filled once from the last 365 days of sent DMs), as planned.

```mermaid
erDiagram
  automation_counts["automation_counts · CHANGED · app.automation_counts"] {
    id id PK
    number followers_gained "ADDED"
    number messages_sent "ADDED"
  }
```
