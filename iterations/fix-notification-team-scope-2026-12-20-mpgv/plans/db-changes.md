# Data changes — fix-notification-team-scope-2026-12-20-mpgv

No table, column, index, constraint, RLS policy or migration changes ([D10](decisions.md)). Reads and one update filter differently:

| Table | Change | Before → after |
| --- | --- | --- |
| `notify.notifications` | none to the schema; list, count and mark-all-read also filter on the team | the person's rows in every team → the person's rows of the open team plus the rows with no team ([D6](decisions.md), [D7](decisions.md)) |
| `tenancy.organizations` | none; read by public id to resolve the open team | — |

## Stage 1 — notification (EXISTING)

- **Holds:** the per-person in-app notices (the bell).
- **Table:** `notify.notifications`
- **Sources:** [BRIEF.md:36](../intake-files/BRIEF.md)
- **Added / Replaced:** nothing.
- **Open:** none.

```mermaid
erDiagram
  organization["organization · EXISTING · tenancy.organizations"] {
    id id PK
    text public_id
  }
  notification["notification · EXISTING · notify.notifications"] {
    id id PK
    id user_id FK "→ user"
    id organization_id FK "→ organization, empty = no team"
    boolean is_read
  }
  organization ||--o{ notification : "owns"
```
