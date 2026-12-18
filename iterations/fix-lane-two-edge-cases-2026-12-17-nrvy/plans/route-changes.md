# Route changes — fix-lane-two-edge-cases-2026-12-17-nrvy

No route is added, removed or renamed, and no success status changes. These routes change what they answer for a race or bad input:

| Route | Before | After | Source |
| --- | --- | --- | --- |
| `POST /api/v1/tenancy/organization/transfer-ownership` | two transfers at once both answered 200 and left two Owners | one answers 200; the other 403 `errors:onlyOwnerCanTransfer` | [BRIEF 1](../intake-files/BRIEF.md) · OW1 |
| `PATCH /api/v1/tenancy/organization/settings` | `security_policy.mfa_required` of `"true"`, `1` or `"yes"` was saved | 400 validation error on `security_policy` | [BRIEF 2](../intake-files/BRIEF.md) · OS1 |
| `POST /api/v1/notify/webhooks` | a live webhook's address overwrote its secret, events and state (200) | 409 `webhook_url_in_use`; a deleted webhook's address still revives it | [BRIEF 3](../intake-files/BRIEF.md) · WH1 |
| `POST /api/v1/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies` | a comment gone on Instagram was saved as answered | 404 `instagram_comment_not_found`; the comment is saved deleted | [BRIEF 5](../intake-files/BRIEF.md) · IC1 |
| `POST /api/v1/app/automations/:automation_id/go-live` | any non-empty `specific` post id went live | 409 `automation_not_ready` with `target_post_not_found` unless the post is stored for the account | [BRIEF 7](../intake-files/BRIEF.md) · AT1 |
| `PATCH /api/v1/app/automations/:automation_id` (live automation, target changed) | any non-empty `specific` post id saved | same 409 as go-live | [BRIEF 7](../intake-files/BRIEF.md) · AT1 |
| `POST /api/v1/auth/me/auth-methods` | every call added another email-code row | a second one answers 409 `email_code_already_added` | [BRIEF 8](../intake-files/BRIEF.md) · AM1 |
| `DELETE /api/v1/auth/me/auth-methods/:auth_method_id` | every email-code row refused (409) | a duplicate is removable while one remains; the last still refused | [BRIEF 8](../intake-files/BRIEF.md) · AM2 |
