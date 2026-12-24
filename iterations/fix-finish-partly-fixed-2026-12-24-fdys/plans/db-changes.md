# Data changes — fix-finish-partly-fixed-2026-12-24-fdys

No new table, index or row-level security policy. Two new columns, two CHECKs, one replaced function, three new functions, and one data merge.

| # | Migration | What changes | Lock and size | Bug |
| --- | --- | --- | --- | --- |
| DB-1 | `20261224090000_app_member_organization_counts_paused_accounts.sql` | `list_organization_counts_for_user`: `live_automations_count` leaves out the automations of a paused account. Same signature and grants | function replace only | R4 #7, [D8](decisions.md) |
| DB-2 | `20261224100000_…_removed_numbers.sql`, `20261224100001_…_removed_numbers_validate.sql` | `app.instagram_outgoing_messages`: the number CHECK also accepts numbers above 10, where a removed list message's row goes | `NOT VALID`, then validated in its own file | R4 #2, [D16](decisions.md) |
| DB-3 | `20261224110000_app_message_month_counts_recounted_as.sql` and its validate file | `app.message_month_counts.recounted_as`: nullable; says that the organization's month was recounted, and for which way of counting | nullable column, no default; the CHECK validated on its own | R4 #10, [D12](decisions.md) |
| DB-4 | `20261224120000_app_contact_tags_one_spelling.sql` | Functions `fn_contact_tag_key`, `fn_respell_tag_conditions`, `fn_merge_contact_tag_spellings`; then the merge of the stored pairs, organization by organization | ACCESS EXCLUSIVE on seven `app.` tables, `app.contacts` last, at most 20 s; time it before a release: `docs/reference/data/migrations.md` › Long-held locks in the release after v9.9.0 | R5 #9, [D3](decisions.md), [D9](decisions.md) |
| DB-5 | `20261224130000_app_instagram_send_attempts_month_count_returned.sql` | `app.instagram_send_attempts.is_month_count_returned`: whether this send's count was given back to the month | `BOOLEAN NOT NULL DEFAULT FALSE`: the catalog only, no row rewritten, on the parent and every day part | R4 #10, [D31](decisions.md) |

## What the merge writes

| Table | Before | After |
| --- | --- | --- |
| `app.contacts.tags` | both spellings, or either | the kept spelling, once, in the first one's place |
| `app.contact_tags` | up to two rows of one word | the oldest row, its name composed |
| `app.contact_tag_counts`, `app.contact_tag_count_deltas` | a count and pending changes per spelling | one count of the people who hold it; its pending changes gone |
| `app.segments.conditions`, `app.broadcasts.conditions` | either spelling | the kept spelling |

## Compatibility with the previous release

Every change only widens or adds, so the previous release keeps working while both run. Its two effects in those minutes are [D10](decisions.md) (a new pair) and [D20](decisions.md) (a removal and a send in the same seconds).
