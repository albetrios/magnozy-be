# Route changes — fix-audience-tags-notes-and-filters-2026-12-23-rfip

Iteration `fix-audience-tags-notes-and-filters-2026-12-23-rfip` · MODE initial · Intake hash `abd960d0fdf0` · 2026-12-23

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Audience | 0 | 3 | 0 |

No route is added, removed or renamed, and no success status, access rule or idempotency rule changes. These change what they accept or answer:

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | PATCH, POST | `/api/v1/app/contacts/{contact_id}`, `/api/v1/app/contacts/bulk-actions`, `/api/v1/app/contact-tags` and its item and merge routes | team · contact:update | a tag name saved in one Unicode form | [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | as planned · `43d35b0` |
| RC-2 | CHANGED | GET, POST, PATCH | `/api/v1/app/contacts`, `/api/v1/app/segments` and its item routes, and every route that takes `conditions` | team · contact:read / broadcast rules as today | C1, C2, C3 | [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | as planned · `fd55e0b`, `a58c603`, `a59a4ef` |
| RC-3 | CHANGED | POST | `/api/v1/app/contact-exports` | team · contact:export | whole tags in the file | [intake-files/BRIEF.md:12](../intake-files/BRIEF.md) | as planned · `41c85c6` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | the tag writes and tag filters | behaviour | two hidden spellings of "café" were two tags | one tag; either spelling finds the same people | [D4](decisions.md) |
| RC-2 | the condition tree | input (additive) and behaviour | no way to ask for the last direct message or for any source automation (400); a chosen post counted only answered comments | C1 and C2 accepted; every comment on the post counts | [D6](decisions.md), [D8](decisions.md), [D9](decisions.md) |
| RC-3 | the export file | output | a tag with the separator in it read as two tags | the tag in quotes, one tag | [D10](decisions.md) |
