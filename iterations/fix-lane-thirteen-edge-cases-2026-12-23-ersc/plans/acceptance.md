# Acceptance — fix-lane-thirteen-edge-cases-2026-12-23-ersc

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Result and Evidence are filled as the rows land.

| # | Item | Source | Row | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| AC1 | A share of the account's own post, stored or not, starts the "any post" automation; "one post" answers only that post (#3) | [BRIEF.md:31](../intake-files/BRIEF.md) | R1 | — | — |
| AC2 | A share of another account's post starts no `shared_post` automation; the welcome or the catch-all still can (#3) | [BRIEF.md:32](../intake-files/BRIEF.md) | R1 | — | — |
| AC3 | An old link nothing answers, then "hi": the welcome, once (#9) | [BRIEF.md:33](../intake-files/BRIEF.md) | R2 | — | — |
| AC4 | An old starter question nothing answers: the welcome, once (#9) | [BRIEF.md:34](../intake-files/BRIEF.md) | R2 | — | — |
| AC5 | A live link or question starts its own automation, not the welcome; a link's message still gets the welcome (#9) | [BRIEF.md:35](../intake-files/BRIEF.md) | R2 | — | — |
| AC6 | `has_follow_step` is true with the follow step on, false without it or off (#14) | [BRIEF.md:36](../intake-files/BRIEF.md) | R3 | — | — |
| AC7 | `answering_count` leaves out automations outside their dates; `live_count` unchanged (#6) | [BRIEF.md:37](../intake-files/BRIEF.md) | R3 | — | — |
| AC8 | A live edit ends only the waiting messages it removed (#2, on `main`) | [BRIEF.md:38](../intake-files/BRIEF.md) | R4 | — | — |
