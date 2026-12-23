# Worker changes — fix-broadcasts-tell-the-truth-2026-12-23-pkas

Iteration `fix-broadcasts-tell-the-truth-2026-12-23-pkas` · MODE initial · Intake hash `a36554612a1c` · 2026-12-23

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | end finished and cancelled broadcasts | every minute, as today | also cancels an unfinished broadcast whose account is disconnected | as today: tried again the next minute | nobody | `background.disconnected-broadcasts-end` | [BRIEF.md:10](../intake-files/BRIEF.md) | `broadcast-end` duty · 3a0f2d3 |
| WC-2 | CHANGED | save the result of a broadcast message | after each send, as today | the broadcast's numbers | as today | nobody | `operations.sent-one-rule` | [BRIEF.md:12](../intake-files/BRIEF.md) | the send result save · 8e6dd1a |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | end finished and cancelled broadcasts | which it finds | never looked at the account | an unfinished one of a disconnected account ends as cancelled, its people skipped | [D13](decisions.md) |
| WC-2 | save the result of a broadcast message | the numbers | an unclear answer counted nowhere | it counts in sent and as not confirmed; a late proof confirms it | [D14](decisions.md) |
