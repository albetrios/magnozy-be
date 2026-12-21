# Route changes — fix-notification-team-scope-2026-12-20-mpgv

Mode initial · Intake hash `45b7f8ec019c` · 2026-12-20

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

## Notifications

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (behaviour) | GET | `/api/v1/notify/notifications` | signed in (AUTH) | list notifications | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | GET `/api/v1/notify/notifications` — [AS-BUILT R1](../AS-BUILT.md) (R1) |
| RC-2 | CHANGED (behaviour) | GET | `/api/v1/notify/notifications/unread-count` | signed in (AUTH) | unread count | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | GET `/api/v1/notify/notifications/unread-count` — [AS-BUILT R1](../AS-BUILT.md) (R1; cache per team — [AS-BUILT R2](../AS-BUILT.md)) |
| RC-3 | CHANGED (behaviour) | POST | `/api/v1/notify/notifications/mark-all-read` | signed in (AUTH) | mark all read | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | POST `/api/v1/notify/notifications/mark-all-read` — [AS-BUILT R1](../AS-BUILT.md) (R1) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /api/v1/notify/notifications` | behaviour | every notice of the person, in every team | the person's notices of the open team plus the ones with no team | D6, D7 |
| RC-2 | `GET /api/v1/notify/notifications/unread-count` | behaviour | counts every unread notice of the person; the cache served it to every team | counts the same set as RC-1; a count cached for another team is a miss | D8 |
| RC-3 | `POST /api/v1/notify/notifications/mark-all-read` | behaviour | marks every unread notice of the person read, in every team | marks only the RC-1 set; `updated_count` counts those | D6 |

Paths, methods, statuses, inputs and response shapes are unchanged.
