# Worker changes — fix-partly-fixed-bugs-2026-12-22-gsei

Iteration `fix-partly-fixed-bugs-2026-12-22-gsei` · MODE initial · Intake hash `dacdfb9ef778` · 2026-12-22

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

No piece of background work is added or removed; no timing, retry or limit changes.

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | an automation's run: its first message | when a person starts an automation, as today | the run's first step and the messages it sends | as today | the person who started it, as today | `background.no-hidden-hello` | [BRIEF.md:6](../intake-files/BRIEF.md) | (filled at build) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | an automation's run | which starts send a stored hello | every automation with `steps.hello.on` sent its hello first | a link (`ref_link`), conversation-starter (`starter_question`) or story (`story_reply`, `story_mention`, `story_repost`) automation skips the hello and starts with its next step (follow, email, phone or the message list); every other start as today; a run already waiting on a hello it sent goes on | [D5](decisions.md), [D6](decisions.md), [D8](decisions.md), [D9](decisions.md) |
