# Integrations requirements — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

What we send to other services.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `integrations.go-live-content-sendable` | CHANGED | Go-live refuses content Instagram would drop: card button names over 20, card buttons without a link, invisible public replies | [automation-go-live-and-matching](../features/automation-go-live-and-matching/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.go-live-content-sendable` | accepted at go-live, dropped at send | listed in go-live's `409 automation_not_ready` `errors[]`; a live or paused save answers 400 | D19, D29 |
