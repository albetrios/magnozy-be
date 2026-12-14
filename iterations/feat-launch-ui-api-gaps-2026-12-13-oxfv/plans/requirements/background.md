# Background — feat-launch-ui-api-gaps-2026-12-13-oxfv

The rules all background work here follows; the list of background work itself is [`worker-changes.md`](../worker-changes.md).

| Id | Kind | Requirement |
| --- | --- | --- |
| `background.hand-over-stops-automation` | CHANGED | With hand-over on, a team reply takes the conversation as today, stops the contact's open automation run and marks the conversation as waiting on the team; with it off, a team reply does not take the conversation or pause the automation (B8, D9). |
| `background.quiet-hours-hold` | NEW | With quiet hours on, an opening message or private reply due between 22:00 and 08:00 in the organization's time zone waits and goes out at 08:00; nothing is skipped (B8, D10 — *pending your answer*). |
| `background.bulk-delete-grace` | CHANGED | A contact bulk delete starts no sooner than 10 seconds after it was asked for; cancelled inside that window, nothing is erased (B17, D12). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.hand-over-stops-automation` | a team reply always takes the conversation and holds waiting messages; the run itself is not stopped | the switch decides; on also stops the open run and marks the conversation waiting on the team | B8, D9 |
| `background.bulk-delete-grace` | the first piece is queued at once | the first piece waits 10 seconds | B17, D12 |
