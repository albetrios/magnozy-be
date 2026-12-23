# Integrations requirements — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `integrations.replies-in-order` | CHANGED | Replies of one conversation reach Instagram one after the other, in the order of their `sent_at`; a reply whose turn does not come reaches nobody | [replies-in-order](../features/replies-in-order/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.replies-in-order` | two replies could overtake each other | one at a time, stamped at its turn | D8, D9, D10 |
