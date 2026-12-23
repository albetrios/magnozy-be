# Route changes — fix-inbox-truth-and-handover-2026-12-23-tmjn

Iteration `fix-inbox-truth-and-handover-2026-12-23-tmjn` · MODE initial · Intake hash `f1fc2eb23cfc` · 2026-12-23

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Instagram conversations | 0 | 5 | 0 |
| Instagram conversation messages | 0 | 3 | 0 |
| Memberships | 0 | 2 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes.

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/social/instagram/conversations` | contact · read | the chat list | [BRIEF.md:8](../intake-files/BRIEF.md) | R2 |
| RC-2 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/changes` | contact · read | the change poll | [BRIEF.md:8](../intake-files/BRIEF.md) | R2 |
| RC-3 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` | contact · read | one chat (the same object answers every conversation write) | [BRIEF.md:8](../intake-files/BRIEF.md) | R2 |
| RC-4 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · read | the messages of a chat | [BRIEF.md:9](../intake-files/BRIEF.md) | R3 |
| RC-5 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · update | send a team reply | [BRIEF.md:10](../intake-files/BRIEF.md) | R1, R3, R4 |
| RC-6 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/retry` | contact · update | retry a failed reply | [BRIEF.md:10](../intake-files/BRIEF.md) | R1, R4 |
| RC-7 | CHANGED | PATCH | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` | contact · update | assign a chat | [BRIEF.md:11](../intake-files/BRIEF.md) | R5 |
| RC-8 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/take` | contact · update | take a chat | [BRIEF.md:11](../intake-files/BRIEF.md) | R5 |
| RC-9 | CHANGED | PATCH | `/api/v1/tenancy/organization/memberships/{membership_id}` | membership · update | change a member | [BRIEF.md:11](../intake-files/BRIEF.md) | R5 |
| RC-10 | CHANGED | POST | `/api/v1/tenancy/organization/transfer-ownership` | the owner | transfer ownership | [BRIEF.md:11](../intake-files/BRIEF.md) | R5 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /app/social/instagram/conversations` | output | no word that the newest message was taken back | `last_message.is_unsent`, and no preview then | [D8](decisions.md) |
| RC-2 | `GET /app/social/instagram/conversations/changes` | output | as above | as above | [D8](decisions.md) |
| RC-3 | `GET /app/social/instagram/conversations/{instagram_conversation_id}` | output | as above | as above | [D8](decisions.md) |
| RC-4 | `GET /app/social/instagram/conversations/{instagram_conversation_id}/messages` | output | a team file's `url` was always empty | a short-lived link | [D11](decisions.md), [D19](decisions.md) |
| RC-5 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages` | behaviour | the automation stopped before the send | it stops once the reply is taken | [D12](decisions.md) |
| RC-6 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/retry` | behaviour | no automation stopped | a retry that goes through stops it | [D12](decisions.md) |
| RC-7 | `PATCH /app/social/instagram/conversations/{instagram_conversation_id}` | errors | any active member could be the holder | only one who may answer; else the existing field error | [D14](decisions.md) |
| RC-8 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/take` | behaviour | the member's right was read before the lock only | read again under the lock | [D14](decisions.md) |
| RC-9 | `PATCH /tenancy/organization/memberships/{membership_id}` | behaviour | the member's chats stayed | losing the right to answer releases them | [D13](decisions.md) |
| RC-10 | `POST /tenancy/organization/transfer-ownership` | behaviour | the former owner's chats stayed | released when the new role may not answer | [D13](decisions.md) |
