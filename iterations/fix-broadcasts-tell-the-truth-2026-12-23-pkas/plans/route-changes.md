# Route changes — fix-broadcasts-tell-the-truth-2026-12-23-pkas

Iteration `fix-broadcasts-tell-the-truth-2026-12-23-pkas` · MODE initial · Intake hash `a36554612a1c` · 2026-12-23

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Broadcasts | 0 | 7 | 0 |
| Channel accounts and connections | 0 | 2 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes.

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/broadcasts` | automation · read | list broadcasts | [BRIEF.md:12](../intake-files/BRIEF.md) | `GET /app/broadcasts` · 44e6be9 |
| RC-2 | CHANGED | GET | `/api/v1/app/broadcasts/{broadcast_id}` | automation · read | one broadcast | [BRIEF.md:7](../intake-files/BRIEF.md) | `GET /app/broadcasts/{broadcast_id}` · ea31abf |
| RC-3 | CHANGED | POST | `/api/v1/app/broadcasts/{broadcast_id}/send` | automation · update | send a draft | [BRIEF.md:7](../intake-files/BRIEF.md) | `POST …/send` · ea31abf |
| RC-4 | CHANGED | POST | `/api/v1/app/broadcasts/{broadcast_id}/cancel` | automation · update | cancel | [BRIEF.md:8](../intake-files/BRIEF.md) | `POST …/cancel` · ea31abf |
| RC-5 | CHANGED | POST | `/api/v1/app/broadcasts` | automation · create | create a draft | [BRIEF.md:12](../intake-files/BRIEF.md) | `POST /app/broadcasts` · 44e6be9 |
| RC-6 | CHANGED | PATCH | `/api/v1/app/broadcasts/{broadcast_id}` | automation · update | edit a draft | [BRIEF.md:12](../intake-files/BRIEF.md) | `PATCH /app/broadcasts/{broadcast_id}` · 44e6be9 |
| RC-7 | CHANGED | POST | `/api/v1/app/broadcasts/{broadcast_id}/duplicate` | automation · create | copy | [BRIEF.md:12](../intake-files/BRIEF.md) | `POST …/duplicate` · 44e6be9 |
| RC-8 | CHANGED | DELETE | `/api/v1/app/social/channel-accounts/{channel_account_id}` | channel-account · manage | disconnect an account | [BRIEF.md:10](../intake-files/BRIEF.md) | `DELETE …/channel-accounts/{channel_account_id}` · 3a0f2d3 |
| RC-9 | CHANGED | DELETE | `/api/v1/app/social/channel-connections/{channel_connection_id}` | channel-account · manage | disconnect a business | [BRIEF.md:10](../intake-files/BRIEF.md) | `DELETE …/channel-connections/{channel_connection_id}` · 3a0f2d3 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /app/broadcasts` | output | `numbers` had six numbers and no word of a stop | `numbers.unconfirmed`, `sending_stop`; `sent` and `taps` as C4 | [D14](decisions.md), [D16](decisions.md), [D17](decisions.md) |
| RC-2 | `GET /app/broadcasts/{broadcast_id}` | output | as above; a deleted segment's id was answered | as above; `segment_id` is `null` then | [D9](decisions.md), [D14](decisions.md), [D17](decisions.md) |
| RC-3 | `POST /app/broadcasts/{broadcast_id}/send` | input, errors | only the draft was moved | optional `replaces_broadcast_id`: the old one ends in the same step, or nothing changes; `broadcast_already_started` | [D8](decisions.md) |
| RC-4 | `POST /app/broadcasts/{broadcast_id}/cancel` | input, errors | always stopped a sending one | optional `only_if_not_started`: refused with `broadcast_already_started` | [D11](decisions.md) |
| RC-5 | `POST /app/broadcasts` | output | as RC-1 | as RC-1 | [D17](decisions.md) |
| RC-6 | `PATCH /app/broadcasts/{broadcast_id}` | output | as RC-1 | as RC-1 | [D17](decisions.md) |
| RC-7 | `POST /app/broadcasts/{broadcast_id}/duplicate` | output | as RC-1 | as RC-1 | [D17](decisions.md) |
| RC-8 | `DELETE /app/social/channel-accounts/{channel_account_id}` | behaviour | automations paused, broadcasts left on | broadcasts that have not finished are cancelled too | [D12](decisions.md) |
| RC-9 | `DELETE /app/social/channel-connections/{channel_connection_id}` | behaviour | as RC-8 | as RC-8 | [D12](decisions.md) |
