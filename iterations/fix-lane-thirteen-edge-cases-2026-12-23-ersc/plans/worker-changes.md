# Worker changes — fix-lane-thirteen-edge-cases-2026-12-23-ersc

Iteration `fix-lane-thirteen-edge-cases-2026-12-23-ersc` · MODE initial · 2026-12-23

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | take in a shared post | when her message arrives, as today | the shared post's owner, the post when it is the account's own | the owner read fails: logged, the share starts no "your post" automation, the message is taken in as always; a refused token breaks the connection, her message still taken in | nobody new | `operations.own-shared-post-only` | [BRIEF.md:7](../intake-files/BRIEF.md) |
| WC-2 | CHANGED | take in a link open, an ad open or a starter question | when it arrives, as today | her first message time; the welcome | as today: the event's unit rolls back and is retried | nobody new | `operations.welcome-after-unanswered-start` | [BRIEF.md:8](../intake-files/BRIEF.md) |
| WC-3 | CHANGED | send a follow-up planned before a live edit | when it is due, as today | the waiting message's place in the edited list | as today | nobody new | `operations.live-edit-keeps-the-rest` | [BRIEF.md:38](../intake-files/BRIEF.md) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | a shared post | who it answers | any shared post starts an "any post" automation | only the account's own post does | [D8](decisions.md)–[D11](decisions.md) |
| WC-2 | a bare link or ad open nothing takes | her first message | counted as her first message | not counted | [D13](decisions.md) |
| WC-2 | a starter question nothing takes | the welcome | skipped; the catch-all may answer over the owner | the welcome answers a new person; the catch-all waits while the owner chats | [D12](decisions.md), [D14](decisions.md) |
| WC-3 | a waiting follow-up | a message before it is removed | cancelled when its number is past the new count | still sent, at its time | [D21](decisions.md)–[D23](decisions.md) |
