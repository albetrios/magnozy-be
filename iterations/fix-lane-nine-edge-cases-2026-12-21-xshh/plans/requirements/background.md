# Background requirements — fix-lane-nine-edge-cases-2026-12-21-xshh

The background work itself is listed in [worker-changes.md](../worker-changes.md). The rules it follows:

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.release-wakes-held-messages` | CHANGED | The automation messages held because a conversation was taken are woken once the membership's ending commits, for each conversation it released — never on a rollback, best effort (a failed wake is logged, never the ending's error), with the wake every other release uses (#58, C5) | [ended-membership-releases-chats](../features/ended-membership-releases-chats/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.release-wakes-held-messages` | woken after a manual or idle release only | also after a membership's ending | D17 |
