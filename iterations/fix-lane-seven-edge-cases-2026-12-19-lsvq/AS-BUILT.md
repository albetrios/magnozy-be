# fix-lane-seven-edge-cases-2026-12-19-lsvq — as built

Baseline: none · KICKOFF.md approved 2026-12-19

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Contact: the real-world email check; widen `chk_contacts_email` (CE1–CE2, Round 1 #46) | `normalizeContactEmail` (`contact.validator.ts`) rewritten as plain per-part checks: trim + lower case, ≤ 254 (`CONTACT_EMAIL_MAX_LENGTH`), exactly one `@`, the name part 1–64 (new `CONTACT_EMAIL_NAME_PART_MAX_LENGTH`) of `[a-z0-9._%+-]` with no dot at either end and no `..`, the domain ≥ 2 labels each `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`, the last letters (2+) or `xn--…`; the old compiled `CONTACT_EMAIL` regex is gone (the code's rule is stricter). `CONTACT_EMAIL_PATTERN` (`contact.constants.ts`, read by `contact.schema.ts`) takes a punycode ending; migrations `20261219143100_app_contacts_email_punycode_ending.sql` (drop + add `NOT VALID`) and `…143101_…_validate.sql`. `recordContactEmail`'s stale TSDoc ("`trimmedEmail()` as is") and `contact.overview.md` › Field rules updated. Tests: `contact.validator.unit.test.ts` › 13 kept and 23 refused addresses (every bad one the Fix Check and the brief name, 64/65-letter name part, 63/64/70-letter label, 254/255 characters, punycode label and ending), each kept one also matching `CONTACT_EMAIL_PATTERN`; `automation-run.service.db.unit.test.ts` › "asks again for an email whose domain cannot get mail and saves a punycode one as the report shows it (Round 1 #46)" (`qa@-example.com`, `qa@exa_mple.com` → `answer_invalid`, nothing saved; ` QA@Mail.My-Shop.XN--P1AI ` → saved and `email_received` `qa@mail.my-shop.xn--p1ai`, so the widened database check holds too). Verified: the contact folder + the automation-run DB unit file, projects unit / unit-db / integration / e2e — 35 files, 902 tests green; `pnpm db:migrate:lint` 0 violations | a letter outside a–z (`exämple`) stays refused | the database check allows only `[a-z0-9.-]` in the domain; a Unicode domain must come as punycode | [D8](plans/decisions.md), [D9](plans/decisions.md) | `e15ccc8` | 2026-12-19 Claude (D4) |
| R2 | Automation run: a comment at or before STOP is passed over (NA1, #15) | `commentGate` (`automation-run.service.ts`): for an opted-out contact, a comment whose `input.event.occurredAt` is at or before `contact.opted_out_at` (her stop word's own Meta time, set by `recordContactOptOut` from the message's `occurredAt`) answers `opted_out` like a no-keyword one — no `clearContactOptOut`, no run, the outcome counted `ignored` · `opted_out`, the event's `ignored_reason` `opted_out`; a keyword comment written after STOP still clears it and starts the run (D49). TSDoc `@remarks` on the gate; `automation-run.overview.md` › Why nothing started. Tests: `automation-run.service.db.unit.test.ts` › "a keyword comment written before her stop word leaves her opted out and starts no run (#15, NA1)" and "a keyword comment written after her stop word still restarts her (D49, #15)". Verified: the automation-run folder, projects unit + unit-db — 12 files, 250 tests green | an equal time counts as before | the safer side: a tie never undoes a STOP | [D11](plans/decisions.md) | COMMIT_R2 | 2026-12-19 Claude (D4) |

## Revisions to upcoming rows

none

## Summary

- Planned, not built: —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
