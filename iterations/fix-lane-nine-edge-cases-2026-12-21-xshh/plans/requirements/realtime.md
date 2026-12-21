# Realtime requirements — fix-lane-nine-edge-cases-2026-12-21-xshh

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `realtime.future-cursor-full-reload` | CHANGED | The inbox's live updates keep working when the device clock runs ahead: a changes cursor later than the server's now asks for a full reload and hands back the server's now as the next cursor (#64, C3) | [future-cursor-reloads](../features/future-cursor-reloads/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `realtime.future-cursor-full-reload` | a future cursor was handed back; no update until the server's clock passed it | `is_full_reload_needed: true`, `next_since` = the server's now minus the settle window | D20 |
