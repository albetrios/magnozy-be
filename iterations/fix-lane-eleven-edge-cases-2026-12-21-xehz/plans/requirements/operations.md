# Operations requirements — fix-lane-eleven-edge-cases-2026-12-21-xehz

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.sessions-list-live-only` | CHANGED | "List my active sessions" lists only sessions the refresh would still accept — inside the idle limit and the absolute limit, by the one session lifetime rule, at the server clock | [live-sessions-only](../features/live-sessions-only/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.sessions-list-live-only` | every session not revoked | only the live ones | D13, D14 |
