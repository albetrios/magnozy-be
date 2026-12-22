# Worker changes — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

Iteration `fix-inbox-keys-audit-and-invites-2026-12-22-iorf` · MODE initial · Intake hash `ea3863482025` · 2026-12-22

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | write the staged audit events to the audit log | on its schedule, as today | the outbox rows and the audit log | as today: a failed row is tried again, then marked failed | nobody | `quality.audit-event-time` | [BRIEF.md:9](../intake-files/BRIEF.md) | — |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | write the staged audit events | the time and the order | every row of a batch got the time of the drain, in no fixed order | each row keeps its event's time; the batch is written oldest first | [D12](decisions.md), [D13](decisions.md) |
