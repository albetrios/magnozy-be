# Data changes — fix-broadcasts-tell-the-truth-2026-12-23-pkas

No table, index or policy is added or removed. One table changes.

```mermaid
erDiagram
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  broadcast["broadcast · CHANGED · app.broadcasts"]
  broadcast_recipient["broadcast_recipient · EXISTING · app.broadcast_recipients"]
  channel_account ||--o{ broadcast : "sends"
  broadcast ||--o{ broadcast_recipient : "goes to"
```

## Stage 1 — broadcast

- **Holds:** one broadcast with its status and numbers.
- **Table:** `app.broadcasts`.
- **Sources:** [BRIEF.md:10](../intake-files/BRIEF.md), [BRIEF.md:12](../intake-files/BRIEF.md), [BRIEF.md:13](../intake-files/BRIEF.md).
- **Added:** `unconfirmed` ([D14](decisions.md)); the cancel reason `disconnected` ([D12](decisions.md)).
- **Recounted once:** `sent`, `unconfirmed` and `taps` ([D15](decisions.md)).
- **Open:** nothing.

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
    id channel_account_id FK
    choice status
    choice cancel_reason "CHANGED: also disconnected"
    number matched
    number sent "CHANGED: includes the not confirmed"
    number unconfirmed "ADDED"
    number skipped
    number failed
    number replies
    number taps "CHANGED: people, not taps"
  }
```

| Object | Change | Before → after |
| --- | --- | --- |
| `app.broadcasts.unconfirmed` | ADDED | — → how many of `sent` Instagram never confirmed |
| `app.broadcasts.sent` | CHANGED — its meaning | confirmed only → confirmed and not confirmed |
| `app.broadcasts.taps` | CHANGED — its meaning | every tap → each person once, tracked links included |
| `app.broadcasts.cancel_reason` | CHANGED — its list | five reasons → also `disconnected` |
