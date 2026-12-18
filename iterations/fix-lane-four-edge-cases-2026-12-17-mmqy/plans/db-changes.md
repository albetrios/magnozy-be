# Data changes — fix-lane-four-edge-cases-2026-12-17-mmqy

**No table, column, index, constraint or migration changes.** This iteration changes how existing rows are written and read, not what is stored.

| Table | Change | Before → after |
| --- | --- | --- |
| `organization_notification_policies` (tenancy) | none to the schema; every `updated_at` written is `greatest(created_at, now())` | a save racing the row's insert wrote an `updated_at` before `created_at` and broke `chk_…_updated` (422) → it never does |
| `memberships` (tenancy) | none | a role change could store the Owner role on a second member → refused before the write |
| `contacts` (app) | none to the schema; `chk_contacts_email` unchanged | "a..b@example.com" passed and was stored → the application refuses it first |
| automation comment log (app) | none to the schema | `email_received` held the raw answer → it holds the saved email |

## Stage 1 — no schema stage

Holds nothing new. Sources: [BRIEF](../intake-files/BRIEF.md) items 2, 8. Added / replaced: none. Open: none.

```mermaid
erDiagram
  organizations ||--o{ memberships : "one Owner, by transfer only"
  organizations ||--o{ organization_notification_policies : "one rule per type and channel"
  contacts ||--o| contact_email : "email in the strict shape"
```
