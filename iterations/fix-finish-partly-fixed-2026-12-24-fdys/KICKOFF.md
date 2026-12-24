# KICKOFF — fix-finish-partly-fixed-2026-12-24-fdys

**Mode:** initial (Baseline none) · **Process:** lite · **Repositories:** magnozy-be and magnozy-fe, sibling pull requests.

**Scope:** exactly the seven bugs of the owner's brief of 2026-12-24. A bug is fixed only when every case below works.
**Out of scope:** any other bug, any change to the Meta contract, a production release.

## ROUTE

| Row | Bug | What is built | Skill | Lane | What proves it |
| --- | --- | --- | --- | --- | --- |
| R1 | R4 #2 | a) a message removed and the next one's text edited in one save, b) the next message has a picture, c) message 9 of 10 removed: whoever waits gets every message still in the automation, whole | be-workers-events | 1 | one new test per case, red before |
| R2 | R4 #3 | A share that carries only a link is matched to the account's own media; another account's gets nothing | be-workers-events | 1 | one new test per case, red before |
| R3 | R4 #10 | The current billing month recounted once for every organization from the DMs really sent, right with `BILLING_PERIOD_COUNTERS_ENABLED` on and off | be-workers-events | 2 | new tests, flag on and off |
| R4 | R5 #9 | Tags stored in two Unicode spellings merged once per account; a person keeps one; groups and filters find the same people; one row in Manage tags | be-db-migration-maintainer, be-rls-tenant-isolation-guard | 3 | a test of the migration's SQL on seeded pairs |
| R5 | R4 #7, R4 #13, R5 #20 | The website's rows: magnozy-fe's sibling iteration | — | 4 | there |
| R7 | R4 #7 | The organization chooser's live count leaves out the automations of a paused account (added while building, decision D8) | be-db-migration-maintainer | main | the chooser's integration test, red before |
| R6 | all | Every case replayed twice in the running app by one checker per bug, plus a control | — | — | `AS-BUILT.md` › Live check |

Lanes run in parallel, each in its own worktree and test database; no file is in two lanes.

## Close

`pnpm ci:local --selected`, the application-role tests, the review agents, `plans/acceptance.md`, `pnpm iteration:test-report`, then `done` and `frozen`.
