# Quality — fix-lane-thirteen-edge-cases-2026-12-23-ersc

- `quality.no-lock-over-instagram` (NEW) — the owner read runs before the event's transaction, never under a lock ([D10](../decisions.md)).
- `quality.fail-quiet` (NEW) — an owner read without an answer never blocks her message and never sends a wrong thank-you ([D9](../decisions.md)).

## Before → after

none — every requirement here is NEW
