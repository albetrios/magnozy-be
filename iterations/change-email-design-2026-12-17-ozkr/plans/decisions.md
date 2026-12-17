# Decisions — change-email-design-2026-12-17-ozkr

| Id | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| D-A1 | Type and topic | `change` · `feat` | `change` / `email-design`, Baseline `none`, the README Summary as written | 2026-12-17 | owner | RED |
| D-A2 | One repository or both | backend only · `--both` | Backend only — every email is rendered here; the frontend renders none | 2026-12-17 | owner | RED |
| D-A3 | Intake mode | full · overlay · brief | `brief` from scratch — `BRIEF.md` summarises the "Magnozy v4 Conversations" artifact's look and lists the ten emails | 2026-12-17 | owner | RED |
| D-A4 | Push policy | push during the build · push once after the freeze | Commit locally after every green row; push `change/email-design` once, after the freeze. No PR unless asked. | 2026-12-17 | owner | RED |
| D-A5 | Stops | stop at every step · run through | Run through: the owner's go covers the plan review, the approval and the row reviews; the screenshots are the review of record | 2026-12-17 | owner | RED |
| D-B1 | Where the look comes from | the brand artifact · the v4 artifact | The "Magnozy v4 Conversations" artifact's tokens (ink, primary, background, line, radius, mono face) and the Magnozy mark | 2026-12-17 | owner | RED |
| D-B2 | Bare-fragment emails (security notices, address taken) | keep as fragments · wrap in the layout | Wrap in the shared layout, with a warning callout for "This wasn't you?" | 2026-12-17 | Claude | AMBER |
| D-B3 | Logo delivery | hosted image · inline mark | A table-and-text mark (no image request): renders with images blocked and needs no asset host | 2026-12-17 | Claude | AMBER |
| D-B4 | Web fonts | `@import` a web font · system stacks | Name the v4 faces first with system fallbacks; no font request is required to render | 2026-12-17 | Claude | AMBER |
| D-B5 | Plain-text part | add one · out of scope | Out of scope (BRIEF › Out of scope) | 2026-12-17 | owner | SCOPE |
| D-A6 | Plan approval | approve · back to planning | Approved under the owner's run-through go ([D-A5](decisions.md)) | 2026-12-17 | owner | RED |
