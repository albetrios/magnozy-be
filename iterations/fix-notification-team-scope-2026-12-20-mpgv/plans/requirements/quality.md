# Quality — fix-notification-team-scope-2026-12-20-mpgv

- `quality.unread-count-cache-per-team` (CHANGED) — the cached unread count is kept for the team it was counted in; a read for another team is a miss and counts again; every existing invalidation (by the person's public id) still clears it; a stale badge still reads high, never low ([D8](../decisions.md)).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.unread-count-cache-per-team` | one cached count per person, served to every team | one cached count per person, served only to the team it was counted in | D8 |
