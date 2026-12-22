# Route changes — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

Iteration `fix-inbox-keys-audit-and-invites-2026-12-22-iorf` · MODE initial · Intake hash `ea3863482025` · 2026-12-22

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Instagram conversation messages | 0 | 2 | 0 |
| Organization API keys | 0 | 1 | 0 |
| Audit | 0 | 2 | 0 |
| Membership invitations | 0 | 3 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes. These routes change what they answer:

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · update | send a team reply | [BRIEF.md:7](../intake-files/BRIEF.md) | — |
| RC-2 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/retry` | contact · update | retry a failed reply | [BRIEF.md:7](../intake-files/BRIEF.md) | — |
| RC-3 | CHANGED | POST | `/api/v1/tenancy/organization/api-keys/{api_key_id}/rotate` | api-key · manage | rotate a key | [BRIEF.md:8](../intake-files/BRIEF.md) | — |
| RC-4 | CHANGED | GET | `/api/v1/tenancy/organization/audit-logs` | audit-log · read | the audit log | [BRIEF.md:9](../intake-files/BRIEF.md) | — |
| RC-5 | CHANGED | GET | `/api/v1/audit/logs` | super admin | the audit log of every team | [BRIEF.md:9](../intake-files/BRIEF.md) | — |
| RC-6 | CHANGED | POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/preview` | public, optional bearer | the invite page | [BRIEF.md:10](../intake-files/BRIEF.md) | — |
| RC-7 | CHANGED | POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/accept` | signed in | accept an invite | [BRIEF.md:10](../intake-files/BRIEF.md) | — |
| RC-8 | CHANGED | POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/decline` | signed in | decline an invite | [BRIEF.md:10](../intake-files/BRIEF.md) | — |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages` | behaviour | each reply went to Instagram at once, whatever came before it | a reply waits for the one before it in the same conversation and is stamped at its turn; no turn within 15 seconds → `instagram_unavailable`, nothing saved | [D8](decisions.md), [D9](decisions.md), [D10](decisions.md) |
| RC-2 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/retry` | behaviour | as above | as above; the failed reply stays failed when its turn does not come | [D8](decisions.md), [D9](decisions.md), [D10](decisions.md) |
| RC-3 | `POST /tenancy/organization/api-keys/{api_key_id}/rotate` | errors | a turned-off key was replaced by a working one | refused with the reason `api_key_revoked`; nothing changes | [D11](decisions.md) |
| RC-4 | `GET /tenancy/organization/audit-logs` | output | `created_at` was the time of the drain | `created_at` is the time of the event | [D12](decisions.md) |
| RC-5 | `GET /audit/logs` | output | as above | as above | [D12](decisions.md) |
| RC-6 | `POST /tenancy/membership-invitations/{membership_invitation_id}/preview` | output | the first invite of a re-invited person answered `accepted` | `revoked` | [D14](decisions.md) |
| RC-7 | `POST /tenancy/membership-invitations/{membership_invitation_id}/accept` | errors | the first invite answered `invitation_already_accepted` | `invitation_revoked` | [D14](decisions.md) |
| RC-8 | `POST /tenancy/membership-invitations/{membership_invitation_id}/decline` | errors | as above | as above | [D14](decisions.md) |
