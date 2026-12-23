# Route changes — fix-inbox-truth-and-handover-2026-12-23-tmjn

Iteration `fix-inbox-truth-and-handover-2026-12-23-tmjn` · MODE initial · Intake hash `0b63dc2d352f` · 2026-12-23

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Instagram conversations | 0 | 5 | 0 |
| Instagram conversation messages | 0 | 4 | 0 |
| Memberships | 0 | 2 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes.

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/social/instagram/conversations` | contact · read | the chat list | [BRIEF.md:8](../intake-files/BRIEF.md) | — |
| RC-2 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/changes` | contact · read | the change poll | [BRIEF.md:8](../intake-files/BRIEF.md) | — |
| RC-3 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` | contact · read | one chat (the same object answers every conversation write) | [BRIEF.md:8](../intake-files/BRIEF.md) | — |
| RC-4 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · read | the messages of a chat | [BRIEF.md:9](../intake-files/BRIEF.md) | — |
| RC-5 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · update | send a team reply | [BRIEF.md:10](../intake-files/BRIEF.md) | — |
| RC-6 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/retry` | contact · update | retry a failed reply | [BRIEF.md:10](../intake-files/BRIEF.md) | — |
| RC-7 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/reaction` | contact · update | react to a message | [BRIEF.md:9](../intake-files/BRIEF.md) | — |
| RC-8 | CHANGED | PATCH | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` | contact · update | assign a chat | [BRIEF.md:11](../intake-files/BRIEF.md) | — |
| RC-9 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/take` | contact · update | take a chat | [BRIEF.md:11](../intake-files/BRIEF.md) | — |
| RC-10 | CHANGED | PATCH | `/api/v1/tenancy/organization/memberships/{membership_id}` | membership · update | change a member | [BRIEF.md:11](../intake-files/BRIEF.md) | — |
| RC-11 | CHANGED | POST | `/api/v1/tenancy/organization/transfer-ownership` | the owner | transfer ownership | [BRIEF.md:11](../intake-files/BRIEF.md) | — |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /app/social/instagram/conversations` | output | no word that the newest message was taken back | `last_message.is_unsent`, and no preview then | [D8](decisions.md) |
| RC-2 | `GET /app/social/instagram/conversations/changes` | output | as above | as above | [D8](decisions.md) |
| RC-3 | `GET /app/social/instagram/conversations/{instagram_conversation_id}` | output | as above | as above | [D8](decisions.md) |
| RC-4 | `GET /app/social/instagram/conversations/{instagram_conversation_id}/messages` | output | a team file's `url` was always empty | a short-lived link | [D11](decisions.md) |
| RC-5 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages` | behaviour, output | the automation stopped before the send; no file link in the answer | it stops once the reply is taken; the answer carries the link | [D11](decisions.md), [D12](decisions.md) |
| RC-6 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/retry` | behaviour, output | no automation stopped; no file link | a retry that goes through stops it; the link | [D11](decisions.md), [D12](decisions.md) |
| RC-7 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_message_id}/reaction` | output | our copy's link was missing | the link | [D11](decisions.md) |
| RC-8 | `PATCH /app/social/instagram/conversations/{instagram_conversation_id}` | errors | any active member could be the holder | only one who may answer; else the existing field error | [D14](decisions.md) |
| RC-9 | `POST /app/social/instagram/conversations/{instagram_conversation_id}/take` | behaviour | the member's right was read before the lock only | read again under the lock | [D14](decisions.md) |
| RC-10 | `PATCH /tenancy/organization/memberships/{membership_id}` | behaviour | the member's chats stayed | losing the right to answer releases them | [D13](decisions.md) |
| RC-11 | `POST /tenancy/organization/transfer-ownership` | behaviour | the former owner's chats stayed | released when the new role may not answer | [D13](decisions.md) |
