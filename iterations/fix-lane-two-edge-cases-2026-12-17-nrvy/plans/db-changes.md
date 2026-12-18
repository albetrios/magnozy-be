# Data changes — fix-lane-two-edge-cases-2026-12-17-nrvy

**No table, column, index, constraint or migration changes.** This iteration changes how existing rows are read and written, not what is stored ([D9](decisions.md)).

| Table | Change | Before → after |
| --- | --- | --- |
| `organizations` (tenancy) | none to the schema; the owner update also matches the current owner | two transfers could both write → the second matches nothing |
| `webhooks` (notify) | none to the schema; the upsert's update runs only for a soft-deleted row | a live row was overwritten → a live row is left as it is (409) |
| `organization_notification_policies` (tenancy, read by the notify dispatch) | none to the schema; `default_enabled` and `is_mandatory` are read | stored and ignored → followed by the dispatch |
| `instagram_comments` (app) | none to the schema; a gone outcome wins over a reply | saved as answered → saved deleted |
| `auth_methods` (auth) | none to the schema; a second live email-code row is refused | one row per call → at most one new row |

```mermaid
erDiagram
  organizations ||--o{ memberships : "has, one Owner"
  organizations ||--o{ webhooks : "one live row per url"
  organizations ||--o{ organization_notification_policies : "one rule per type and channel"
  users ||--o{ auth_methods : "one live email-code row"
```
