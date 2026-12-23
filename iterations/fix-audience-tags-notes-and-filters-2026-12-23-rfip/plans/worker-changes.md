# Worker changes — fix-audience-tags-notes-and-filters-2026-12-23-rfip

Iteration `fix-audience-tags-notes-and-filters-2026-12-23-rfip` · MODE initial · Intake hash `abd960d0fdf0` · 2026-12-23

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

No timing, retry or limit changes.

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | an automation's tag step | a run reaches it, as today | the contact's tags | as today | nobody | `data.one-tag-per-word` | [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | the run's tag step · `43d35b0` |
| WC-2 | CHANGED | the contact export | an owner asks for it, as today | the file's tags cell | as today | the person who asked, as today | `files.whole-tags-in-export` | [intake-files/BRIEF.md:12](../intake-files/BRIEF.md) | the contact export job · `41c85c6` |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | an automation's tag step | the tag's spelling | the other hidden form made a second tag | the account's one tag is reused | [D4](decisions.md) |
| WC-2 | the contact export | the tags cell | "red\|blue" read as two tags | one quoted tag | [D10](decisions.md) |
