# Decisions — fix-finish-partly-fixed-2026-12-24-fdys

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the owner) · `AMBER` (a safe default, still open) · `SCOPE` (written during implementation).

| # | Question | Options | Decision | Date | Decided by | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | Type, topic, repositories, Baseline | — | `fix` · `finish-partly-fixed` · both, sibling pull requests · none | 2026-12-24 | owner | RED |
| D2 | Push policy | push during the build · once after the freeze | **Once, after the freeze**, then one pull request per repository, merged only when every check is green | 2026-12-24 | owner | RED |
| D3 | R5 #9: tags already stored in both spellings | leave them · merge them once | **Merge them once, per account.** Supersedes fix-audience-tags-notes-and-filters D5 | 2026-12-24 | owner | RED |
| D4 | R4 #10: counts already short | leave them · recount once | **Recount the current billing month once, for every organization**, right with the flag on or off. Supersedes fix-lane-fourteen-edge-cases D14 | 2026-12-24 | owner | RED |
| D5 | R4 #2: the known limits of fix-lane-thirteen-edge-cases D23 (picture, ten messages) and the typo in the same save | keep · fix | **Fix all three.** Supersedes D23's known limits | 2026-12-24 | owner | RED |
| D6 | R4 #3: a share with only a link | no thank-you (today) · match the link | **Match the link to the account's own media**; marked "needs a real Instagram check", because only a real account shows what Instagram sends | 2026-12-24 | owner | RED |
| D7 | R4 #10: where the recount runs | a migration · the new release's worker | **The new worker.** The fix that made the sender count in the billing period (pull request 115) is not released yet, so the previous release's worker still counts in the wrong month between the migration and its own stop | 2026-12-24 | Claude | AMBER |
| D8 | R4 #7: the Workspaces page counts a paused account's automations as live | leave it · leave them out of the count | **Leave them out**: the owner's rule is that nothing looks live while the account is paused. The number comes from one database function, replaced by one migration: no table, column, index or policy | 2026-12-24 | Claude | SCOPE |
