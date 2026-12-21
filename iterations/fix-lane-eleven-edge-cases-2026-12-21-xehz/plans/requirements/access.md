# Access requirements — fix-lane-eleven-edge-cases-2026-12-21-xehz

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `access.invite-preview-ended-membership` | CHANGED | The invitation page's preview answers `revoked` when the membership the invitation made has ended (left, removed), accepted or not; `accepted` only while that membership is there | [invite-after-leaving](../features/invite-after-leaving/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.invite-preview-ended-membership` | an accepted invitation always answered `accepted` | `revoked` once its membership ended | D11, D12 |
