# Access requirements — fix-lane-four-edge-cases-2026-12-17-mmqy

Who may do what.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `access.owner-role-by-transfer-only` | CHANGED | A role change never gives the team's Owner role; ownership passes only by transfer | [owner-and-team-lists](../features/owner-and-team-lists/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.owner-role-by-transfer-only` | only an invite refused the Owner role; a role change gave it, leaving two Owners | a role change refuses it with 400 on `role_ids` | D6 |
