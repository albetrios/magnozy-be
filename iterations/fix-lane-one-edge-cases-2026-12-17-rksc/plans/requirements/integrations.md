# Integrations requirements — fix-lane-one-edge-cases-2026-12-17-rksc

Outside systems.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `integrations.instagram-acceptance-counts` | CHANGED | A reply counts (state, assignment, response time, analytics) only once Instagram accepts it | [inbox-reply-once](../features/inbox-reply-once/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.instagram-acceptance-counts` | counted when saved, before the send | counted when Instagram accepts it | D9 |
