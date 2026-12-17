# Background requirements — fix-lane-one-edge-cases-2026-12-17-rksc

Rules every piece of background work follows.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.tombstone-removes-real-object` | CHANGED | The tombstone clean-up removes the stored object at its real key | [upload-confirm-delete](../features/upload-confirm-delete/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.tombstone-removes-real-object` | removed the pending key only | removes the object at its real key | D10 |
