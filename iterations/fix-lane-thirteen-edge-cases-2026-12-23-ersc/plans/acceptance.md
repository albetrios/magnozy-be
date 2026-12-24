# Acceptance — fix-lane-thirteen-edge-cases-2026-12-23-ersc

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Every test named passed on the iteration branch in the Close gates ([test-report.md](test-report.md)).

| # | Item | Source | Row | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| AC1 | A share of the account's own post, stored or not, starts the "any post" automation; "one post" answers only that post (#3) | [BRIEF.md:31](../intake-files/BRIEF.md) | R1 | met | `instagram-webhook-intake.processor.db.unit.test.ts` › "a shared post starts …": a stored post, a post not stored (owner named, no owner named), "one post"; `automation-run-matching.util.unit.test.ts` › "any post" answers only … |
| AC2 | A share of another account's post starts no `shared_post` automation; the welcome or the catch-all still can (#3) | [BRIEF.md:32](../intake-files/BRIEF.md) | R1 | met | the same suite: another account's post starts only the catch-all and is not stored; no answer and "no permission" start nothing and the login stays; the matcher gives a new person the welcome |
| AC3 | An old link nothing answers, then "hi": the welcome, once (#9) | [BRIEF.md:33](../intake-files/BRIEF.md) | R2 | met | the same suite › "a start nothing answers …": an old link then "hi" — one welcome, none on the next message (`main`'s rule, [D28](decisions.md)) |
| AC4 | An old starter question nothing answers: the welcome, once (#9) | [BRIEF.md:34](../intake-files/BRIEF.md) | R2 | met | the same suite: an old starter question — one welcome, none on the next tap or message |
| AC5 | A live link or question starts its own automation, not the welcome; a link's message still gets the welcome (#9) | [BRIEF.md:35](../intake-files/BRIEF.md) | R2 | met | the same suite: a live link, a live question, a link opened with a message |
| AC6 | `has_follow_step` is true with the follow step on, false without it or off (#14) | [BRIEF.md:36](../intake-files/BRIEF.md) | R3 | met | `automation.integration.test.ts` › "says whether a row asks for a follow" (on, off, nothing to send, none) |
| AC7 | `answering_count` leaves out automations outside their dates; `live_count` unchanged (#6) | [BRIEF.md:37](../intake-files/BRIEF.md) | R3 | met | `automation.integration.test.ts` › "answering_count leaves out a live one outside its dates …" (`live_count` 4, `answering_count` 2) |
| AC8 | A live edit ends only the waiting messages it removed (#2, on `main`) | [BRIEF.md:38](../intake-files/BRIEF.md) | R4 | met | `automation-run.integration.test.ts` › "ends the runs held at what it removed" (`main`'s own: the last message, each step turned off) and "a middle message removed …" (R4) |
