# Data changes — fix-lane-fifteen-edge-cases-2026-12-23-ayen

No table, column, index, constraint or policy changes. One migration, `20261223071528_app_member_organization_counts_stopped_automations.sql`, replaces the body of `app.list_organization_counts_for_user` ([D17](decisions.md)): `live_automations_count` leaves stopped automations out.

```mermaid
erDiagram
  automations ||--o{ health_problems : "has"
  automations ||--o{ automation_runs : "starts"
  automation_runs ||--o{ instagram_outgoing_messages : "sends"
```

| Table | Before → after |
| --- | --- |
| `app.health_problems` | unchanged — `detail` of a delivery problem also holds `reasons` ([D10](decisions.md)) |
| `app.automations` | unchanged — the stored stop is read into the health served ([D7](decisions.md)) |
