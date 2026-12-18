# Data requirements — fix-lane-six-edge-cases-2026-12-17-piwf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.one-user-per-email` | CHANGED | Concurrent invites of one new email converge on one user | [invite-race](../features/invite-race/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.one-user-per-email` | the losing create answered 500 | the loser re-reads the winner's user | D7 |
