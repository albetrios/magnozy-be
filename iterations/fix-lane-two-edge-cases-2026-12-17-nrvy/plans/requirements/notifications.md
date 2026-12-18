# Notifications requirements — fix-lane-two-edge-cases-2026-12-17-nrvy

Who is told what.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `notifications.team-rule-followed` | CHANGED | A team notification rule's default and mandatory flags decide delivery with the mute | [team-notification-rules](../features/team-notification-rules/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.team-rule-followed` | only the mute was read | mute → mandatory → person's choice → team default → kind default | [D13](../decisions.md) |
