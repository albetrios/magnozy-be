# AS-BUILT — fix-automation-delivery-and-builder-2026-12-22-vjpa

What was actually built, row by row, against [KICKOFF.md](KICKOFF.md). Started 2026-12-22.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | #22: "already sent to this comment" is sent or a duplicate | 10 / 2534023, 100 / 2534023 and 10900 read as `already_sent_first`; `sent` when an earlier call of ours was unclear, else `skipped` · `duplicate`; never counted toward a stop; the echo of a delivered first try settles the waiting retry as `sent` | The earlier try is read from the message's attempts, not from `tries`; the echo is matched by payload fingerprint, now kept with the fence off too | A refused file uses a try too, and an owner's retry sets it back to 0; without the match the echo read as a text the owner typed | D5, D6, D30, D32 | `e88c15a`, `e9131a9`, `d3bda23` | diff read by the main agent; full review at the Close |
| R2 | #23: the comment lanes give way only to a DM that can go now | `hasLiveFastMessageDue` counts a message only when the fast lane, the account, her chat and its automation let it go | It also leaves out a paused or suspended account and a taken chat | The same wait for nothing | D7, D31 | `e9131a9` | diff read by the main agent; full review at the Close |
| R3 | #21: a live edit ends the runs waiting for what it removed | `cancelRunsOfRemovedSteps` in the save's own commit; `isRunStuck` frees an already stuck run at her next start | A follow, email or phone step turned off is also passed over when she answers or an unclear result is sent again | The same dead end from the other side | D8, D9, D10, D40 | `2f4bbe9` | diff read by the main agent; full review at the Close |

## Revisions to upcoming rows

none.

## Summary

—

## Standing deviations

—
