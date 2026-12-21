# Operations — fix-notification-team-scope-2026-12-20-mpgv

- `operations.bell-list-team-scope` (CHANGED) — the bell list holds the person's notices of the open team and the notices with no team ([D6](../decisions.md), [D7](../decisions.md)).
- `operations.unread-count-team-scope` (CHANGED) — the badge counts the same set.
- `operations.mark-all-read-team-scope` (CHANGED) — mark-all-read marks only that set; `updated_count` counts what it marked.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.bell-list-team-scope` | every notice of the person, in every team | the open team's and the no-team notices | D6, D7 |
| `operations.unread-count-team-scope` | counted every unread notice of the person | counts the open team's and the no-team ones | D6 |
| `operations.mark-all-read-team-scope` | marked every unread notice, every team | marks only the open team's and the no-team ones | D6 |
