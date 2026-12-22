# Data requirements — fix-lane-nine-edge-cases-2026-12-21-xshh

The tables these touch, with their before → after, are in [db-changes.md](../db-changes.md) (no schema change).

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.tag-name-single-space` | CHANGED | A tag name is stored with one space between words: every run of white space becomes one space after a comma becomes a space and before the ends are trimmed — wherever the team types a tag and wherever an automation writes one; two names that differ only in spacing are one tag; a look-alike saved before the fix still matches its single-spaced name for add and remove, and is not rewritten (#56, C4) | [tag-name-one-space](../features/tag-name-one-space/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.tag-name-single-space` | `sale  2026` saved as another tag beside `sale 2026` | saved as `sale 2026`; a legacy `sale  2026` on a contact matches it | D12, D13, D14 |
