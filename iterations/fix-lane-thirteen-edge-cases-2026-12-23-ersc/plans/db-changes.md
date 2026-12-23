# Data changes — fix-lane-thirteen-edge-cases-2026-12-23-ersc

No table, column, index, constraint, policy or function is added, changed or removed. What changes is when one existing value is written.

| Object | Change | Before → after |
| --- | --- | --- |
| `app.instagram_media` — the account's posts | values only (#3) | stored on a comment, a pick or a listing → also when an own post is shared and was not stored ([D11](decisions.md)) |

```mermaid
erDiagram
  instagram_media["instagram_media · EXISTING · app.instagram_media"] {
    text instagram_media_id
  }
```
