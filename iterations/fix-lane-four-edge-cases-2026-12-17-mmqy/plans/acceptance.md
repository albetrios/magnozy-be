# Acceptance — fix-lane-four-edge-cases-2026-12-17-mmqy

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`; every test named passed on the iteration branch after the `main` merge (see [test-report.md](test-report.md)).

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | Changing a member's roles to include the Owner role answers 400 on `role_ids`; one Owner stays; the owner's own update works (#9) | [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | R1 | — | open |
| AC2 | Four saves of the same notification rule at once all answer 200; one rule is stored (#20) | [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | R2 | — | open |
| AC3 | "My teams" given another list's marker returns its first page with no team missing; its own markers page correctly (#24) | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | R3 | — | open |
| AC4 | With an allow list, an off-list public address is refused with its own message and no DNS lookup; a private address keeps its message (#25) | [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | R4 | — | open |
| AC5 | Card setup on a team with no billing account answers 422 `billing_account_missing` (#26) | [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | R5 | — | open |
| AC6 | `GET /l/<unknown>` answers "Tracked link not found"; a missing contact tag "Contact tag not found"; a test fails when a not-found name lacks a translation (#27) | [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | R6 | — | open |
| AC7 | A broadcast with an empty or too-long message answers "This broadcast cannot be saved — fix the problems listed." with the same field errors (#44) | [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | R7 | — | open |
| AC8 | Double-dot, leading-dot and trailing-dot emails are refused; " A.B+Tag@Example.COM " is saved as "a.b+tag@example.com" and the report shows the saved form (#46) | [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | R8 | — | open |
