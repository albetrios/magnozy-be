# Data requirements — fix-audience-tags-notes-and-filters-2026-12-23-rfip

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.one-tag-per-word` | CHANGED | A tag is one tag however its accents were typed: on the person, in Manage tags, in a filter, in the export, through an automation; a tag stored in the other form is found and reused | [one-tag-per-word](../features/one-tag-per-word/story.md) |

Diagrams: [db-changes.md](../db-changes.md).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.one-tag-per-word` | two hidden spellings were two tags | one tag | D4, D5 |
