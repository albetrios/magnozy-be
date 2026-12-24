# Worker changes — fix-finish-partly-fixed-2026-12-24-fdys

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 5 | 0 |

No new queue, job or schedule.

| # | Background work | Before | After | On failure | Bug |
| --- | --- | --- | --- | --- | --- |
| WC-1 | `repair-counts` duty (every minute) | deletes old minute counts, compares counts | also recounts each organization's current month once, 10 minutes after the worker starts; it adds what is missing and takes out refused DMs on record | the organization stays due and is tried again after a growing delay; the others go on | R4 #10, [D12](decisions.md)–[D14](decisions.md), [D21](decisions.md), [D27](decisions.md)–[D29](decisions.md), [D31](decisions.md) |
| WC-2 | the every-minute tag-count fold | folds the pending tag changes | first joins two spellings of one tag for the organizations whose tags just changed | that organization waits for the next minute | R5 #9, [D10](decisions.md) |
| WC-3 | Instagram event intake | a share with only a link was no known post, so nobody was thanked | the link is matched to the account's stored posts, then to its newest 150 on Instagram, then to one read by date, read outside the database slot and within Instagram's usage limits | the post stays unknown and nothing is sent | R4 #3, [D6](decisions.md), [D18](decisions.md), [D19](decisions.md), [D24](decisions.md), [D30](decisions.md) |
| WC-4 | the send of a list message | a message removed meanwhile ended the person's run in three cases | the person goes on to the next message still in the automation | as before | R4 #2, [D15](decisions.md)–[D17](decisions.md) |
| WC-5 | the save of a send's result | a DM Instagram refused for good stayed in the month's count | the count is given back and the attempt marked, as the save's last write; the pace limits still count the attempt | as before | R4 #10, [D28](decisions.md), [D31](decisions.md) |
