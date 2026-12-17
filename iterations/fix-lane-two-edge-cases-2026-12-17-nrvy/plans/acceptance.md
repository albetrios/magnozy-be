# Acceptance — fix-lane-two-edge-cases-2026-12-17-nrvy

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | Two transfers at once: one 200, the other 403; one Owner (#8) | [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | R1 | — | open |
| AC2 | `mfa_required` other than true/false answers 400 naming the field; true/false save (#23) | [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | R2 | — | open |
| AC3 | A live webhook's address answers 409, its secret and events unchanged; a deleted one revives (#30) | [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | R3 | — | open |
| AC4 | 'Off by default' stops the email for a person with no choice; 'mandatory' sends to one who opted out; a mute wins (#31) | [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | R4 | — | open |
| AC5 | A reply to a comment gone on Instagram answers 404 and marks it deleted, never answered (#41) | [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | R5 | — | open |
| AC6 | A name like `$'$'$'` is sent as written by saved replies, automations and broadcasts (#43) | [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | R6 | — | open |
| AC7 | Go live (and live save) with a specific post not stored for the account answers 409 `target_post_not_found` (#51) | [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | R7 | — | open |
| AC8 | A second email-code way answers 409; an old extra copy can be removed while one remains (#19) | [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | R8 | — | open |
