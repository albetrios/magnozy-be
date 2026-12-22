# Route changes — fix-partly-fixed-bugs-2026-12-22-gsei

Iteration `fix-partly-fixed-bugs-2026-12-22-gsei` · MODE initial · Intake hash `dacdfb9ef778` · 2026-12-22

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Automations | 0 | 1 | 0 |
| Instagram conversations | 0 | 1 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes. These routes change what they answer:

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/automations` | team · automation:read | each list row's post scope (additive) | [BRIEF.md:5](../intake-files/BRIEF.md) | (filled at build) |
| RC-2 | CHANGED | GET | `/api/v1/app/social/instagram/conversations` | team · contact:read | `q` checked once | [BRIEF.md:8](../intake-files/BRIEF.md) | (filled at build) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /app/automations` | output (additive) | a row named its post only by `target_instagram_media_id` | each row also answers `target_scope` (`any`, `specific`, `next`, `between`, `from_post`, `any_live`, `next_live` — a Live comment's stored `any` reads `any_live`), `target_starts_at` and `target_ends_at` (ISO or `null`), as the one-automation read does | [D11](decisions.md) |
| RC-2 | `GET /app/social/instagram/conversations` | behaviour | `q=@q` answered 400 "Too small" (checked again after the `@` was dropped) | 200, searching `q`; the length rule reads the typed text once (2–64); `@` alone still answers 400 | [D12](decisions.md) |
