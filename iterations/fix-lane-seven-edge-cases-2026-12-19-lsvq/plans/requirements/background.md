# Background requirements — fix-lane-seven-edge-cases-2026-12-19-lsvq

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.opt-out-before-stop-holds` | CHANGED | A keyword comment written at or before the contact's STOP leaves the opt-out and starts no run | [opt-out-holds](../features/opt-out-holds/story.md) |
| `background.missed-comments-include-unlogged` | CHANGED | The missed-comments read re-checks a comment with no log whose own event was processed | [missed-comments-answered](../features/missed-comments-answered/story.md) |
| `background.recheck-counts-once` | CHANGED | A re-check event adds nothing to the contact's comment count | [recheck-counts-once](../features/recheck-counts-once/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.opt-out-before-stop-holds` | any keyword comment cleared it | only a comment after STOP | D11 |
| `background.missed-comments-include-unlogged` | only all-`nothing_matched` comments | plus unlogged, processed ones | D12 |
| `background.recheck-counts-once` | +1 per re-check | +0 | D13 |
