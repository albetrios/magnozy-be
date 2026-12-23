# Route changes — fix-lane-fifteen-edge-cases-2026-12-23-ayen

No route is added, removed or renamed; no field is added to a typed shape. Values change:

| Change | Route | Before | After | Decision | Built |
| --- | --- | --- | --- | --- | --- |
| CHANGED | `GET /api/v1/app/automations` | `health` of a refused-text stop is `healthy` or `degraded`; `health_status` filters by that; `live_count` counts it | `health` is `stopped` with the stop's reason and time; the filter agrees; `live_count` leaves it out | [D7](decisions.md), [D9](decisions.md) | ✅ as planned |
| CHANGED | `GET /api/v1/app/automations/{automation_id}` (and every write that answers the automation) | as above | `health` is `stopped` with the stop's reason and time | [D7](decisions.md) | ✅ as planned |
| CHANGED | `GET /api/v1/app/automations/{automation_id}/health` | the stored health | the same rule | [D7](decisions.md) | ✅ as planned |
| CHANGED | `GET /api/v1/app/health/problems` | a delivery problem's `detail` has counts only; `totals` count a refused-text stop as healthy | `detail.reasons` too; `totals` count it as stopped | [D7](decisions.md), [D10](decisions.md) | ✅ as planned |
| CHANGED | `GET /api/v1/users/me/organizations` | `live_automations_count` counts a stopped automation | it leaves it out | [D17](decisions.md) | ✅ from the review |

NEW 0 · CHANGED 5 (values only) · REMOVED 0.
