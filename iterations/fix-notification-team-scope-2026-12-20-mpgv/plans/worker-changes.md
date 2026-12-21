# Worker changes — fix-notification-team-scope-2026-12-20-mpgv

Mode initial · Intake hash `45b7f8ec019c` · 2026-12-20

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 0 | 0 |

n/a — no background work changes. The notification dispatch worker, the fan-outs and the enqueue-rollback delete keep invalidating the cached count by the person's public id, as today ([D8](decisions.md)).
