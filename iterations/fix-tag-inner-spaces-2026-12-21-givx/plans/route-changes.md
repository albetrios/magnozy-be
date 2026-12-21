# Route changes — fix-tag-inner-spaces-2026-12-21-givx

Iteration `fix-tag-inner-spaces-2026-12-21-givx` · MODE initial · Intake hash `0bf6bd04a5ae` · 2026-12-21

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Contacts | 0 | 2 | 0 |
| Contact tags | 0 | 2 | 0 |

No route is added, removed or renamed; no status, permission or idempotency rule changes. Four routes change how a typed tag name is tidied.

## Contacts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED (input, behaviour) | PATCH | `/api/v1/app/contacts/{contact_id}` | contact · update | add_tags / remove_tags | [BRIEF.md:18](../intake-files/BRIEF.md) | as proposed — PATCH `/api/v1/app/contacts/{contact_id}`, [AS-BUILT R1](../AS-BUILT.md) |
| RC-2 | CHANGED (input) | POST | `/api/v1/app/contacts/bulk-actions` | contact · update | tag (bulk add / remove) | [BRIEF.md:18](../intake-files/BRIEF.md) | as proposed — POST `/api/v1/app/contacts/bulk-actions`, [AS-BUILT R1](../AS-BUILT.md) |

## Contact tags

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED (input) | POST | `/api/v1/app/contact-tags` | contact · update | create tag (name) | [BRIEF.md:18](../intake-files/BRIEF.md) | as proposed — POST `/api/v1/app/contact-tags`, [AS-BUILT R1](../AS-BUILT.md) |
| RC-4 | CHANGED (input) | PATCH | `/api/v1/app/contact-tags/{contact_tag_id}` | contact · update | rename tag (name) | [BRIEF.md:18](../intake-files/BRIEF.md) | as proposed — PATCH `/api/v1/app/contact-tags/{contact_tag_id}`, [AS-BUILT R1](../AS-BUILT.md) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `PATCH /api/v1/app/contacts/{contact_id}` | input + behaviour | each tag: comma → space, ends trimmed; inner runs of spaces kept; "Sale  2026" and "Sale 2026" were two tags on one contact | inner runs of whitespace squeezed to one space before the length check; on one contact names that differ only in inner spaces are one tag — removing the old chip works, adding the squeezed name adds no copy | BRIEF; [D6](decisions.md), [D7](decisions.md) |
| RC-2 | `POST /api/v1/app/contacts/bulk-actions` | input | `tag` kept inner double spaces | `tag` squeezed | BRIEF |
| RC-3 | `POST /api/v1/app/contact-tags` | input | `name` kept inner double spaces | `name` squeezed | BRIEF |
| RC-4 | `PATCH /api/v1/app/contact-tags/{contact_tag_id}` | input | `name` kept inner double spaces | `name` squeezed; renaming an old "Sale  2026" to "Sale 2026" while that name exists is refused as taken, as any duplicate name is today (merge is the way) | BRIEF; [D9](decisions.md) |
