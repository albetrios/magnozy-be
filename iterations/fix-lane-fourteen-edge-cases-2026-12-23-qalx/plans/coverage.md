# Coverage — fix-lane-fourteen-edge-cases-2026-12-23-qalx

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [BRIEF.md:7](../intake-files/BRIEF.md) | `{name}` filled in the public reply and every button title (#12) | `operations.name-in-reply-and-buttons` | [name-everywhere](features/name-everywhere/story.md) | AC1, AC2 | covered ([D9](decisions.md)–[D12](decisions.md)) |
| [BRIEF.md:8](../intake-files/BRIEF.md) | the sending side counts in the Billing page's month (#10) | `quality.one-count-month` | [count-keeps-moving](features/count-keeps-moving/story.md) | AC3, AC4 | covered ([D13](decisions.md), [D14](decisions.md)) |
| [BRIEF.md:9](../intake-files/BRIEF.md) | a day window counts calendar days in the team's time zone (#8) | `operations.calendar-day-windows` | [today-is-today](features/today-is-today/story.md) | AC5, AC6 | covered ([D15](decisions.md)–[D17](decisions.md)) |
| [BRIEF.md:17](../intake-files/BRIEF.md) | Screens: none on the server | — | — | — | out-of-scope ([D6](decisions.md)) |
| [BRIEF.md:18](../intake-files/BRIEF.md) | Entities touched | every requirement above | — | AC1–AC6 | covered ([db-changes.md](db-changes.md)) |
| [BRIEF.md:19](../intake-files/BRIEF.md) | Routes: none added; changed answers | every requirement above | — | AC1–AC6 | covered ([route-changes.md](route-changes.md)) |
| [BRIEF.md:23](../intake-files/BRIEF.md) | Rules: reuse the one fill, reader, day read and builder | every requirement above | — | AC1–AC6 | covered ([D13](decisions.md), [D16](decisions.md)) |
| [BRIEF.md:24](../intake-files/BRIEF.md) | Rules: `$` in a name; `{name}` in hello and text still works | `operations.name-in-reply-and-buttons` | [name-everywhere](features/name-everywhere/story.md) | AC1, AC2 | covered |
| [BRIEF.md:25](../intake-files/BRIEF.md) | Rules: flag off counts by calendar month; a DM given back is not counted | `quality.one-count-month` | [count-keeps-moving](features/count-keeps-moving/story.md) | AC4 | covered |
| [BRIEF.md:26](../intake-files/BRIEF.md) | Rules: fixed lookback, hour windows and the broadcast rest unchanged | `operations.calendar-day-windows` | [today-is-today](features/today-is-today/story.md) | AC5 | covered ([D15](decisions.md)) |
| [BRIEF.md:27](../intake-files/BRIEF.md) | Rules: row-level security, idempotency, database context; no migration | every requirement above | — | AC1–AC6 | covered |
| [BRIEF.md:41](../intake-files/BRIEF.md) | Out of scope: website parts, the date property's "within last days", switching the flag on, Lane 13 | — | — | — | out-of-scope ([D6](decisions.md), [D8](decisions.md)) |

## Reconciliation

A brief from scratch (Baseline none): no `PRD.md` or `schema-routes.md` to reconcile. Each bug was read against the code of `main` `9bd38f8` at the pointers the report gave ([D5](decisions.md)).

## Delta

n/a — initial.
