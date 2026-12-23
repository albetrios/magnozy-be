# Decisions — fix-partly-fixed-bugs-final-2026-12-23-ffur

Add-only. Kind: `RED` (the owner) · `AMBER` (a safe default, still open) · `SCOPE` (written during implementation). IST dates.

| # | Question | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- |
| D1 | Earlier decisions D5, D6, D7, D9, D14 and follow-up P4 left these cases out | **Overridden for these bugs only** | 2026-12-23 | owner | RED |
| D2 | Pull request and merge | The first prompt asked for both a merge and no pull request. The owner's later message settles it: **push `fix/r2-partly-final` in both repositories, no pull request, no merge** | 2026-12-23 | owner | RED |
| D3 | Bug 35: which starts keep "Say hello first" — the prompt names only DM keyword | **Every start whose builder shows the step: `comment`, `mention`, `live_comment`, `ad_comment`, `dm_keyword`.** The rule asked for is "only for start types whose builder shows the step"; switching off a hello the owner can see would lose their text | 2026-12-23 | Claude | AMBER |
| D4 | Bug 35: a run whose hidden hello already went before the fix | **It goes on at her tap**; only new hellos stop. The data fix keeps the hello's versions so the tap still works | 2026-12-23 | Claude | AMBER |
| D5 | Bug 35: which rows the data fix reaches | **Every status, deleted ones too** (a restore brings the row back); `updated_at` does not move, so an open builder still saves | 2026-12-23 | Claude | AMBER |
| D6 | Bug 46: how "first typed DM" is known | **A new nullable column `welcome_closed_at`**, set once. `first_message_at` cannot say it: a story reply sets it too. Reading the stored messages on each event was rejected: retention removes them, and a returning person would be welcomed again | 2026-12-23 | Claude | AMBER |
| D7 | Bug 46: what settles the welcome | Her first typed DM, whichever automation takes it (as today), or a welcome run started on another start. **Not** a tap, a shared story or post, a story reply, a mention, or a typed answer to a question of a waiting run | 2026-12-23 | Claude | AMBER |
| D8 | Bug 46: people already known at the release | **Settled**, unless their stored messages prove they never typed a DM; nobody gets a surprise welcome | 2026-12-23 | Claude | AMBER |
| D9 | Bug 51: the header of an English-named property | **The name the app shows** ("City", not the key `city`): the fix asked for is "the real property name", one rule for every language | 2026-12-23 | Claude | AMBER |
