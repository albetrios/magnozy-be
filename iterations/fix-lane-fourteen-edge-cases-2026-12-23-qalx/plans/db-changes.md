# Data changes — fix-lane-fourteen-edge-cases-2026-12-23-qalx

Iteration `fix-lane-fourteen-edge-cases-2026-12-23-qalx` · MODE initial · Intake hash `32438d26c374` · 2026-12-23

No table, column, index, constraint, policy or function is added, changed or removed, and there is no migration. Stored values change only as below.

| Object | Change | Before → after |
| --- | --- | --- |
| `app.instagram_conversation_messages` — `sent_content` | values only (C1) | button titles stored with the raw `{name}` → stored as sent, with her name |
| `app.message_month_counts` | values only (C2, flag on) | the worker adds to the calendar-month row → to the billing-period row the API reads |
| `tenancy.organizations` — `timezone` | read (C3) | not read by the audience conditions → read once for a tree with a day window |

## Overview

```mermaid
erDiagram
  organization["organization · EXISTING · tenancy.organizations"]
  message_month_count["message_month_count · EXISTING · app.message_month_counts"]
  instagram_conversation_message["instagram_conversation_message · EXISTING · app.instagram_conversation_messages"]
  organization ||--o{ message_month_count : "counts by period"
  organization ||--o{ instagram_conversation_message : "holds"
```
