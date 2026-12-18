# Data changes — fix-lane-six-edge-cases-2026-12-17-piwf

**No table, column, index, constraint or migration changes.** This iteration changes how existing rows are read and written, not what is stored.

| Table | Change | Before → after |
| --- | --- | --- |
| `users` | none to the schema; the invited-user create converges on the email unique violation | a lost create race answered 500 → the loser re-reads the winner's row |
| `organization_api_keys` | none to the schema | a scope could be stored twice → refused before the write |
| `automations` | none to the schema; the date order is checked before the write; the keyword-clash read selects the target columns | a reversed date reached the check constraint (422) → 400 before the query; disjoint-target clashes are filtered in SQL |
| `automation_runs` | none to the schema; `version_numbers.follow_asks` now caps the follow ask | the follow ask grew without limit → at most four |

```mermaid
erDiagram
  users ||--o{ memberships : "invited into"
  organizations ||--o{ organization_api_keys : "holds"
  automations ||--o{ automation_runs : "runs"
```
