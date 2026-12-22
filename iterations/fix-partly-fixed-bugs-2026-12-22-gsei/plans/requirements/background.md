# Background requirements — fix-partly-fixed-bugs-2026-12-22-gsei

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.no-hidden-hello` | CHANGED | A run of a link, conversation-starter or story automation never sends a hello, whatever its stored step says; every other start sends its hello as today; no stored row changes | [no-hidden-hello](../features/no-hidden-hello/story.md) |

Timing, retries and limits unchanged ([worker-changes.md](../worker-changes.md) WC-1).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.no-hidden-hello` | a stored hello on any start was sent | not sent for the D6 starts | D5, D6 |
