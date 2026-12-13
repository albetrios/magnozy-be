# Notifications — feat-launch-ui-api-gaps-2026-12-13-oxfv

Who is told what, through which channel, when.

| Id | Kind | Requirement |
| --- | --- | --- |
| `notifications.invitation-link-path` | CHANGED | The invitation email links to the app's invite screen at `/invite/<invitation id>?token=<token>` (B2). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.invitation-link-path` | `/accept-invite/<id>?token=…` | `/invite/<id>?token=…`; old links redirected by the app | B2 |
