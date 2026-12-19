# Acceptance — fix-lane-seven-edge-cases-2026-12-19-lsvq

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | A keyword comment written before STOP leaves the opt-out and starts no run; one after STOP still clears it (#15) | [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | R2 | — | pending |
| AC2 | A comment from a time with no live comment automation is answered by the missed-comments read; an answered one is not (#16) | [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | R3 | — | pending |
| AC3 | The re-check leaves `comment_count` as it was (#19) | [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | R4 | — | pending |
| AC4 | Rotating an expired key answers 409 `api_key_expired`; the key is still there (#22) | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | R6 | — | pending |
| AC5 | Strong step-up refusals carry `strong_step_up_required`, or `email_code_step_up_required` after a provisional app code; an email code then passes (#27) | [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | R5 | — | pending |
| AC6 | Every API key answer carries `can_manage`; an Admin sees `false` on the Owner's key; revoking it answers 403 `api_key_creator_outranks_caller` (#29) | [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | R7 | — | pending |
| AC7 | The settings refusals (`owner_only`, an API key, `strong_step_up_required`, `mfa_required`) and the sign-in without a 2FA step for a person without 2FA (#28) | [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | R8 | — | pending |
| AC8 | The listed bad emails are refused, the good ones saved; the report shows the saved email (Round 1 #46) | [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | R1 | — | pending |
