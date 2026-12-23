# Data requirements — fix-partly-fixed-bugs-2026-12-22-gsei

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.list-row-post-scope` | CHANGED | Each automation list row names which posts it answers: `target_scope`, `target_starts_at`, `target_ends_at`, as the one-automation read does; additive | [post-scope-in-list](../features/post-scope-in-list/story.md) |

No table or stored value changes ([db-changes.md](../db-changes.md)).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.list-row-post-scope` | only `target_instagram_media_id` | also the scope and its dates | D11 |
