# Worker changes — fix-tag-inner-spaces-2026-12-21-givx

Iteration `fix-tag-inner-spaces-2026-12-21-givx` · MODE initial · Intake hash `0bf6bd04a5ae` · 2026-12-21

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | an automation run's "Tag them" step adds its tags to the contact | when a run reaches the step, as today | the contact's tags | never fails on its tags, as today | nobody, as today | `background.automation-tag-step-squeezes` | [BRIEF.md:33](../intake-files/BRIEF.md) | as proposed — the existing automation tag step, no job or queue change; it stores names through the same tidy rule, [AS-BUILT R1](../AS-BUILT.md) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | automation "Tag them" step | the name stored | a tag text with inner double spaces was stored as typed, making a look-alike tag | stored squeezed; a contact already holding the same tag with other inner spacing gets no second copy | BRIEF; [D6](decisions.md) |
