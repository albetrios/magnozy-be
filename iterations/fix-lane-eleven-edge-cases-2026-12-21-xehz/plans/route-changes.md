# Route changes — fix-lane-eleven-edge-cases-2026-12-21-xehz

Iteration `fix-lane-eleven-edge-cases-2026-12-21-xehz` · MODE initial · Intake hash `ed33674b2f37` · 2026-12-21

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| User data export | 0 | 1 | 0 |
| Membership invitations | 0 | 1 | 0 |
| Sessions | 0 | 1 | 0 |
| Automations | 0 | 2 | 0 |
| Billing entitlements (lead review, D23) | 0 | 1 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes. These routes change what they answer:

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | POST | `/api/v1/users/me/data-export` | signed in (the person's own data) | the export file's `organizations[]` | [BRIEF.md:7](../intake-files/BRIEF.md) | `role` = main role name via `OrganizationService.resolveMainRolesForUser`, `status` beside it ([AS-BUILT R1](../AS-BUILT.md)) |
| RC-2 | CHANGED | POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/preview` | public, optional bearer | the preview's `state` | [BRIEF.md:8](../intake-files/BRIEF.md) | the resolver's CASE reordered in `20261221123006_tenancy_membership_invitation_preview_ended_membership.sql` ([AS-BUILT R2](../AS-BUILT.md)) |
| RC-3 | CHANGED | GET | `/api/v1/auth/me/sessions` | signed in | which sessions are listed | [BRIEF.md:9](../intake-files/BRIEF.md) | `listLiveByUserId` with `sessionLiveThresholds(serverDate())`; the route description names the live rule ([AS-BUILT R3](../AS-BUILT.md)) |
| RC-4 | CHANGED | POST | `/api/v1/app/automations/{automation_id}/go-live` | automation · update | the `plan_lacks_feature` problem's message | [BRIEF.md:10](../intake-files/BRIEF.md) | `errors:automationProblems.plan_lacks_feature` nests `errors:channelFeatureNames.<feature>` (en, es) ([AS-BUILT R4](../AS-BUILT.md)) |
| RC-5 | CHANGED | PATCH | `/api/v1/app/automations/{automation_id}` | automation · update | a live save's `plan_lacks_feature` problem's message | [BRIEF.md:10](../intake-files/BRIEF.md) | `errors:automationProblems.plan_lacks_feature` nests `errors:channelFeatureNames.<feature>` (en, es) ([AS-BUILT R4](../AS-BUILT.md)) |
| RC-6 | CHANGED | GET | `/api/v1/billing/entitlements` | subscription · read | `limits.direct_messages.starts_on` (additive) | [D23](decisions.md) (lead review, #23) | `directMessagesStartsOn` through the usage port; serializer, route text, OpenAPI response map ([AS-BUILT +D23](../AS-BUILT.md)) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `POST /users/me/data-export` (the file its job writes) | output | `organizations[].role` held the membership status (`active`) | `role` is the person's main role name in that team (`Owner`, `Admin`, `Editor`, `Viewer` or a custom role's name; `null` when none is readable); the status is the new `organizations[].status` | [D9](decisions.md), [D10](decisions.md) |
| RC-2 | `POST /tenancy/membership-invitations/{membership_invitation_id}/preview` | output | `accepted` for an accepted invitation whose membership ended | `revoked`; `accepted` only while the membership is there | [D11](decisions.md), [D12](decisions.md) |
| RC-3 | `GET /auth/me/sessions` | behaviour | every session not revoked, up to 12 hours after its last use | only the sessions the refresh would still accept: inside the idle limit (`AUTH_SESSION_IDLE_TIMEOUT_SECONDS`) and the absolute limit (`expires_at`, `AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS`) | [D13](decisions.md), [D14](decisions.md) |
| RC-4, RC-5 | go-live (409 `automation_not_ready`) and a live save | output | `errors[]` item `{ field: "features.email_ask", reason: "plan_lacks_feature", message: "\"email_ask\" needs a higher plan." }` | the same `field` and `reason`; `message: "Ask for their email needs a higher plan."` — the feature's name in words, in the request's language | [D15](decisions.md) |
| RC-6 | `GET /billing/entitlements` | output (additive) | `limits.direct_messages` = `{ used, resets_on }` — the website guessed the start as `resets_on` minus a month | `{ used, starts_on, resets_on }` — `starts_on` the count's first day (the 1st, or the billing period's start) | [D23](decisions.md) |
