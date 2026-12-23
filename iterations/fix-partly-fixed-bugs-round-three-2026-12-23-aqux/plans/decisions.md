# Decisions — fix-partly-fixed-bugs-round-three-2026-12-23-aqux

Add-only. Kind: `RED` (the owner) · `AMBER` (a safe default, still open) · `SCOPE` (written during implementation). IST dates.

| # | Question | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- |
| D1 | Scope | **The five partly fixed bugs of round 3 only**; the leftovers and side finds go to the owner as a list | 2026-12-23 | owner | RED |
| D2 | Pull request and merge | **A pull request per repository, merged into `main` once every check is green** (the owner's last message replaces "ask before commit, push and pull request") | 2026-12-23 | owner | RED |
| D3 | Bug 22: does "already sent" pass a stop's test? D30 of `fix-automation-delivery-and-builder-2026-12-22-vjpa` said no | **Yes for the "Instagram down" stop**: a clear answer proves Instagram is up. A block, a speed limit or an ended permission is not proven over by it, so those stops keep D30 | 2026-12-23 | owner (the pass), Claude (the limit) | RED |
| D4 | Bugs 16 and 24: check on the server too? | **Website only**, as D10 of the same iteration: the server cannot know which words are our ready-made ones, and an owner never goes live past the website | 2026-12-23 | Claude | AMBER |
| D5 | Bug 22: the all-accounts test | **Left as it is**: "already sent" gives no outcome there, which only frees the test for the next lane; it never moves that stop's end, so this bug cannot make it longer | 2026-12-23 | Claude | SCOPE |
