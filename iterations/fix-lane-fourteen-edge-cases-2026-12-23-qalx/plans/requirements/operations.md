# Operations requirements — fix-lane-fourteen-edge-cases-2026-12-23-qalx

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.name-in-reply-and-buttons` | CHANGED | `{name}` in the public reply and in every button title is her name, else her username, else left out; a title stays within 20 characters and is never blank | [name-everywhere](../features/name-everywhere/story.md) |
| `operations.calendar-day-windows` | CHANGED | "within N days" an owner picks starts at midnight in the organization's time zone, N − 1 days before today | [today-is-today](../features/today-is-today/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.name-in-reply-and-buttons` | filled in message texts only | filled in replies and titles too | D9–D12 |
| `operations.calendar-day-windows` | the last N × 24 hours | the organization's calendar days | D15, D16 |
