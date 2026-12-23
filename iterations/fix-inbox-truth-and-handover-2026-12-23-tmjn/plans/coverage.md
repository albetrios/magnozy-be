# Coverage — fix-inbox-truth-and-handover-2026-12-23-tmjn

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [BRIEF.md:7](../intake-files/BRIEF.md) | The owner's message from the Instagram app is never thrown away (bug #1) | `integrations.owner-message-kept` | [owner-message-kept](features/owner-message-kept/story.md) | AC1, AC2 | covered |
| [BRIEF.md:8](../intake-files/BRIEF.md) | The chat list follows an unsend and an edit (bug #2) | `data.list-follows-changes` | [list-follows-changes](features/list-follows-changes/story.md) | AC3, AC4 | covered |
| [BRIEF.md:9](../intake-files/BRIEF.md) | A file the team sent shows in the chat (bug #3) | `files.team-file-shown` | [team-file-shown](features/team-file-shown/story.md) | AC5 | covered |
| [BRIEF.md:10](../intake-files/BRIEF.md) | Only a reply Instagram took stops (bug #4) | `background.failed-reply-changes-nothing` | [failed-reply-changes-nothing](features/failed-reply-changes-nothing/story.md) | AC6, AC7 | covered |
| [BRIEF.md:11](../intake-files/BRIEF.md) | A member who may no longer answer chats holds none (bug #5) | `access.holder-may-answer` | [no-chats-for-viewer](features/no-chats-for-viewer/story.md) | AC8, AC9 | covered |
| [BRIEF.md:12](../intake-files/BRIEF.md) | A message with link buttons keeps its words (bug #6) | `data.button-text-kept` | [button-text-kept](features/button-text-kept/story.md) | AC10 | covered |
| [BRIEF.md:36](../intake-files/BRIEF.md) | AC1 | `integrations.owner-message-kept` | [owner-message-kept](features/owner-message-kept/story.md) | AC1 | covered |
| [BRIEF.md:37](../intake-files/BRIEF.md) | AC2 | `integrations.owner-message-kept` | [owner-message-kept](features/owner-message-kept/story.md) | AC2 | covered |
| [BRIEF.md:38](../intake-files/BRIEF.md) | AC3 | `data.list-follows-changes` | [list-follows-changes](features/list-follows-changes/story.md) | AC3 | covered |
| [BRIEF.md:39](../intake-files/BRIEF.md) | AC4 | `data.list-follows-changes` | [list-follows-changes](features/list-follows-changes/story.md) | AC4 | covered |
| [BRIEF.md:40](../intake-files/BRIEF.md) | AC5 | `files.team-file-shown` | [team-file-shown](features/team-file-shown/story.md) | AC5 | covered |
| [BRIEF.md:41](../intake-files/BRIEF.md) | AC6 | `background.failed-reply-changes-nothing` | [failed-reply-changes-nothing](features/failed-reply-changes-nothing/story.md) | AC6 | covered |
| [BRIEF.md:42](../intake-files/BRIEF.md) | AC7 | `background.failed-reply-changes-nothing` | [failed-reply-changes-nothing](features/failed-reply-changes-nothing/story.md) | AC7 | covered |
| [BRIEF.md:43](../intake-files/BRIEF.md) | AC8 | `access.holder-may-answer` | [no-chats-for-viewer](features/no-chats-for-viewer/story.md) | AC8 | covered |
| [BRIEF.md:44](../intake-files/BRIEF.md) | AC9 | `access.holder-may-answer` | [no-chats-for-viewer](features/no-chats-for-viewer/story.md) | AC9 | covered |
| [BRIEF.md:45](../intake-files/BRIEF.md) | AC10 | `data.button-text-kept` | [button-text-kept](features/button-text-kept/story.md) | AC10 | covered |
| [BRIEF.md:26](../intake-files/BRIEF.md) | Rules | every requirement above | — | AC1–AC10 | covered ([D6](decisions.md), [D12](decisions.md), [D13](decisions.md)) |
| [BRIEF.md:49](../intake-files/BRIEF.md) | Every other bug of the page | — | — | — | out-of-scope ([D2](decisions.md)) |
| [BRIEF.md:50](../intake-files/BRIEF.md) | Old button messages' words | — | — | — | out-of-scope ([D16](decisions.md)) |
| [BRIEF.md:51](../intake-files/BRIEF.md) | A suspended member's chats | — | — | — | out-of-scope ([D13](decisions.md)) |
| [BRIEF.md:52](../intake-files/BRIEF.md) | The unread count after an unsend | — | — | — | out-of-scope ([D10](decisions.md)) |

## Reconciliation

n/a — a brief from scratch has no PRD and no schema-routes to reconcile.

## Delta

n/a — initial.
