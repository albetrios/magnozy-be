# Files requirements — fix-lane-eleven-edge-cases-2026-12-21-xehz

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `files.data-export-names-role` | CHANGED | Each team in the "download my data" file names the person's main role in `role` and the membership status in its own `status` | [export-names-role](../features/export-names-role/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.data-export-names-role` | `role` held the membership status | `role` the main role's name; `status` the status | D9, D10 |
