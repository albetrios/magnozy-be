Status: ready
Kind: flow
Depends on: none

# audit-times-and-order — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

## Stories

- As an owner reading the audit log I want each row to show when the thing happened so that I can follow what was done, in order.

## Rules

- A log row carries its event's own time and the batch is written oldest first (AL1–AL2) (`quality.audit-event-time`).

## Acceptance criteria

- AC6: An audit row's `created_at` equals the time its event was staged, however late the drain runs (bug 36). — intake-files/BRIEF.md:37
- AC7: Events staged one after another are listed in that order, also when they are drained in one batch or share one time (bug 36). — intake-files/BRIEF.md:38

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `quality.audit-event-time`.
