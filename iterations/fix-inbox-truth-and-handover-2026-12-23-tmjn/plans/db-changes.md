# Data changes — fix-inbox-truth-and-handover-2026-12-23-tmjn

No table, column, index or policy is added, changed or removed.

| Object | Change | Before → after |
| --- | --- | --- |
| the conversation's newest-message line | CORRECTED ONCE | the words of an unsent newest message → empty; the first words of an edited one → its new words ([D9](decisions.md)) |
| a team reply's stored file | a new optional entry in the existing JSON | — → Instagram's own id of the file message ([D7](decisions.md)) |

```mermaid
erDiagram
  instagram_conversation["instagram_conversation · EXISTING · app.instagram_conversations"] {
    id id PK
    text last_message_preview "CHANGED: follows an unsend and an edit"
    id taken_by_membership_id FK "→ membership"
  }
  instagram_conversation_message["instagram_conversation_message · EXISTING · app.instagram_conversation_messages"] {
    id id PK
    id instagram_conversation_id FK
    text text "CHANGED: kept for button messages"
    json attachments "CHANGED: a team file keeps its message id"
    boolean is_unsent
  }
  membership["membership · EXISTING · tenancy.memberships"] {
    id id PK
    id role_id FK
  }
  instagram_conversation ||--o{ instagram_conversation_message : "holds"
  membership ||--o{ instagram_conversation : "holds"
```
