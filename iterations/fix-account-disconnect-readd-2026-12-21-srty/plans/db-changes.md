# Data changes — fix-account-disconnect-readd-2026-12-21-srty

**No table, column, index, constraint or migration changes.** What changes is which rows a disconnect writes.

| Table | Change | Before → after |
| --- | --- | --- |
| `app.automations` | none to the schema | a disconnect (account or business) left the account's `live` automations `live` → they become `paused` in the disconnect's commit ([D3](decisions.md), [D7](decisions.md)) |
| `app.channel_connections` | none to the schema | unchanged writes; only the callback's answer reads whether the row was revoked before the login ([D11](decisions.md)) |

## Stage 1 — no table is built

```mermaid
erDiagram
  channel_connection["channel_connection · EXISTING · app.channel_connections"]
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  automation["automation · EXISTING · app.automations"]
  channel_connection ||--o{ channel_account : "holds"
  channel_account ||--o{ automation : "answers with"
```
