# DB changes — feat-launch-ui-api-remainder-2026-12-14-atct

Mode initial (Baseline `none`) · Intake mode brief · Intake hash `cb18d09b1492` · 2026-12-14. Logical types only; kickoff
decides the physical design (`be-sql-design-guard`, `be-db-migration-maintainer`, `be-rls-tenant-isolation-guard`) and
records differences in `AS-BUILT.md`. Design per sub-domain: [`routes-final.md`](routes-final.md) § n.3.

**One existing table changes; no new table, no new relationship.** Everything else this iteration serves is read from
what is already stored (followers, automations, runs, messages, broadcasts, uploads) or from Meta at request time
(ad accounts of ads, assigned accounts' name and followers) — see each sub-domain's § n.3. The AI writer stores
nothing ([D4](decisions.md)); the onboarding checklist is a read model ([D16](decisions.md)); the ad account of an
`ad_comment` automation is read from Meta, not stored ([D9](decisions.md)).

## Overview

```mermaid
erDiagram
  organization["organization · EXISTING · tenancy.organizations"]
  channel_connection["channel_connection · CHANGED · app.channel_connections"]
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  organization ||--o{ channel_connection : "connects"
  channel_connection ||--o{ channel_account : "brings"
```

## Stage 1 — Channel connection (ROUTE: R1, sub-domain 1)

### app.channel_connections — CHANGED

- **Holds**: one Meta login of an organization for one business portfolio; here it gains the portfolio's display name,
  so Settings › Connected accounts and the connect result can say "Connected to {business}".
- **Table**: `app.channel_connections`
- **Sources**: `src/domains/app/sub-domains/channel-connection/channel-connection.schema.ts:24-36`,
  `channel-connection.types.ts:22-44`, `channel-connection-meta/meta-graph.client.ts:2292-2322`,
  `intake-files/BRIEF.md:13-15`, `:72`
- **Added**: `business_name` — nullable text, Meta's portfolio name as last read; written at connect and at each token
  check; `null` until known, and kept as it was when a read is refused or empty ([D5](decisions.md),
  [D10](decisions.md)). Older connections fill at their next token check (no backfill job).
- **Replaced**: nothing.
- **Open**: D10 — Meta's answer to the portfolio `name` read is *unverified* until kickoff. Length cap and the RLS
  policy stay as the table's (no new policy — an added column on a tenant table).

```mermaid
erDiagram
  channel_connection["channel_connection · CHANGED · app.channel_connections"] {
    id id PK
    id organization_id FK
    text client_business_id
    text business_name "ADDED"
  }
  organization["organization · EXISTING · tenancy.organizations"] {
    id id PK
  }
  organization ||--o{ channel_connection : "connects"
```
