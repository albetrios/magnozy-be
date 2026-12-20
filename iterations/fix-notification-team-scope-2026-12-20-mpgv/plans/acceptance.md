# Acceptance — fix-notification-team-scope-2026-12-20-mpgv

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | In Team B the list holds none of Team A's notices, and still its own and the no-team ones | [intake-files/BRIEF.md:56](../intake-files/BRIEF.md) | R1 | | open |
| AC2 | In Team B the unread count counts only its own and the no-team unread notices | [intake-files/BRIEF.md:57](../intake-files/BRIEF.md) | R1 | | open |
| AC3 | A count cached while Team A was open is not returned in Team B | [intake-files/BRIEF.md:58](../intake-files/BRIEF.md) | R2 | | open |
| AC4 | Mark-all-read in Team B leaves Team A unread; `updated_count` counts only what it marked | [intake-files/BRIEF.md:59](../intake-files/BRIEF.md) | R1 | | open |
| AC5 | A test of the three routes fails on main and passes with the fix | [intake-files/BRIEF.md:60](../intake-files/BRIEF.md) | R1, R2 | | open |
| AC6 | The live repro shows Team B with 0 notices and badge 0, Team A still unread after mark-all in Team B | [intake-files/BRIEF.md:61](../intake-files/BRIEF.md) | R3 | | open |
