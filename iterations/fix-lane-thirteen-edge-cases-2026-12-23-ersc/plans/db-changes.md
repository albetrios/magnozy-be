# Data changes — fix-lane-thirteen-edge-cases-2026-12-23-ersc

No table, column, index, constraint, policy or function is added, changed or removed. What changes is when two existing values are written.

| Object | Change | Before → after |
| --- | --- | --- |
| `app.contact_activities` — her first message time | values only (#9) | set by any link or ad open → set by a bare open only when an automation took it ([D13](decisions.md)); every other kind as today |
| `app.instagram_media` — the account's posts | values only (#3) | stored on a comment, a pick or a listing → also when an own post is shared and was not stored ([D11](decisions.md)) |

```mermaid
erDiagram
  contact_activity["contact_activity · EXISTING · app.contact_activities"] {
    datetime first_message_at "CHANGED: when it is written"
  }
  instagram_media["instagram_media · EXISTING · app.instagram_media"] {
    text instagram_media_id
  }
```
