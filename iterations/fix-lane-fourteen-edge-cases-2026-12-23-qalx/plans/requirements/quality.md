# Quality requirements — fix-lane-fourteen-edge-cases-2026-12-23-qalx

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.one-count-month` | CHANGED | the process that sends and the process that shows the count use the same month | [count-keeps-moving](../features/count-keeps-moving/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.one-count-month` | flag on: the worker counts by calendar month, the API by billing period | both by billing period | D13 |
