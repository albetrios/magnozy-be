# Worker changes — change-email-design-2026-12-17-ozkr

| Background work | Status | When | On failure | Who is told |
| --- | --- | --- | --- | --- |
| Sending a notification email | CHANGED (look only) | as today | as today | as today |
| Sending an account email (code, link, invitation, notice) | CHANGED (look only) | as today | as today | as today |

## Before → after

| Piece | Before | After | Why |
| --- | --- | --- | --- |
| Notification email | generic grey layout, blue button | the v4 layout, eyebrow "Notification", primary button | BRIEF › E10 |
| Security notices, address taken | a bare paragraph fragment, no layout | the v4 layout with the warning callout | [D-B2](decisions.md) |

Nothing about timing, retries, deduplication or the outbox changes.
