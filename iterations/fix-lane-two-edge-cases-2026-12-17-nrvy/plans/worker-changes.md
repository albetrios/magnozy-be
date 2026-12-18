# Worker changes — fix-lane-two-edge-cases-2026-12-17-nrvy

No piece of background work is added or removed. One changes:

| Background work | When | On failure | Who is told | Before → after | Source |
| --- | --- | --- | --- | --- | --- |
| Notification dispatch (decides each recipient's channels for a notification) | on every notification, as today | retried as today | the recipients, as today | only a live mute was read → a mute, then `is_mandatory`, then the person's choice, then the rule's `default_enabled`, then the kind's default | [BRIEF 4](../intake-files/BRIEF.md) · NT1 |
