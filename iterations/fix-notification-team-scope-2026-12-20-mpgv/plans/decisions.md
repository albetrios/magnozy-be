# Decisions — fix-notification-team-scope-2026-12-20-mpgv

Add-only. The owner's standing rule for this iteration: "Answer every question the process asks yourself, with the recommended option, and record each one" — so every RED below is answered by Claude with the recommended option, on the owner's behalf.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | Push policy | push during the build · commit locally after every green row and push once after the freeze | **Commit locally after every green row; push once, after the freeze** (the owner's own instruction) | 2026-12-20 | owner | RED |
| D2 | Iteration shape | type · process · repositories · branch · Baseline · intake | `fix` · **full** (never `--lite`) · backend only · `fix/notification-team-scope` from `origin/main` `434fe7c` · Baseline none · `brief` | 2026-12-20 | owner + Claude | RED |
| D3 | How are the process's questions answered? | ask the owner · take the recommended option | **The recommended option, recorded here and in the tracker** (the owner's rule) | 2026-12-20 | owner | RED |
| D4 | Is bug 31 (INS-3) still a bug on latest main? | fixed · not a bug · still present | **Still present** on `434fe7c`: `findByUser`, `countUnreadForUser`, `markAllReadForUser` filter on `user_id` only; reproduced on the running API (Team B lists Team A's 3 notices, badge 3, mark-all clears Team A) | 2026-12-20 | Claude | RED |
| D5 | Which side changes? | server · website · both | **Server only.** magnozy-fe keys the bell list and the badge by the open team (`useNotifications.ts:36-68`) and the team comes from the signed `org` claim, so no website change; no FE iteration | 2026-12-20 | Claude (recommended) | RED |
| D6 | A notice with no team (`organization_id` null) — where does it show? | every team (recommended) · nowhere · only the personal workspace | **Every team** — it is an account-level notice of the person; hiding it would lose it | 2026-12-20 | Claude (recommended) | RED |
| D7 | A scope with no open team | everything · only no-team notices (recommended) | **Only the no-team notices** — never another team's | 2026-12-20 | Claude (recommended) | RED |
| D8 | The unread-count cache (one Redis key per user, 60 s) | a key per user and team (invalidation cannot name every team) · **one key per user whose value names the team it was counted in** (recommended) | **One key per user, value `<team>:<count>`**; a read for another team is a miss; every existing invalidation by user keeps clearing it; stale stays "high, never low" | 2026-12-20 | Claude (recommended) | RED |
| D9 | The single-notice routes (`GET` / `PATCH …/read` / `DELETE` by id) | scope them too · leave them (recommended) | **Leave them** — out of the bug's scope (BRIEF › Out of scope); the bell only reaches ids it lists | 2026-12-20 | Claude (recommended) | RED |
| D10 | Where the team filter lives | RLS policy change + migration · the repository's queries (recommended) | **The repository's three queries**, the open team resolved by public id inside the same statement; no RLS, migration or index change | 2026-12-20 | Claude (recommended) | RED |
| D11 | Steps 1–3 step review | continue · change | **Continue** — 6 coverage rows, delta n/a, no reconciliation rows | 2026-12-20 | Claude (recommended) | RED |
| D12 | Step 4 — any blocking question left? | — | **None** — D6–D10 answer them | 2026-12-20 | Claude | RED |
| D13 | Route review § 1 Notification | confirm · change | **Confirmed — final (rev 1)** | 2026-12-20 | Claude (recommended) | RED |
| D14 | Step 6 step review (KICKOFF + plans) | continue · change | **Continue** | 2026-12-20 | Claude (recommended) | RED |
| D15 | Step 7 self-check, then approve the plan | approve · send back | **Approved** — every self-check item holds; the step reviews D11–D14 are the review of record | 2026-12-20 | Claude (recommended, owner's rule) | RED |
| D16 | Kickoff: run rows one at a time, or under a /goal | one at a time with a stop · the owner's go | **One row at a time; each row's review taken by Claude on the owner's rule (D3), recorded in the Reviewed cell; no /goal set** | 2026-12-20 | Claude (recommended) | RED |
