# Files requirements — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

Files and uploads.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `files.in-use-not-deletable` | NEW | A file a team logo or profile photo uses can not be deleted | [upload-in-use](../features/upload-in-use/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.in-use-not-deletable` | deleted, the picture broke | 409 `upload_in_use` | D14 |
