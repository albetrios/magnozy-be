# Operations requirements — fix-tag-inner-spaces-2026-12-21-givx

- `operations.tag-name-squeezes-spaces` — CHANGED. A typed tag name (contact add / remove, bulk tag, tag create, tag rename): comma → space, every run of whitespace → one space, ends trimmed, then 1–50 characters (refused, never cut). Case kept as today.
- `operations.contact-tag-compare-ignores-spaces` — CHANGED. On one contact, two names that differ only in case or inner whitespace are one tag ([D6](../decisions.md)).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.tag-name-squeezes-spaces` | inner runs of spaces kept | squeezed to one space | BRIEF |
| `operations.contact-tag-compare-ignores-spaces` | one tag per case-insensitive name | one tag per name ignoring case and inner spacing | D6 |
