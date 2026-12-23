# Data changes — fix-automation-delivery-and-builder-2026-12-22-vjpa

No table, column, index, constraint or policy changes; no migration.

```mermaid
erDiagram
  automations ||--o{ automation_runs : "starts"
  automation_runs ||--o{ instagram_outgoing_messages : "waits for"
  instagram_send_lanes ||--o{ instagram_outgoing_messages : "sends"
```

| Table                             | Before → after                                                                                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.automations`                 | unchanged — a target id the scope does not use is stored empty ([D13](decisions.md))                                                                 |
| `app.automation_runs`             | unchanged — a run whose waiting message a live edit removed ends `cancelled` · `cancelled_by_owner` ([D8](decisions.md))                             |
| `app.instagram_outgoing_messages` | unchanged — a private reply answered "already sent" ends `sent` or `skipped` · `duplicate`, never `failed` · `wrong_permission` ([D5](decisions.md)) |
