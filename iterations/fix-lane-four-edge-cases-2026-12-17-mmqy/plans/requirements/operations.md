# Operations requirements — fix-lane-four-edge-cases-2026-12-17-mmqy

What users can do.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.notification-rule-save-repeatable` | CHANGED | Saving the same team notification rule several times at once answers OK every time | [owner-and-team-lists](../features/owner-and-team-lists/story.md) |
| `operations.my-teams-own-page-marker` | CHANGED | The "my teams" list takes only its own next-page markers; any other starts at page 1 | [owner-and-team-lists](../features/owner-and-team-lists/story.md) |
| `operations.card-setup-needs-billing-account` | CHANGED | Card setup on a team with no billing account answers a clear 422 with its own reason | [clear-error-messages](../features/clear-error-messages/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.notification-rule-save-repeatable` | an extra save could fail with 422 "One of the values is not allowed" | every save answers 200 | D7 |
| `operations.my-teams-own-page-marker` | another list's marker silently skipped a team | it is ignored; the list starts at page 1 | D8 |
| `operations.card-setup-needs-billing-account` | 422 "This subscription is in a terminal state …", no reason | 422 "Choose a plan first …", reason `billing_account_missing` | D10 |
