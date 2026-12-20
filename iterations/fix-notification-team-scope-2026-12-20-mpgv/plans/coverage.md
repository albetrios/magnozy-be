# Coverage — fix-notification-team-scope-2026-12-20-mpgv

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:56](../intake-files/BRIEF.md) | AC1 — the list holds only the open team's and no-team notices | `operations.bell-list-team-scope` | [bell-team-scope](features/bell-team-scope/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:57](../intake-files/BRIEF.md) | AC2 — the badge counts the same set | `operations.unread-count-team-scope` | [bell-team-scope](features/bell-team-scope/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:58](../intake-files/BRIEF.md) | AC3 — a cached count is never served to another team | `quality.unread-count-cache-per-team` | [bell-team-scope](features/bell-team-scope/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:59](../intake-files/BRIEF.md) | AC4 — mark-all-read marks only that set | `operations.mark-all-read-team-scope` | [bell-team-scope](features/bell-team-scope/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:60](../intake-files/BRIEF.md) | AC5 — a test fails on main and passes with the fix | `quality.unread-count-cache-per-team`, the three operations | [bell-team-scope](features/bell-team-scope/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:61](../intake-files/BRIEF.md) | AC6 — the live repro, before and after | the three operations | [bell-team-scope](features/bell-team-scope/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:63](../intake-files/BRIEF.md) | Out of scope: team name, single-notice routes, other bugs, FE, RLS | — | — | — | out-of-scope ([D5](decisions.md), [D9](decisions.md), [D10](decisions.md)) |

## Reconciliation

n/a — brief from scratch: no `PRD.md` / `schema-routes.md` to reconcile. Checked against the code on `434fe7c` instead: the notification overview says notices "belong to a `(user, organization)` pair" while the repository filters on the user alone — the bug.

## Delta

n/a — initial (Baseline none).
