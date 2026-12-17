# Merge log — fix-lane-two-edge-cases

Every conflict met while merging a lane into lane A (the iteration branch), or `origin/main` into it (be-kickoff-iteration › Parallel lanes rule 9).

| When (IST) | Merge | File | Sides | Resolution | Risk |
| --- | --- | --- | --- | --- | --- |
| 2026-12-17 | `lane/r8-email-code` → lane A | `docs/reference/api/response-codes.md` (the 409 reason line, one long line) | lane A: R3 added `webhook_url_in_use` · R8: reworded `email_code_always_on` and added `email_code_already_added` | Kept both: R8's line, with R3's `webhook_url_in_use` entry put back after `organization_slug_exists`; the merged file grew by exactly R8's own change (247 characters) | Docs only — no runtime effect |

The merges of R1–R7 met no conflict.
