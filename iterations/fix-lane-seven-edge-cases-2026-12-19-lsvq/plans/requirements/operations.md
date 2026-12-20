# Operations requirements — fix-lane-seven-edge-cases-2026-12-19-lsvq

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.expired-key-no-rotate` | NEW | Rotating an expired API key answers 409 `api_key_expired` and deletes nothing | [expired-key-rotate](../features/expired-key-rotate/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.expired-key-no-rotate` | deleted, dead key made | 409, nothing changed | D15 |
