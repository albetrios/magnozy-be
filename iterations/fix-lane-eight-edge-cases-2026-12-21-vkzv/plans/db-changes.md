# Data changes — fix-lane-eight-edge-cases-2026-12-21-vkzv

No table, column, index, constraint or policy changes. Every fix in this iteration is in code paths over existing rows (automation runs, Instagram webhook events, notifications).

```mermaid
erDiagram
  automation_runs }o--|| automations : "runs of"
  notifications }o--|| organizations : "notices of"
```

| Table | Before → after |
| --- | --- |
| `app.automation_runs` | unchanged — `once_key` values for a story mention / repost with no story id change from `mention:any` / `repost:any` to `mention:<event id>` / `repost:<event id>` ([D10](decisions.md)) |
| `notify.notifications` | unchanged — `action_url` of notices made from now on carries `/organization/<slug>` ([D13](decisions.md)) |
