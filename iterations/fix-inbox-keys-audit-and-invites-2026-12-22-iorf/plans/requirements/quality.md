# Quality requirements — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.audit-event-time` | CHANGED | An audit row carries the time its event was staged, and rows are listed in the order the events happened | [audit-times-and-order](../features/audit-times-and-order/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.audit-event-time` | the time of the drain, in no fixed order | the time and the order of the events | D12, D13 |
