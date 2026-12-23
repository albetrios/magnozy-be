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
| D10 | Close review: a person whose only stored message rode on a link's or an ad's referral | **Settled by the back-fill**: a stored `referral` is a DM she typed. Without it she would get a late welcome | 2026-12-23 | Claude | SCOPE |
| D11 | Close review: a hidden hello or nudge already waiting to be sent (held by a paused automation, a 5-minute wait, quiet hours) | **Skipped at send time**, and the run goes on with the owner's next step. Narrows D4 to hellos already sent | 2026-12-23 | Claude | SCOPE |
| D12 | Close review: her first typed DM comes while the owner answers her by hand | **No welcome, and it is settled**, so it never cuts into that chat later. Her very first message in the chat still gets the welcome, as before | 2026-12-23 | Claude | AMBER |
| D13 | Close review: an @mention automation with its visible hello on, then "hi" | **The "hi" answers that hello, as today; her next typed DM gets the welcome.** Such a start cannot go live today (its Meta test has not passed) | 2026-12-23 | Claude | AMBER |
| D14 | The minutes of a roll-out: the previous release takes in a person's first DM without settling her | **Accepted**: at most one missed catch-all or one late welcome per person; written in the migration's header | 2026-12-23 | Claude | AMBER |
| D15 | The "Invitation declined" email has no button either | **Left as it is** (the owner's list names three emails and asks that the others stay unchanged); reported as a follow-up | 2026-12-23 | Claude | AMBER |
