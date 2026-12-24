# fix-finish-partly-fixed-2026-12-24-fdys — as built

Lite fix, built from [`KICKOFF.md`](KICKOFF.md) in parallel lanes, then reviewed and checked in the running app. Sibling: magnozy-fe's iteration of the same name.

## Rows

| # | Planned | Actually built | Difference | Decision | Commits |
| --- | --- | --- | --- | --- | --- |
| R1 | R4 #2: a removed message costs nobody a message | `automation-message-places.util.ts` matches the edited list to the stored one by likeness and by what an edited message took over. `instagram-outgoing-message-move.util.ts` moves the waiting rows, writes text and picture anew, and gives a removed message a number above 10 | Two migrations (a wider CHECK). A put-back removed message holds its run | D5, D15–D17, D20, D22, D23 | `baec192`, `c8f727e`, `a65decf` |
| R2 | R4 #3: a link-only share of the own post is thanked | `instagram-media-link.util.ts` reads the link. The intake looks in the stored posts, then in the newest 150 on Instagram, then in one read by the date the link carries, outside the database slot and within Instagram's usage limits | A miss is remembered for 10 minutes | D6, D18, D19, D24, D30 | `1cb617e`, `c48b077`, `8638346` |
| R3 | R4 #10: the month recounted once for every organization | In the `repair-counts` duty, with `message-month-recount.util.ts` and billing's `readQuotaPeriodHistory`; the column `recounted_as`; a time limit and a growing delay of its own | A DM Instagram refused is no longer counted, and the recount takes out those on record | D4, D7, D12–D14, D21, D27–D29, D31 | `479ee45`, `bab6479`, `2993db8`, `47b7012`, `7c57ed0`, `976bec1`, `ce46db0`, `fbbc829` |
| R4 | R5 #9: stored pairs merged once | Migration `20261224120000`: three functions, then the merge per organization. The tag-count fold calls the same function for a pair saved during the deploy | `app.contacts` locked last, 20 s at most | D3, D9, D10, D25, D26 | `cdefe83`, `2fac5c7`, `39faf0b` |
| R5 | R4 #7, R4 #13, R5 #20 | magnozy-fe's sibling iteration | — | — | there |
| R6 | Every case twice in the running app | See Live check | — | — | — |
| R7 | R4 #7: the chooser's live count | Migration `20261224090000`: `list_organization_counts_for_user` leaves out a paused account's automations | — | D8 | `4b5a096` |

## Tests added

| Bug | Files | Red before the fix |
| --- | --- | --- |
| R4 #2 | `automation-message-places.util.unit.test.ts`, `instagram-outgoing-message-move.util.unit.test.ts`, `instagram-outgoing-message-move.db.unit.test.ts`, `automation-run.integration.test.ts` | yes: 23 at first, 12 more for the borrowed words |
| R4 #3 | `instagram-media-link.util.unit.test.ts`, `instagram-webhook-intake.processor.db.unit.test.ts` | yes; 9 more for the slot and the limits |
| R4 #7 | `user-profile-organization-chooser.integration.test.ts` | yes (2 counted instead of 1) |
| R4 #10 | `message-month-recount.util.unit.test.ts`, `message-month-count.recount.db.unit.test.ts`, `subscription-period.util.unit.test.ts`, `message-month-count-recount.integration.test.ts` | yes |
| R5 #9 | `contact-tag-one-spelling-migration.db.unit.test.ts`, `contact-tag.integration.test.ts`, `instagram-account-resolvers.security.test.ts` | yes: 20 |

## Live check

In the running app with a fake Instagram, 2026-12-24. One checker per bug; every case twice, with new teams and controls, and the database checked.

| Bug | What was tried | Result | Not tested |
| --- | --- | --- | --- |
| R4 #2 | Cases a, b and c, on the website and by API; an edit that takes over the removed message's link or words; pause with cancel | Fixed properly | Saving at the exact moment a message is sent; comment automations |
| R4 #3 | The own post by id, link, reel link and link with `?igsh`, not stored before; a post 200 days old behind 401 newer ones; a stranger's post by id and by link | Fixed properly after a second round: the first missed old posts (D30). The old post took three reads of the newest posts and one by date. A stranger's post never got a thank-you, and its repeated link cost no new read | **Needs a real Instagram check:** what a link-only share really carries, and whether reading by date (`since` / `until`) works as documented |
| R4 #7 | The live count on the website's Workspaces page, with a paused account | Fixed properly | — |
| R4 #10 | The recount, with `BILLING_PERIOD_COUNTERS_ENABLED` on and off; a DM Instagram refuses for good | Fixed properly. The first round found the refused DM still counted: fixed (D28, D29). Upgrade test in both labs: teams whose refused DM the previous release (main) had counted, then the new release over it: every number became the DMs really sent (refused 3 → 2, retried by the owner 3 → 2, stopped 1 → 4), the untouched ones stayed. Then a restart: a later worker's first recount changed none of eight right numbers | Refusals other than an unknown user and a bad text; a real change of month |
| R5 #9 | Two teams that held both spellings before the migration; saved segments, filters and broadcast audiences by either spelling; a pair saved the old way later | Fixed properly: one tag per person, one row, the same people by either spelling. The later pair was joined in under a minute. No message or event was sent | — |

## Reviews

SQL design, tenant isolation, idempotency, production hardening, and two verifier passes. Tenant isolation found nothing that crosses organizations.

| Major finding | What was done |
| --- | --- |
| R4 #2: an edit that borrows the removed message's words left the waiting person with nothing | Fixed (D22, `a65decf`) |
| R4 #3: the Instagram reads held a database slot and ignored Instagram's usage limits | Fixed (D24, `c48b077`) |
| R5 #9: the merge locked `app.contacts` first and held it to the end | Fixed: locked last, with time limits (D25, `2fac5c7`) |
| R4 #10: after a worker restart, the recount could take a refused DM out twice | Fixed (D31, `fbbc829`): a mark on each send attempt, migration `20261224130000`. The second review found nothing more |

The other review findings and what was decided: D20, D21, D23, D26, D27.

## Gates

The selection was everything (a migration holds functions), so the database tests ran in CI's own slices, each once green on the code it can be reached by.

| Gate | Result |
| --- | --- |
| Quality checks (`pnpm ci:quality`) and build | green on `ce46db0`; lint, types and the migration lint again at each later commit |
| Fast tests (unit, property, global) | 10,852 passed, 2 skipped, on `fbbc829` |
| Database, integration, security and performance tests | every slice green at least once. On `fbbc829`: sending 591, conversations 412 and accounts 230 in `unit-db`, sending routes 444. On `bde2a6b`: the other automation, audience and tenancy, billing and audit slices. On `a65decf`: security, performance, sign-in and user slices. They were not run again after the last commits, which change the sending code and three files by a refactor compared on 80,000 random inputs; CI runs the route and integration tests again |
| Route and integration tests as `magnozy_be_app` | 2,381 passed on `bde2a6b`, the sending routes again on `fbbc829` |
| `pnpm sonar:scan` | 0 issues, 0 hotspots |

Not green at first and why: `auth-enforcement.security.test.ts` met the test server's own limit of 1,000 requests a minute (268 of 268 alone, twice); `instagram-missed-comment-sweep-duty.db.unit.test.ts` timed out while inserting its 6,000 accounts on a busy machine (4 of 4 alone). `plans/test-report.md` shows no stamps because the slices do not write them.

## Standing deviations

- A link-only share **needs a real Instagram check**: only a real account shows what Instagram sends.
- A link-only share of an own post scheduled more than two days ahead and behind the newest 150 gets no thank-you (D30).
- A DM refused more than 8 days before the recount, by the previous release, stays in that month's count (D29).
- A person who already waits for a message gets it without a picture added to it meanwhile (D23).
- Reordering a live list, with nothing removed, is still read by position, as before.
