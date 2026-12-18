# Route changes — fix-lane-six-edge-cases-2026-12-17-piwf

No route is added, removed or renamed, and no success status changes. These routes change what they answer for an edge case:

| Route | Before | After | Source |
| --- | --- | --- | --- |
| `POST /api/v1/tenancy/organization/memberships` | two invites of one new email at the same moment: the second answered 500 and its invite was lost | both converge on one user: two teams both hold the invite; one team answers the existing 409 for the second | [BRIEF 1](../intake-files/BRIEF.md) · INV1 |
| `POST /api/v1/tenancy/organization/api-keys` | a scope listed twice was stored twice | 400 validation error naming `scopes`; nothing saved | [BRIEF 2](../intake-files/BRIEF.md) · KEY1 |
| Every route whose translated message carries a value (e.g. the upload content-type error) | values were HTML-escaped (`image&#x2F;png`) | values as written (`image/png`) | [BRIEF 3](../intake-files/BRIEF.md) · I18N1 |
| `POST /api/v1/app/automations`, `PATCH /api/v1/app/automations/:automation_id`, `POST /api/v1/app/automations/:automation_id/go-live` | the keyword-shared warning named the newest as the winner, and warned about two automations on two different single targets | the warning names the one set on a target as answering there and the broad one elsewhere; no warning for disjoint targets | [BRIEF 4](../intake-files/BRIEF.md) · AUT1–AUT2 |
| `POST /api/v1/app/automations`, `PATCH /api/v1/app/automations/:automation_id` | an end date not after its start answered 422 "One of the values is not allowed." with no field (drafts) | 400 validation error naming `active_ends_at` / `target_ends_at`; nothing saved | [BRIEF 6](../intake-files/BRIEF.md) · AUT3 |
