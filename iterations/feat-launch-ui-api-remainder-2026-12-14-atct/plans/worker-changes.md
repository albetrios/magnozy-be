# Worker changes — feat-launch-ui-api-remainder-2026-12-14-atct

Mode initial (Baseline `none`) · Intake mode brief · Intake hash `cb18d09b1492` · 2026-12-14. WHAT only: kickoff names
the queues, jobs and workers and records them in `AS-BUILT.md`. Rules every piece follows:
[`requirements/background.md`](requirements/background.md).

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the scheduled token check of each Meta connection also reads and stores the business portfolio's name | its usual schedule | the connection's `business_name` | a refused or empty name read leaves the stored name and does not fail the check; the check's own failures behave as today; a repeat writes the same value | nobody | `background.token-check-business-name` | `intake-files/BRIEF.md:13-15` |
| WC-2 | CHANGED | counting a segment's audience, and resolving a broadcast's audience when it sends, understand the any-automation and username conditions | as today (a segment saved or counted; a broadcast sent) | reads contacts and automation runs | as today: retried; a count is safe to repeat | nobody | `operations.segment-any-automation`, `operations.segment-username-condition` | `intake-files/BRIEF.md:19-20` |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | Meta token check | what it reads and writes | permissions and assigned accounts; no business identity read | also the portfolio's name, stored on the connection | D5, D10 |
| WC-2 | audience count and broadcast audience | condition shapes | `automation` needs one automation; no `username` | any automation of the account; `username` contains / is | D13, D14 |

No other background work changes: the connect callback, the ad-account count, the checklist, the upload read and the
AI writer all run inside the request; the AI writer stores nothing and sends nothing.
