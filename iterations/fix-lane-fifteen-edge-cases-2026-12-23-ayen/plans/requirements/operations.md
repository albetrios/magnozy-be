# Requirements — Operations

- `operations.stop-reads-as-stopped` (#25, CHANGED) — an automation with an automatic stop reads as stopped wherever its health is read, at once.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.stop-reads-as-stopped` | healthy or degraded, and counted as live | stopped, with its reason, and not counted | D7, D9 |
