# Data changes — fix-partly-fixed-bugs-2026-12-22-gsei

No table, column, index, constraint, policy, function or migration is added, changed or removed. Bug 35's data fix is a run-time guard ([D5](decisions.md)): no stored row changes. Bug 20 reads columns that already exist.

| Object | Change | Before → after |
| --- | --- | --- |
| `app.automations.target_scope`, `target_starts_at`, `target_ends_at` | none — the list's read adds them to its row (R1) | read by the one-automation read only → also by the list ([D11](decisions.md)) |
| `app.automations.steps` (`hello.on`) | none — read as today; the run engine ignores it for the D6 starts (R2) | a stored hello on a link, starter or story automation was sent → it is not sent; the row is untouched ([D5](decisions.md)) |

## Stage 1 — existing tables read

### `app.automations` (EXISTING)

- **Holds:** one automation per row.
- **Sources:** [BRIEF.md:5](../intake-files/BRIEF.md), [BRIEF.md:6](../intake-files/BRIEF.md).
- **Added / replaced:** nothing.
- **Open:** none.

```mermaid
erDiagram
  automation["automation · EXISTING · app.automations"] {
    id id PK
    choice trigger_type "read by the hello guard (D6)"
    choice target_scope "now in the list row (D11)"
    datetime target_starts_at "now in the list row"
    datetime target_ends_at "now in the list row"
    json steps "hello.on read as today; ignored for link, starter, story starts"
  }
```

## Bug 35 — how many automations the guard silences ([D7](decisions.md))

Local seeded database: 0 automations in all, so 0. Production: unverified (no access from this session). Count it read-only with:

```sql
SELECT trigger_type, status, count(*)
FROM app.automations
WHERE deleted_at IS NULL
  AND steps -> 'hello' ->> 'on' = 'true'
  AND trigger_type IN ('ref_link', 'starter_question', 'story_reply', 'story_mention', 'story_repost')
GROUP BY trigger_type, status
ORDER BY trigger_type, status;
```

The guard changes none of these rows; it stops their hello at send time.
