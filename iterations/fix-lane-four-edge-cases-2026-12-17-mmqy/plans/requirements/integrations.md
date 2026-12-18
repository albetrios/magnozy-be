# Integrations requirements — fix-lane-four-edge-cases-2026-12-17-mmqy

Outside systems.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `integrations.webhook-allow-list-first` | CHANGED | A webhook address is checked against the allow list before any DNS lookup, and each refusal has its own message | [clear-error-messages](../features/clear-error-messages/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.webhook-allow-list-first` | DNS lookup first; a host off the allow list got "must not point to localhost or private networks" | allow list first; "This address is not on the webhook allow list" | D9 |
