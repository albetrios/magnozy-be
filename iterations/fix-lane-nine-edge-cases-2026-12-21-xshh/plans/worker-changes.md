# Worker changes — fix-lane-nine-edge-cases-2026-12-21-xshh

Iteration `fix-lane-nine-edge-cases-2026-12-21-xshh` · MODE initial (Baseline none) · Intake hash `6cf1133a2180` · 2026-12-21.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

No piece of background work is added or removed. The wake of held automation messages after a release is reused as it is (the after-commit wake a manual release and the idle release already use); it now also follows a membership's ending.

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | wake the automation messages held for a released conversation | once the transaction that ends a membership commits, for each conversation it released | the contact's held messages on that account (promoted and sent by the account's sending lanes) | best effort, as for a manual release today: a failed wake is logged, never the ending's error; never on a rollback; a second wake sends nothing twice | nobody | `background.release-wakes-held-messages` | [BRIEF.md:10](../intake-files/BRIEF.md) |
| WC-2 | CHANGED | end expired invitations | on its schedule, as today | an invited membership; through the leave step, its conversations (none — an invited member holds none) | as today | as today | `operations.membership-end-releases-conversations` | [BRIEF.md:10](../intake-files/BRIEF.md) |
| WC-3 | CHANGED | an automation's tag step (adds or removes a tag on a contact) | on each run that reaches it, as today | the contact's tags: names are written with one space between words; a legacy look-alike matches | as today | nobody | `data.tag-name-single-space` | [BRIEF.md:8](../intake-files/BRIEF.md) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | wake held messages after a release | trigger | after a manual release or the 24-hour idle release only | also after a membership's ending, for every conversation it released | D17 |
| WC-2 | end expired invitations | what the ending does | the leave step's release was not wired: only the membership ended | the wired release runs too (it changes no row for an invitation) | D17 |
| WC-3 | the run's tag step | tag names | `normalizeContactTag` trimmed only | every run of white space becomes one space | D12 |
