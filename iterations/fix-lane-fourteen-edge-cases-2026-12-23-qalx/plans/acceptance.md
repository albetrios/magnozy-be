# Acceptance — fix-lane-fourteen-edge-cases-2026-12-23-qalx

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC1 — a public reply "Thanks {name}, check your DMs" goes out with her name, with and without the mention; without a name, her username (#12) | [BRIEF.md:32](../intake-files/BRIEF.md) | met | `instagram-reply-lane.service.db.unit.test.ts` › "fills {name} in the reply" (mention on, off, a name with `$`, no name), "cuts her name so the line keeps its 300 characters" — the body sent to Meta |
| AC2 — a link button "For {name}" goes out and is stored as "For Nina Rao"; a long name is cut to 20 characters; no title holds "{name}" (#12) | [BRIEF.md:33](../intake-files/BRIEF.md) | met | `instagram-outgoing-message-compose.util.unit.test.ts` › "{name} in button titles": sent and kept titles equal, the 20-character cut, the defaults |
| AC3 — flag on: a DM claimed by the worker's own services raises the count the API reads (#10) | [BRIEF.md:34](../intake-files/BRIEF.md) | met | `message-month-count.worker.db.unit.test.ts` (flag on): 6, then 10; fails with 6 without the fix |
| AC4 — flag off: the calendar month as before (#10) | [BRIEF.md:35](../intake-files/BRIEF.md) | met | the same test (flag off), `worker-containers.unit.test.ts` |
| AC5 — just after midnight, `days: 1` matches only runs after that midnight; `days: 7` starts at midnight six days ago (#8) | [BRIEF.md:36](../intake-files/BRIEF.md) | met | `broadcast-segment-condition.repository.db.unit.test.ts` › "day windows in Asia/Tokyo", "… America/Los_Angeles"; live check in the running app |
| AC6 — the organization's own time zone; a segment and a broadcast audience give the list's people (#8) | [BRIEF.md:37](../intake-files/BRIEF.md) | met | the same describe › "the contact list and the segment audience read the same day through the service"; `broadcast-recipient.service.db.unit.test.ts` › "reads "today" as the day it started on" |
