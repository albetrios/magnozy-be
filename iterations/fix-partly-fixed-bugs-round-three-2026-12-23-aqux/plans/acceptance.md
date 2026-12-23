# Acceptance — fix-partly-fixed-bugs-round-three-2026-12-23-aqux

Website checks are traced in magnozy-fe's sibling iteration.

| # | Criterion | Row | Evidence | Status |
| --- | --- | --- | --- | --- |
| AC-22.1 | Three short hiccups in a row, then "already sent": the pause ends at its first test and is not made longer | R1 | `instagram-send-core.service.db.unit.test.ts` › three hiccups, then "already sent" (hardening flags off and on; the duplicate ending too): the stop ends on all four lanes at the first test and the next person is sent. Fails without the fix (3 tests) | met |
| AC-22.2 | A real outage still pauses: a test that gets a 5xx makes the pause wait again | R1 | `instagram-send-core.service.db.unit.test.ts` › a 5xx on the test turn: the pause is extended as before (flags off and on) | met |
| AC-22.3 | "Already sent" never ends a block or a speed-limit stop | R1 | `instagram-send-core.service.db.unit.test.ts` › `blocked`, `too_fast`, `account_flagged`, `access_off`, `app_not_approved`: not ended, extended only after turn 3 | met |
