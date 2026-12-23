# Worker changes — fix-inbox-truth-and-handover-2026-12-23-tmjn

Iteration `fix-inbox-truth-and-handover-2026-12-23-tmjn` · MODE initial · Intake hash `f1fc2eb23cfc` · 2026-12-23

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 4 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | take in Instagram's copy of the account's own message | on each such event, as today | the team reply, or a new message of the Instagram app; the customer's automation when the copy proves a reply arrived | as today: the event is tried again | nobody | `integrations.owner-message-kept`, `background.failed-reply-changes-nothing` | [BRIEF.md:7](../intake-files/BRIEF.md) | R1, R4 |
| WC-2 | CHANGED | take in an unsend or an edit | on each such event, as today | the message and the chat's list line | as today | nobody | `data.list-follows-changes` | [BRIEF.md:8](../intake-files/BRIEF.md) | R2 |
| WC-3 | CHANGED | save what an automation or a broadcast sent | after each send, as today | the message's words | as today | nobody | `data.button-text-kept` | [BRIEF.md:12](../intake-files/BRIEF.md) | R6 |
| WC-4 | CHANGED | give up a team reply whose process died | every minute, as today | the reply; for a file, the owner's photo kept meanwhile (list line, holder) | as today | nobody | `integrations.owner-message-kept` | [D27](decisions.md) | R1 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the copy of our own message | whose it is | matched to a reply by time | matched by id or words; not sure yet → kept as the owner's, corrected by the reply's own answer | [D6](decisions.md), [D7](decisions.md), [D20](decisions.md) |
| WC-2 | an unsend or an edit | the list line | unchanged | follows the newest message | [D8](decisions.md) |
| WC-3 | what was sent | the words of a button message | not saved | saved | [D16](decisions.md) |
| WC-4 | a lost team file | the owner's photo kept meanwhile | — | shown as the owner's | [D27](decisions.md) |
