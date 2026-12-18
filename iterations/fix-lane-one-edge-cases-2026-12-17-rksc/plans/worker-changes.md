# Worker changes — fix-lane-one-edge-cases-2026-12-17-rksc

No piece of background work is added or removed. One changes:

| Background work | When | On failure | Who is told | Before → after | Source |
| --- | --- | --- | --- | --- | --- |
| Upload tombstone clean-up (removes the stored object of a deleted upload) | on its existing schedule, for each deleted upload past retention | retried on the next pass, as today | nobody, as today | it removed only the pending key, so a confirmed file's final object stayed forever → it removes the object at its real key (final when confirmed, pending otherwise) | [BRIEF 6](../intake-files/BRIEF.md) · UP3 |
