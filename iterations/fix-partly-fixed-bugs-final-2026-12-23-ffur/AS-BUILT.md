# fix-partly-fixed-bugs-final-2026-12-23-ffur — as built

Baseline: none · lite, planned from the owner's prompts of 2026-12-23, which are the go ([D1, D2](plans/decisions.md)) ·
branch `fix/r2-partly-final`, no pull request, no merge

## Rows

| # | Planned | Actually built | Difference | Decision | Commit |
| --- | --- | --- | --- | --- | --- |
| R1 | Bug 35 | `AUTOMATION_HELLO_TRIGGER_TYPES` (allow list) replaces `AUTOMATION_NO_HELLO_TRIGGER_TYPES`; one helper, `withoutHiddenAutomationHello` (`automation-hello.util.ts`), on every read and write: run engine, nudge, create, save, go-live, duplicate, the one-automation answer, the list summary. `20261223044748_app_automations_hidden_hello_off.sql` switches the stored ones off and raises both counts, which `migrate.ts` now logs. The demo seed stored hidden hellos too | A hello or nudge already waiting is skipped at send time and the run goes on (found at the review) | D3–D5, D11 | 185c3c5, a802cb6 |
| R2 | Bug 46 | `app.contact_activities.welcome_closed_at` with its back-fill (`20261223044611_…`); intake says whether she typed the DM; the engine settles the welcome on her first typed DM that no waiting run takes, or when a welcome run starts | A referral's DM counts as typed in the back-fill; no welcome into a chat the owner answers by hand (both found at the review) | D6–D8, D10, D12–D14 | 185c3c5, a802cb6 |
| R3 | Bug 30 | The three emails use `buildNotificationActionUrl`. Managers get Settings › Members; a member whose role changed gets the team's home; a removed person gets the website's root, because every page of the team is closed to them | none | D15 | 7bee216 |
| R4 | Bug 51 | `contactExportHeaders`: the fixed columns, then each property's name; a repeat gets ` (2)`; rows still map by key; the byte-order mark stays first | none | D9 | 9412cc5 |
| R5 | Close | Two independent reviews: the hello still waiting, the referral back-fill and the manual chat fixed; the rest recorded | — | D10–D15 | — |

## Data fix of bug 35

| Where | Before | After |
| --- | --- | --- |
| Local development database | 0 | 0 |
| Rehearsal: a clone with one old row per start type, run as the migrator role | 11 | 0 |
| Production | unverified — no access from here | the deploy log prints both counts |

## Close gates

| Gate | Result |
| --- | --- |
| Static steps of `pnpm ci:local` (35: lint, types, migrations, docs, build, …) | all pass |
| Unit, property and global tests | 10,695 passed |
| Database unit, e2e and integration tests | 1,852 + 396 + 2,480 passed |
| Security tests | first run 16 of 1,813 failed: `auth-enforcement` got 429 for 401, its per-IP minute already used by the files before it; the whole stage run again: 1,813 passed |
| Performance tests | 24 passed |
| Application-role tests (`test:rls-role:changed`) | 2,091 passed |
| SonarQube | two findings in `contact-export-headers.util.ts` fixed, then 0 issues; the 103 export tests run again: passed |

The test report's stamps do not cover the final tree: the security stage was run again on its own, and the SonarQube fix came after.

## Follow-ups (not built)

- The "Invitation declined" email has no button either (D15).
- An @mention automation with its hello on takes her first "hi" as the answer to that hello; her next DM gets the welcome (D13).
- Apply the welcome migration off-peak: it locks four tables while it back-fills.

## Standing deviations

none
