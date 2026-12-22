# Route changes — fix-account-disconnect-readd-2026-12-21-srty

Iteration `fix-account-disconnect-readd-2026-12-21-srty` · MODE initial · Intake hash `2d5798172992` · 2026-12-21

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Channel connections | 0 | 2 | 0 |
| Channel accounts | 0 | 1 | 0 |

No route is added, removed or renamed; no status, permission or idempotency rule changes.

## Channel connections

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (behaviour) | POST | `/api/v1/app/social/channel-connections/{provider}/callback` | channel-account · manage | finish the Meta login | [BRIEF.md:31](../intake-files/BRIEF.md) | as proposed — 0c75acc ([AS-BUILT R2](../AS-BUILT.md)) |
| RC-2 | CHANGED (behaviour) | DELETE | `/api/v1/app/social/channel-connections/{channel_connection_id}` | channel-account · manage | disconnect business | [BRIEF.md:40](../intake-files/BRIEF.md) | as proposed — 553ded6, 0c75acc ([AS-BUILT R1](../AS-BUILT.md)) |

## Channel accounts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED (behaviour) | DELETE | `/api/v1/app/social/channel-accounts/{channel_account_id}` | channel-account · manage | disconnect account | [BRIEF.md:32](../intake-files/BRIEF.md) | as proposed — 553ded6 ([AS-BUILT R1](../AS-BUILT.md)) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `POST …/channel-connections/{provider}/callback` | output | `outcome: reconnected`, `is_reconnect: true` whenever the business had a row, revoked included | `reconnected` only when the business had a live (not revoked) connection; otherwise `connected`, `is_reconnect: false` | bug 7, [D4](decisions.md), [D11](decisions.md) |
| RC-2 | `DELETE …/channel-connections/{channel_connection_id}` | behaviour | every account revoked; automations stay live | every account revoked and its live automations paused, in the same commit | bug 10, [D7](decisions.md) |
| RC-3 | `DELETE …/channel-accounts/{channel_account_id}` | behaviour | account revoked; "Automations stay live" | account revoked and its live automations paused, in the same commit | bug 10, [D3](decisions.md) |
