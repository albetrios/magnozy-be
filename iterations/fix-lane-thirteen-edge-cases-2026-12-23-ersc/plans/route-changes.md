# Route changes — fix-lane-thirteen-edge-cases-2026-12-23-ersc

Iteration `fix-lane-thirteen-edge-cases-2026-12-23-ersc` · MODE initial · 2026-12-23

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

## Automations

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (answer only) | GET | `/api/v1/app/automations` | automation · read | list automations | [BRIEF.md:20](../intake-files/BRIEF.md) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /api/v1/app/automations` | each row's `summary` | keywords, first message, first button, message count | the same and `has_follow_step` | [D15](decisions.md) |
| RC-1 | `GET /api/v1/app/automations` | `meta.totals` | `live_count`, `runs_started` | the same and `answering_count` | [D16](decisions.md) |
