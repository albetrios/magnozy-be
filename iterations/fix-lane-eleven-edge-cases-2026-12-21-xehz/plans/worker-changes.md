# Worker changes — fix-lane-eleven-edge-cases-2026-12-21-xehz

Iteration `fix-lane-eleven-edge-cases-2026-12-21-xehz` · MODE initial · Intake hash `ed33674b2f37` · 2026-12-21

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 1 | 0 |

No piece of background work is added or removed. The session cleanup is unchanged (BRIEF › Out of scope, [D14](decisions.md)).

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | build the "download my data" file | after the person asks for their data, as today | the person's memberships, their main roles and the file | as today (retried; a repeat writes the same file) | the person, as today | `files.data-export-names-role` | [BRIEF.md:7](../intake-files/BRIEF.md) | the export job (`user-data-export.processor.ts` → `UserDataExportService.buildExportPayload`) writes `role` and `status` ([AS-BUILT R1](../AS-BUILT.md)) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | build the "download my data" file | each team's entry | `role` = the membership status | `role` = the person's main role name in that team; `status` = the membership status | [D9](decisions.md), [D10](decisions.md) |
