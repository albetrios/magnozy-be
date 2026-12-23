# Route changes — fix-lane-fourteen-edge-cases-2026-12-23-qalx

Iteration `fix-lane-fourteen-edge-cases-2026-12-23-qalx` · MODE initial · Intake hash `32438d26c374` · 2026-12-23

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Contacts and segments | 0 | 4 | 0 |
| Usage | 0 | 2 | 0 |

No route is added, removed or renamed, and no status, access rule, idempotency rule, request body or response shape changes. Paths under `/api/v1`.

## Contacts and segments

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/contacts` | contact · read | the list's `conditions` with a day window (C3) | [BRIEF.md:9](../intake-files/BRIEF.md) |
| RC-2 | CHANGED | GET | `/api/v1/app/segments` | contact · read | each segment's count (C3) | [BRIEF.md:9](../intake-files/BRIEF.md) |
| RC-3 | CHANGED | GET | `/api/v1/app/segments/{segment_id}` | contact · read | the segment's count (C3) | [BRIEF.md:9](../intake-files/BRIEF.md) |
| RC-4 | CHANGED | POST | the contact bulk, delete and export calls that take the list's filter | as today | the same `conditions` (C3) | [BRIEF.md:9](../intake-files/BRIEF.md) |

## Usage

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-5 | CHANGED | GET | `/api/v1/app/usage` | as today | the DM count, flag on (C2) | [BRIEF.md:8](../intake-files/BRIEF.md) |
| RC-6 | CHANGED | GET | `/api/v1/billing/entitlements` | as today | the DM count, flag on (C2) | [BRIEF.md:8](../intake-files/BRIEF.md) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1–RC-4 | contacts, segments | behaviour | "within N days" = the last N × 24 hours | from midnight in the organization's time zone, N − 1 days before today | [D15](decisions.md) |
| RC-5, RC-6 | usage, entitlements | behaviour, flag on | the count stops after its first read of a period | it moves with every DM sent | [D13](decisions.md) |

Built: RC-1 to RC-4 with R3, RC-5 and RC-6 with R1 — [AS-BUILT.md](../AS-BUILT.md).
