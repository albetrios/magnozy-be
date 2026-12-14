# Worker changes — feat-launch-ui-api-gaps-2026-12-13-oxfv

Mode initial (Baseline `none`) · Intake mode brief · Intake hash `dc9e43dba2d5` · 2026-12-13. WHAT only: kickoff names the
queues, jobs and workers and records them in `AS-BUILT.md`. Rules every piece follows: [`requirements/background.md`](requirements/background.md).

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 8 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | send the membership invitation email | a team member invites someone, or resends an invitation | the invitation email — its link now opens the app's invite screen | retried as today; a repeat never sends a second email | the invited person, by email | `notifications.invitation-link-path` | `intake-files/BRIEF.md:21` | queue `mail` (the invitation email's link is `<FRONTEND_URL>/invite/<id>?token=`) · [R2](../AS-BUILT.md) · `b335bae` |
| WC-2 | CHANGED | process Instagram webhook events and run the daily Instagram account check | as today, whenever the Meta app is set up | Instagram connections and accounts | as today | nobody new | `integrations.meta-callback-from-frontend-url` | `intake-files/BRIEF.md:14` | unchanged jobs; "Meta set up" now means three settings (app id, secret, login configuration) · [R6](../AS-BUILT.md) · `b335bae` |
| WC-3 | CHANGED | Sending private replies (the slow lane's turn) holds them through quiet hours | each lane turn | reads the account's switch and the organization's time zone; the lane's wait and next run | the turn is retried as today; nothing is dropped | nobody; the sending status shows `quiet_hours` | B8 quiet hours, *pending your answer (D10)* | `intake-files/BRIEF.md:51` | queue `instagram-send-slow`, job `instagram-send-lane-turn` — private replies wait with `quiet_hours` until 08:00 in the organization's time zone · [R7](../AS-BUILT.md) · `b335bae` |
| WC-4 | CHANGED | Waking idle lanes also wakes lanes asleep for quiet hours | its usual schedule | lanes | retried at its next run | nobody | B8 | `intake-files/BRIEF.md:51` | no scheduled job: the save-time wake `markIdleLanesDue` treats `quiet_hours` like `not_before` · [R7](../AS-BUILT.md) · `b335bae` |
| WC-5 | CHANGED | Erasing bulk-deleted contacts starts 10 s later and stops on a cancelled deletion | 10 s after the bulk delete, then piece by piece | the bulk action row, contacts | retried as today; the 15-minute start deadline still marks a never-started row failed | the owner sees the restore answer | B17 | `intake-files/BRIEF.md:81` | queue `instagram-database-tasks`, job `contact-bulk-action`, first piece delayed 10,000 ms · [R10](../AS-BUILT.md) · `b335bae` |
| WC-6 | CHANGED | The run engine's follow-check result counts a follower gained | when a follow check answers | automation counts | rolls back with the result save, retried as today | nobody | B9 | `intake-files/BRIEF.md:56` | inside the run engine's result save (`app.automation_counts.followers_gained`) · [R13](../AS-BUILT.md) · `b335bae` |
| WC-7 | CHANGED | Saving a sent automation DM counts the automation's message | when a send is confirmed | automation counts | rolls back with the result save, retried as today | nobody | B9 | `intake-files/BRIEF.md:58` | inside the outgoing message's result save (`app.automation_counts.messages_sent`) · [R13](../AS-BUILT.md) · `b335bae` |
| WC-8 | CHANGED | Reading a broadcast button tap from Instagram marks the recipient tapped | when the tap arrives | broadcast recipient, broadcast numbers | rolls back with the event, retried as today | nobody | B6 | `intake-files/BRIEF.md:39` | queue `instagram-webhook` intake; the link-click path stamps through `TrackedLinkBroadcastTapPort` · [R12](../AS-BUILT.md) · `b335bae` |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | send the membership invitation email | the link | `<app address>/accept-invite/<invitation id>?token=…` | `<app address>/invite/<invitation id>?token=…` (old links redirected by the app) | B2 |
| WC-2 | process Instagram webhook events, the daily account check | when the Meta app counts as set up | four settings, the return page among them | three: the app id, its secret and the login configuration (the return page is built from the app address) | B1, D5 (*pending your answer*) |
| WC-3 | slow lane's turn | behaviour | sends private replies whenever the pace allows | between 22:00 and 08:00 (organization time, switch on) sends only replies that would expire before 08:00, else sleeps to 08:00 | D10 (*pending*) |
| WC-4 | idle-lane wake | behaviour | wakes lanes with no wait or a `not_before` wait | also `quiet_hours` lanes at their `next_run_at` | a held lane resumes at 08:00 |
| WC-5 | bulk-delete pieces | behaviour | first piece enqueued at once | first piece 10 s later; refuses before the window ends and on a `cancelled` row | D12 |
| WC-6 | follow-check result | behaviour | saves the follow fact; asks when not following | also +1 `followers_gained` when `following` after an ask | D11 |
| WC-7 | sent-DM save | behaviour | adds `dms_sent` to the day counts | also +1 `messages_sent` on the automation | D11 |
| WC-8 | broadcast tap intake | behaviour | +1 to the broadcast's `taps` | also stamps the recipient's `tapped_at` once | D20 |

No other background work changes: after a retried payment the subscription's status still arrives through Stripe's subscription events (unchanged); revoke-all, the challenge read and the ads give-back run inside the request; the two-factor ticket simply expires; the goal mapping is a one-time migration at deploy.
