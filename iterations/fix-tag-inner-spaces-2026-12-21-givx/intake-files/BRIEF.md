# Brief — A contact tag name squeezes each run of inner spaces to one space (bug 56)

## What changes

Whenever a tag name is typed or set, the server and the website squeeze every run of spaces (and other blank characters) inside the name down to one plain space, after a comma is turned into a space and before the ends are trimmed. So "Sale, 2026", "Sale  2026" and "Sale 2026" all become the one tag "Sale 2026" (the account's own spelling and capitals rules are unchanged).

- Server: the request rule for a tag name (contact add / remove tags, the bulk tag action, the tag create and the tag rename) and the stored-name rule used by an automation's tag step.
- Website: the tag tidy-up used while typing a tag in the contact drawer, the bulk tag dialog and the Manage tags rename, so what the website shows and compares matches what the server saves.

## Why

QA round 2, bug 56 (AUD-7, Low). Typing "Sale, 2026" saved "Sale  2026" (two spaces); later "Sale 2026" made a second tag. A web page shows two spaces as one, so Manage tags and the Tags filter list two identical-looking "sale 2026" tags with 1 person each: counts split, a filter by one misses the other, and the team cannot tell which to merge or delete. The intent (one tag per visible name) already exists for capital letters; inner spaces were missed.

## Affected screens, entities and routes

- Screens: audience (contact drawer tags, bulk tag dialog, Manage tags dialog rename, Tags filter chips)
- Entities: contact (its tags), contact-tag
- Routes: PATCH /app/contacts/{contact_id} (add_tags, remove_tags), POST /app/contacts/bulk-actions (tag), POST /app/contact-tags (name), PATCH /app/contact-tags/{contact_tag_id} (name)

## Rules

- Order: comma → space, squeeze every run of blank characters to one space, trim the ends, then the existing length rule (1–50 characters, refused not cut on typed names).
- The length check counts the squeezed name, so "a" + 60 spaces + "b" is a valid 3-character name.
- Case handling is unchanged (server keeps case, compares case-insensitively; website lower-cases as today).
- New names only: tags already saved with double spaces are not rewritten (user decision). They still list in Manage tags and can be merged or deleted there.
- On one contact, two names that differ only in inner spaces count as the same tag, like capitals do (user decision): removing a chip of an old double-space tag removes it, and adding "Sale 2026" to a contact that holds "Sale  2026" adds no second copy.
- No route, status, permission, table or migration changes.

## Acceptance criteria

- [ ] Adding "Sale, 2026" to one contact and "Sale 2026" to another gives one tag "Sale 2026" with 2 people (server and Manage tags).
- [ ] "Sale  2026" (two spaces) and "Sale\t2026" are stored as "Sale 2026" through every typed route (contact add, bulk tag, tag create, tag rename).
- [ ] An automation's tag step with inner double spaces stores the squeezed name.
- [ ] A contact holding an old "Sale  2026" loses it when that chip is removed, and gets no second copy when "Sale 2026" is added.
- [ ] The website's tag tidy-up gives "sale 2026" for "Sale,  2026".
- [ ] Existing names, limits and error messages otherwise behave as before; all selected tests pass.

## Out of scope

- Rewriting or merging tags already saved with double spaces (no data migration).
- The contacts list Tags filter query matching (it keeps matching names as saved).
- Any other tag bug, capitals rules, colours, or UI layout.
