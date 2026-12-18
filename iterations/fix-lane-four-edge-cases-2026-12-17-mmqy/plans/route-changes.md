# Route changes — fix-lane-four-edge-cases-2026-12-17-mmqy

No route is added, removed or renamed, and no success status changes. These routes change what they answer:

| Route | Access | Before | After | Source |
| --- | --- | --- | --- | --- |
| `PATCH /api/v1/tenancy/organization/memberships/:membership_id` | `membership:update` | a role change could give the Owner role (200, two Owners) | 400 on `role_ids` | [BRIEF 1](../intake-files/BRIEF.md) · MB1 |
| `POST /api/v1/tenancy/organization/notification-policies` (and its `PATCH` / `DELETE`) | `notification-policy:manage` | an extra save at the same moment could answer 422 | 200 every time | [BRIEF 2](../intake-files/BRIEF.md) · NP1 |
| `GET /api/v1/users/me/organizations` | signed in | another list's `after` silently skipped a team | ignored, first page | [BRIEF 3](../intake-files/BRIEF.md) · OG1 |
| `POST /api/v1/notify/webhooks`, its `PATCH` and the webhook test route | `webhook:manage` | DNS first; off-list host: "must not point to localhost …" | allow list first: "not on the webhook allow list" | [BRIEF 4](../intake-files/BRIEF.md) · WH1 |
| `POST /api/v1/billing/payment-methods/setup` | `subscription:manage` | 422 "terminal state", no reason | 422 `billing_account_missing` | [BRIEF 5](../intake-files/BRIEF.md) · BL1 |
| `GET /l/:tracked_link_code` and the contact-tag routes' 404 | public · `automation:*` as today | "resources.Tracked link not found" | "Tracked link not found" | [BRIEF 6](../intake-files/BRIEF.md) · TR1 |
| `POST /api/v1/app/broadcasts` and the broadcast update route | `automation:create` / `automation:update` | "This automation cannot be saved …" | "This broadcast cannot be saved …" | [BRIEF 7](../intake-files/BRIEF.md) · BC1 |
