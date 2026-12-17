# Quality requirements — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

How well it behaves.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.impossible-ids-are-not-found` | CHANGED | An id or code that can not exist answers 404, not 400 / 414 | [clear-error-answers](../features/clear-error-answers/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.impossible-ids-are-not-found` | 414 raw body / 400 | 404 in the standard shape | D7, D16 |
