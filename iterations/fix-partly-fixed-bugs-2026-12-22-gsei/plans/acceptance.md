# Acceptance — fix-partly-fixed-bugs-2026-12-22-gsei

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`. The website criteria (BRIEF.md:33, :36, :37, :39, :40) are traced in magnozy-fe's sibling iteration.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | A Next post and a Date range comment automation's list rows carry `target_scope` (`next`, `between`) and `target_starts_at` / `target_ends_at`; a one-post row `specific`; OpenAPI and the route docs name the fields (bug 20) | [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | R1 | (at Close) | open |
| AC2 | A link automation (and a story reply, a starter question) with a stored hello on starts with its first list message, no hello sent; a comment automation with the hello on still sends its hello first (bug 35) | [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | R2 | (at Close) | open |
| AC3 | The reach of the data fix is reported: 0 rows changed; automations silenced 0 locally, production unverified with its count query (bug 35) | [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | R2 | [D7](decisions.md), [db-changes.md](db-changes.md) | open |
| AC4 | `GET /app/social/instagram/conversations?q=@q` answers 200 and searches `q`; `?q=@` answers 400 (bug 65) | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | R3 | (at Close) | open |
| AC5 | The contacts search answers `q=@ab` with 200, as before (bug 65, checked) | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | R3 | (at Close) | open |
