# Pending and deferred — fix-account-disconnect-readd-2026-12-21-srty

| Kind | Item | Owner | Status |
| --- | --- | --- | --- |
| Deferred work | Pause live automations when the account is removed from Meta's side too (deauthorize, data deletion, confirmed-invalid connection) — the same harm as bug 10 on a path the bug did not name ([D16](decisions.md)); suggested fix: the same pause call in the Instagram account's Meta disconnect step | owner | deferred (owner, 2026-12-21) |
| Open owner question | none — D3, D4, D16 answered by the owner; the rest logged (D6–D11, D14, D15) | — | — |
| Deploy step | none — no migration, no env var, no worker change | — | — |
| Sibling repository | magnozy-fe `fix-account-disconnect-readd-2026-12-21-srty` — the website half of bug 7 (free accounts before `reconnected`, the pick keyed by the Meta login); merge after this one | Claude | built, Close in progress |
| Local machine | the lane-B worktree holds its own generated local env file (gitignored, never committed) | Claude | left in place; listed so nothing is lost |
