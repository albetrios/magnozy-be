# Data changes — fix-lane-one-edge-cases-2026-12-17-rksc

**No table, column, index, constraint or migration changes.** This iteration changes how existing rows are read and written, not what is stored.

| Table | Change | Before → after |
| --- | --- | --- |
| `upload` (upload domain) | none to the schema; confirm and delete read the row `FOR UPDATE` | two writers could act on one row at once → they run one after the other |
| `instagram_conversation_message` and the conversation it belongs to | none to the schema; the write order changes | state, assignment, response time and the analytics count moved before Instagram answered → they move only once it accepts |
| every table holding user text | none to the schema | a NUL reached Postgres and failed the insert → it is refused before the query |

```mermaid
erDiagram
  upload ||--o| storage_object : "lives at one key (pending or final)"
  instagram_conversation ||--o{ instagram_conversation_message : "holds"
```
