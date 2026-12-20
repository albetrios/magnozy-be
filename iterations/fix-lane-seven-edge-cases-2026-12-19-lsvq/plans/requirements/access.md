# Access requirements — fix-lane-seven-edge-cases-2026-12-19-lsvq

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `access.step-up-names-working-factor` | CHANGED | A strong step-up refusal carries `strong_step_up_required`, or `email_code_step_up_required` after a provisional 2FA app code | [step-up-reason](../features/step-up-reason/story.md) |
| `access.api-key-can-manage` | NEW | Every API key says whether the caller may rotate or revoke it; the creator refusal has its own message and reason | [api-key-can-manage](../features/api-key-can-manage/story.md) |
| `access.security-policy-owner-only` | CHANGED | Changing the team's security policy needs the Owner with a recent strong step-up; turning the 2FA rule on needs a session that proved 2FA | [team-mfa-rule](../features/team-mfa-rule/story.md) |
| `access.mfa-rule-no-lockout` | CHANGED | A person without 2FA in a team that requires it signs in; the team stays closed until she sets up 2FA | [team-mfa-rule](../features/team-mfa-rule/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.step-up-names-working-factor` | no reason; the text promised the 2FA code | two reasons; corrected text | D14 |
| `access.api-key-can-manage` | no field; the member message | `can_manage`; 403 `api_key_creator_outranks_caller` | D16 |
| `access.security-policy-owner-only` | `organization:update` alone | step-up, Owner, own 2FA to turn it on | D17, D19 |
| `access.mfa-rule-no-lockout` | a 2FA step with no method | signed in, that team left out of the token | D18 |
