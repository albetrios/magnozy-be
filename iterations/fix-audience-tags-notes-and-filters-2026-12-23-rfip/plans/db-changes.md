# Data changes — fix-audience-tags-notes-and-filters-2026-12-23-rfip

No table, column, index, constraint, policy, function or migration is added, changed or removed, and no stored row is rewritten ([D5](decisions.md)).

## Stage 1 — existing tables read

### `app.instagram_comments` (EXISTING)

- **Holds:** every comment on the account's posts, answered or not, for 90 days.
- **Sources:** [intake-files/BRIEF.md:9](../intake-files/BRIEF.md).
- **Added / replaced:** nothing; the "Commented" rule for one post reads it beside the automation comment logs, each comment once ([D8](decisions.md), [D12](decisions.md)).
- **Open:** none.

### `app.contact_activities` (EXISTING)

- **Holds:** a contact's last times: any event, and the last direct message apart.
- **Sources:** [intake-files/BRIEF.md:8](../intake-files/BRIEF.md).
- **Added / replaced:** nothing; the new window reads the direct-message time ([D6](decisions.md)).
- **Open:** none.

```mermaid
erDiagram
  contact["contact · EXISTING · app.contacts"] {
    id id PK
    id first_automation_id FK "any value now askable (D9)"
    text tags "saved composed (D4)"
  }
  contact_activity["contact_activity · EXISTING · app.contact_activities"] {
    id contact_id FK
    datetime last_direct_message_received_at "read by the new window (D6)"
  }
  instagram_comment["instagram_comment · EXISTING · app.instagram_comments"] {
    id id PK
    id contact_id FK
    text instagram_media_id "the post"
  }
  contact ||--|| contact_activity : "last times"
  contact ||--o{ instagram_comment : "wrote"
```
