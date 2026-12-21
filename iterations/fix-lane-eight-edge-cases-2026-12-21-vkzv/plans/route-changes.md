# Route changes — fix-lane-eight-edge-cases-2026-12-21-vkzv

No route is added, removed or renamed. One answer changes in value, not in shape:

| Change | Route | Before | After | Decision | Built |
| --- | --- | --- | --- | --- | --- |
| CHANGED | `GET /api/v1/notify/notifications`, `GET /api/v1/notify/notifications/{notification_id}` | `action_url` = `<FRONTEND_URL>/health`, `/instagram`, `/billing`, `/contacts`, `/inbox/<id>`, `/automations/<id>`, `/broadcasts/<id>` | `action_url` = `<FRONTEND_URL>/organization/<slug>/<page>` per contract C1 (for notices made from now on) | [D13](decisions.md) | same routes, shape unchanged; the value from `buildNotificationActionUrl` ([AS-BUILT R5](../AS-BUILT.md)) |

NEW 0 · CHANGED 2 (value only) · REMOVED 0.
