# Quality requirements — fix-partly-fixed-bugs-2026-12-22-gsei

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.search-checked-once` | CHANGED | The inbox search is checked once on the typed text and its leading `@` dropped once, so `@q` searches `q` and never answers 400; `@` alone still answers 400; the contacts search keeps its rules | [inbox-search-at-sign](../features/inbox-search-at-sign/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.search-checked-once` | `@q` answered 400 (checked twice) | 200, searching `q` | D12, D13 |
