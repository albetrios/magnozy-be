# Files requirements — fix-lane-one-edge-cases-2026-12-17-rksc

Uploads.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `files.confirm-repeatable` | CHANGED | Confirming an upload twice answers OK both times and keeps it confirmed | [upload-confirm-delete](../features/upload-confirm-delete/story.md) |
| `files.delete-removes-object` | CHANGED | Deleting an upload, even during its confirm, leaves no stored object | [upload-confirm-delete](../features/upload-confirm-delete/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.confirm-repeatable` | a second confirm could mark a good file failed | idempotent | D10 |
| `files.delete-removes-object` | a delete racing a confirm left the final object | serialized; the real object is removed | D10 |
