# Worker changes — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

Iteration `fix-inbox-keys-audit-and-invites-2026-12-22-iorf` · MODE initial · Intake hash `ea3863482025` · 2026-12-22

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | write the staged audit events to the audit log | on its schedule, as today | the outbox rows and the audit log | as today: a failed row is tried again, then marked failed | nobody | `quality.audit-event-time` | [BRIEF.md:9](../intake-files/BRIEF.md) | — |
| WC-2 | CHANGED | the daily export of the audit log | on its schedule, as today | the exported files of the last three days | as today | nobody; a day exported while an event was still missing is logged as an error | `quality.audit-event-time` | [D19](decisions.md) | — |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | write the staged audit events | the time and the order | every row of a batch got the time of the drain, in no fixed order | each row keeps its event's time; the batch is written oldest first | [D12](decisions.md), [D13](decisions.md) |
| WC-2 | the daily export | which days it writes | every closed day, also when an event of it had not reached the log yet | a day waits for the next run while one of its events is still on its way; the oldest of the three days is written regardless | [D19](decisions.md) |
