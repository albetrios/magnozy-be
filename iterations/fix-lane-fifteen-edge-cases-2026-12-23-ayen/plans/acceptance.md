# Acceptance — fix-lane-fifteen-edge-cases-2026-12-23-ayen

Brief mode: each item is a `BRIEF.md` acceptance criterion.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC1: one person who cannot get messages stops nothing; three runs that reached nobody still do; a false stop heals (#28) | `intake-files/BRIEF.md` | pass | `health-problem.service.db.unit.test.ts` › "leaves out runs that ended because of the person, and heals a stop they made", "counts a run whose person could not get the message when another…", "stops an automation another app silences…", "gathers the runs of a quiet automation over days…"; `health-problem-evaluation.util.unit.test.ts` › "calls it stopped only from three runs…" |
| AC2: a refused-text stop reads stopped at once everywhere, is not counted as live, opens no second problem; an edit heals it (#25) | `intake-files/BRIEF.md` | pass | `health-problem.integration.test.ts` › "reads a refused-text stop as stopped at once: list, detail, filter, totals and live count"; `health-problem.service.db.unit.test.ts` › "opens nothing for a refused-text stop, nor for its old refusals…"; `instagram-comment-to-dm.e2e.test.ts` › "5 refused texts in a row…" (edited, it answers again; five new refusals stop it and tell its owners again); `user-profile-organization-chooser.integration.test.ts` |
| AC3: a delivery problem carries its reasons; its notice opens the automation, in both languages (#29) | `intake-files/BRIEF.md` | pass | `health-problem.service.db.unit.test.ts` › "says why, most frequent first…", "names an unclear send as no answer…", "opens delivery_stopped once…" (the link); `notification-kind-copy.unit.test.ts` (both languages); the website's Problems card read from this server |
