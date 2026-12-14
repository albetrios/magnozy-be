# Data — feat-launch-ui-api-remainder-2026-12-14-atct

Design: [`routes-final.md`](../routes-final.md). Diagram and table section: [`db-changes.md`](../db-changes.md) › Stage 1.

| Id | Kind | Requirement |
| --- | --- | --- |
| `data.channel-connection-business-name` | NEW | Each Meta connection keeps its business portfolio's display name as last read from Meta; unknown (`null`) until read; older connections fill at their next token check (BRIEF item 3, [D5](../decisions.md)). |

Nothing else is stored: followers, automation summaries, the checklist, segment matches, ad-account counts and the AI
writer's text are read or computed at request time.

## Before → after

none — every requirement here is NEW
