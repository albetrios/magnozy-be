# Acceptance — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`; every test named passes on the iteration branch after the `main` merge (see [test-report.md](test-report.md)).

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | A path id of 101+ letters answers the normal error body with a request id, not `FST_ERR_MAX_PARAM_LENGTH` (#22) | [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | R1 | filled at Close | open |
| AC2 | Go-live with a card button name over 20 characters answers 400 naming that button (#14) | [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | R2 | filled at Close | open |
| AC3 | An exact-match keyword 🔥 (and ❤️, !!!) matches the comment 🔥 (#49) | [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | R2 | filled at Close | open |
| AC4 | 'café' (one letter é) matches 'café please' (e + accent) and the reverse, in contains, exact and similar (#50) | [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | R2 | filled at Close | open |
| AC5 | A team reply of '   ' answers 400 with the "write a message first" message; one over 1000 bytes keeps the byte message (#40) | [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | R3 | filled at Close | open |
| AC6 | Adding 'Sale' and 'SALE' (one save, or two saves at once) leaves the contact and the catalog with one tag; count and filter find every contact (#36) | [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | R4 | filled at Close | open |
| AC7 | Removing 'vip' removes 'VIP', in the single and the bulk remove (#37) | [intake-files/BRIEF.md:47](../intake-files/BRIEF.md) | R4 | filled at Close | open |
| AC8 | A wrong 2FA enrol code, a second remove of a 2FA method and a wrong email-change code answer 400 / 404, never 401; one wrong email-change code uses one try (#5) | [intake-files/BRIEF.md:48](../intake-files/BRIEF.md) | R5 | filled at Close | open |
| AC9 | Deleting a file that is a team logo or a profile photo answers 409 and the picture keeps working (#12) | [intake-files/BRIEF.md:49](../intake-files/BRIEF.md) | R6 | filled at Close | open |
| AC10 | The pause route's text says waiting messages wait until the automation is live again (#48) | [intake-files/BRIEF.md:50](../intake-files/BRIEF.md) | R7 | filled at Close | open |
| AC11 | A 65-letter and a 5,000-letter short-link code both answer 404 "link not found" (#28) | [intake-files/BRIEF.md:51](../intake-files/BRIEF.md) | R8 | filled at Close | open |
| AC12 | A 70-letter new tag name answers 400 "1 to 50 characters" (#38) | [intake-files/BRIEF.md:52](../intake-files/BRIEF.md) | R9 | filled at Close | open |
| AC13 | A team reply, a saved reply and a tag of only zero-width spaces answer 400 (#39) | [intake-files/BRIEF.md:53](../intake-files/BRIEF.md) | R9 | filled at Close | open |
| AC14 | Go-live with an invisible-only public reply, or a card button with a name but no link, answers 400 naming the step (#52) | [intake-files/BRIEF.md:54](../intake-files/BRIEF.md) | R10 | filled at Close | open |
