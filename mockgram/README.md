# Mockgram

Mockgram is a fake Instagram (Meta) on your laptop, for testing magnozy-be.

- It sends signed webhooks to magnozy-be, just like Meta.
- magnozy-be's calls to Meta's Graph API (`graph.facebook.com/v27.0`) come to the fake. The fake checks each call and answers like Meta.
- It plays Meta's business login too ("Unified Login"): magnozy-be's login address, the one-time code, the token.
- It has its own accounts (`@fake.test.shop` first) and its own database (`mockgram.db`), separate from magnozy-be.
- magnozy-be's code is not changed. Nothing needs to be installed: it only uses Node 24's built-in parts.

## Two magnozy-be copies, side by side

The fake talks to a **test-only copy** of magnozy-be that `start-meepzo.js` starts:

| | Your real magnozy-be | The test copy (for the fake) |
| --- | --- | --- |
| Start | `pnpm dev` / `pnpm dev:worker` | `node mockgram/start-meepzo.js` |
| API port | 3000 | 3100 |
| Worker health | 9090 | 9190 |
| Database | `magnozy` | `magnozy_ti` (same Postgres) |
| Redis | its own keys | prefix `magnozy:mockgram:` (same Redis) |
| Meta values | real ones from `.env.local` | the fake's from `mockgram/.env` |
| Calls to Meta | go to real Meta | go to the fake (`redirect.cjs`) |

Both can run at the same time. A Cloudflare tunnel or a real Meta account on the real copy is not touched.

## Start it

Run these from the `Magnozy-Test-Lab` folder (the backend is in `../Magnozy/magnozy-be`).

1. Once: magnozy-be's Postgres and Redis (Docker).

   ```bash
   cd ../Magnozy/magnozy-be && pnpm compose:up
   ```

2. Terminal 1: the fake (and its page).

   ```bash
   node mockgram/server.js
   ```

3. Terminal 2: the test copy of magnozy-be (API and worker). It first prepares the database `magnozy_ti` with magnozy-be's own code: create (first time), migrate (new migrations after a pull), plans. magnozy-be's `.env.local` is not changed.

   ```bash
   node mockgram/start-meepzo.js
   ```

4. Once: log in, connect the fake account and make the test automations.

   ```bash
   node mockgram/setup.js
   ```

5. Play on the page at <http://localhost:4010>. It has 5 pages in the top bar: **Play** (users, the two phone screens, posts and tools), **Trips** (every message both ways), **Bulk** (many users at once), **Tests** (every test case, with Run and reports) and **Guide** (what A1–A4, L1, B1–B26 and CDN mean). Or run the old automatic tests (don't use the page while they run):

   ```bash
   node mockgram/run-tests.js
   ```

   One group only: `node mockgram/run-tests.js comment`. The groups are `setup`, `comment`, `events`, `errors`, `connect` and `account`. The group `stops` runs only when you ask for it: its errors make magnozy-be pause the account's sending (a 429 for 15 minutes, Instagram down 3 times for 5 minutes).

## After this update: restart once

The fake and the test copy load their code only when they start. So, **once**:

1. **Restart the fake** (`node mockgram/server.js`), so it loads the new code (Tests page, new events, delivery, error switches, clock, bulk options).
2. **Restart the test copy** (`node mockgram/start-meepzo.js`), so it loads the new Meta file hosts in `redirect.cjs` (DM photos, voice notes, videos and files). Ask first: it is your call. Until then, file downloads (TB-10, TS-41) end "not possible".

## Tests page (all test cases)

<http://localhost:4010/tests> shows every case of `BULK-TEST-CASES.md` (70) and `SINGLE-TEST-CASES.md` (156).

- **Run** runs one case automatically. **Run all** or **Run the shown cases** runs many. **Stop** stops them.
- **Do it by hand** shows the same test as steps with buttons (make a user, send the event, turn on a switch). At the end you save the result yourself.
- **Lanes:** each connected fake account is one lane, so cases run side by side. With one account they run one by one. Some cases run **alone**, at the end.
- **Reports:** every run saves proof: the webhooks, Meta calls, chat, read-only database rows (`magnozy_ti`) and the checks. In `reports/cases/<ID>/latest.json` (and one file per run). Open it with **Report** on the page.
- **Results:** pass, fail, not possible (with the reason) or not run.
- **Your yes:** cases that need a plan change, more accounts, a restart or the TB-61–TB-64 scripts do nothing and say "Needs your yes". TB-61–TB-64 ask you on every run.
- **Big runs:** a bulk case runs a **small** size (20–60 users). The big size of the .md list (like 2000 users) only runs when you ask for it: `POST /test/cases/run { "ids": ["TB-1"], "big": true }`, or with `bulk-test.js`. Ask first: it takes a long time.
- In the terminal: `curl -X POST localhost:4010/test/cases/run -H 'content-type: application/json' -d '{"ids":["TS-23"]}'` (or `{"group":"SD"}`, `{"all":true}`). See `CASE-API.md`.
- `COVERAGE.md` lists every case with its runner, lane, needs and latest result (`node mockgram/tools/coverage.mjs`).

## Results in the lists and the pages

1. After test runs, put the latest results into both lists:

   ```bash
   node mockgram/tools/results-to-md.mjs
   ```

   Each case gets a `- **Result:**` line (pass / fail / not possible / never run, time, checks, proof link), and each list gets a "Latest results" summary near the top.
2. Build the pages: `node mockgram/tools/page-builder/build.mjs` (old pages), or the v2 pages with a "See the proof" link on every case:

   ```bash
   TI_V2=1 node mockgram/tools/page-builder/build.mjs <single-v2-link> <bulk-v2-link>
   ```

3. See the proof: live run at <http://localhost:4010/tests>, one case at `http://localhost:4010/tests#report=<ID>` (only on the Mac that runs the fake).

## Play page: new cards

- **More events:** story mention, share a post, starter question, open from an ig.me link, quick reply, send a file, Live comment (Live on / off), @mention, ad comment and DM from an ad (Make ad), unreact, reply to a comment, edit and delete a comment, owner types a DM, story numbers, story repost, broadcast tap. The list: `GET /test/events/catalog`.
- **Error switches** have more errors (rate limits 4, 17, 32, 613, 80002; user blocked 551 and friends; app limit; account flagged; access off; comment gone) and two new modes: **Percent** (fails that share of calls and stays on) and **Mixed** (500, 502, slow or broken answer at random).
- **Usage headers:** the `x-app-usage` numbers magnozy-be reads: off (low), fixed %, rises with the calls, or steps (like 50 → 80 → 95 %).
- **Fake clock:** move the fake's time forward (1 h, 24 h, 7 d, 8 d) and make one story, post, comment or person old. Only the fake's time moves, never magnozy-be's.

## Delivery: act like real Meta

`POST /test/delivery` changes how the fake sends webhooks (for this account). `{ "reset": true }` puts it back.

| Option | What it does |
| --- | --- |
| `echo: normal \| early \| late \| missing` | When the echo of magnozy-be's own DM comes (`echoLateMs` for late) |
| `repeat: 1–5` | Sends each webhook again, the same bytes |
| `shuffle: true` | Mixes the order of the events inside a batch |
| `reorder: true` | Sends the next event after the one after it (one time) |
| `delayMs: [min, max]` | Waits a random time before each webhook |
| `batch: { size, waitMs, mode }` | Many events in one webhook (`one_entry`, `many_entries`, `separate`) |
| `retry: { on, speed }` | Sends again like Meta when magnozy-be does not answer 200, for up to 36 hours. `speed: 60` = 1 minute becomes 1 second |

## New routes (short list)

| Route | What it does |
| --- | --- |
| `GET /test/events/catalog` | The new event types and their fields (send them with `POST /test/act`) |
| `POST /test/live` / `POST /test/ads` | Start or end a Live / make an ad |
| `GET /cdn/...` | The fake file host (photos, voice, video, files) |
| `GET/POST /test/delivery` | Delivery options (above) |
| `POST /test/batch` | Many actions in one webhook |
| `POST /test/multi` | Actions of many accounts in one webhook |
| `POST /test/old-webhook` | An event with an old time (hours or days) |
| `POST /test/resend-new-time` | The last webhook again, with new times |
| `GET/DELETE /test/retries` | Meta's resend queue / stop it |
| `GET /test/errors/catalog`, `POST /test/switches` | Every error kind; switches with `percent` or `mix` |
| `GET/POST /test/usage` | Usage headers |
| `GET/POST /test/clock`, `POST /test/age` | The fake's clock; make something old |
| `GET /test/bulk/options-catalog` | Every bulk "more option" with its CLI flag |
| `/test/cases…` | The Tests page API (`CASE-API.md`) |
| `POST /test/switches` (14 Dec) | Also `custom`, `cut`, `hang`, `wait`, `ok_no_message_id`, many more Meta codes, `delay_ms`, `until_stopped` |
| `POST /test/raw-webhook` | Your own webhook body: signature good / bad / none, any content type, padded size |
| `POST /test/verify-check` | The webhook setup check with a wrong token, mode or no challenge |
| `POST /test/meepzo/move-time`, `/test/meepzo/contact`, `GET /test/meepzo/person` | Move a person's stored times back in magnozy_ti; give her an email / phone; read them |
| `POST /test/users/profile` | A fake user's follower count and name |

Details and examples of the 14 Dec additions: `CHEATSHEET.md` → "More test controls".

## How connect works now

magnozy-be uses Meta's business login. `setup.js` (and an account switch) does what the app and the browser do:

1. `POST /api/v1/app/social/channel-connections/meta/start` → magnozy-be gives a Meta login address with a one-time `state`.
2. The fake checks that address (L1: `www.facebook.com/dialog/oauth`, app id, config id, redirect URI) and gives a one-time code.
3. `POST …/meta/callback {code, state}` → magnozy-be swaps the code for a token (B1) and reads the business (B2), the Instagram accounts (B3) and the permissions (B6).
4. `POST …/channel-connections/{id}/accounts` → magnozy-be adds the account (B3, B13) and turns its webhooks on (B4).

## Bulk test

Many new users (`bulk_0001`, `bulk_0002`, …) comment the keyword at the speed you set, and the fake answers every DM like a real user: it taps the buttons, follows, and shares an email and a phone. A user is done when the final DM comes.

- Page: <http://localhost:4010/bulk>. Settings, Start and Stop, live numbers, a speed chart, the steps, the calls, the groups, every user (click one for their calls and chat), the summary and past runs.
- Terminal (the same engine):

  ```bash
  node mockgram/bulk-test.js --users 20 --per-second 2 --check-db
  ```

  Run `node mockgram/bulk-test.js --help` for every option.
- **Steps:** public reply, opening message, follow check, email and phone are each on, off or half. "Users already follow" is no, yes or half. The final DM is always on.
- **Groups:** each mix of steps is a group with its own fake post and its own magnozy-be automation (`TI bulk <keyword> · R1 O1 F1 E1 P1`). They are made through magnozy-be's normal automation routes (create, then go live) and used again after that.
- **Speed:** per second, per minute or per hour. **Time limit:** seconds per step, or off.
- **Calls:** before the start you see about how many webhooks and API calls the run makes; during and after the run the real counts by kind and per group.
- **magnozy-be decides its own pace and limits.** It spaces out opening DMs and public replies, pauses after Meta errors, and its plan sets the DMs per month and the PRO steps (email, phone). The fake does not change any of that. When magnozy-be refuses something because of its plan, the fake shows magnozy-be's own reason.
- At the end it asks magnozy-be how many runs each group's automation started (a read-only API call). `--check-db` also counts `app.automation_runs` in the test database `magnozy_ti` with a read-only query.
- Each run is saved to `reports/bulk-<date-time>.json`.

### More options (Bulk page → More options, or these flags)

All are off by default. `node mockgram/bulk-test.js --help` lists every one.

| What | Flags | Case |
| --- | --- | --- |
| Repeat users | `--reuse-percent 30 --reuse-times-min 2 --reuse-times-max 3 --reuse-multi-post --reuse-same-moment on` | TB-4 |
| Spam users | `--spam-users 20 --spam-per-minute 30 --spam-duration-sec 120` | TB-8 |
| Real mixed users | `--mix "double_tap=5,never_tap=5,wrong_email=5,no_answer=5,stop=5,late_answer=5,comes_back=5"` | TB-39 |
| Noise | `--noise "reactions=20,reads=50,edits=5,unsends=5,unreacts=5,plainComments=30"` | TB-22, TB-3 |
| Speed shape | `--speed-mode ramp --speed-from 1 --speed-to 50 --speed-ramp-sec 300` or `--speed-mode burst --speed-burst-at-sec 300 --speed-burst-rate 50` | TB-25 |
| Long run | `--duration-hours 8 --sample-every 60` | TB-26 |
| Other triggers | `--triggers "comment=50,dm=20,story_reply=10,story_mention=5,share_post=5,starter_tap=5,ref_open=5"` | TB-12–TB-21 |
| Files | `--files 30 --file-kinds image,audio` | TB-10 |
| Any other event | `--extra "quick_reply=10,mention=5"` | |
| All as JSON | `--more '{"reuse":{"percent":10}}'` | |

## System problem scripts (TB-61–TB-64)

In `tools/system/` (read its README first). They make "system problems" happen to the **test copy only**: TB-61 Redis down (through a relay), TB-62 worker restart, TB-63 API restart, TB-64 a short table lock in `magnozy_ti`.

- Never run them without asking. Each one only prints its plan unless you add `--yes-i-asked-the-user`.
- They check the process's own ports and Redis prefix and refuse the real magnozy-be (port 3000, database `magnozy`).
- TB-61 needs the test copy restarted through the relay once. TB-62 and TB-63 need the API and worker started apart (`start-meepzo.js api`, `start-meepzo.js worker --no-prepare`). TB-64 is a database change (a lock): it also needs `--db-yes`.
- The Tests page asks you on every TB-61–TB-64 run.

## Things that need your yes

The fake never does these by itself. A case that needs one says "Needs your yes" and stops.

1. **Database change:** a paid plan (PRO for email and phone steps and broadcasts; Creator or Studio), more connected accounts, or TB-64's lock.
2. **Restart the test copy:** once for the new file hosts in `redirect.cjs`; for TB-61 (Redis relay); for TB-65 (magnozy-be's 4 test flags on).
3. **TB-61–TB-64:** every run.
4. **Big runs:** the .md sizes (hundreds or thousands of users, hours).

## Files

| File | What it does |
| --- | --- |
| `server.js` | The fake and its page, on port 4010 |
| `redirect.cjs` | Sends the test copy's calls to `graph.facebook.com` (and the old Instagram hosts) to the fake |
| `start-meepzo.js` | Prepares `magnozy_ti` and starts the test copy of magnozy-be (port 3100) with the redirect and the META_* test values |
| `setup.js` | Demo login (email code), connect, post picker, test automations |
| `run-tests.js` | Plays every trip and checks every call |
| `bulk-test.js` | The bulk test from the terminal |
| `page/index.html`, `trips.html`, `bulk.html`, `tests.html`, `guide.html` | The Play, Trips, Bulk, Tests and Guide pages |
| `page/play-events.js`, `page/play-errors.js` | The new Play page cards (more events; error switches, usage headers, fake clock) |
| `page/app.css`, `page/common.js` | Their shared style and header |
| `lib/` | Database, webhooks (A1–A4), Meta API answers (B1–B27), user actions, bulk engine, magnozy-be client |
| `lib/delivery.js`, `lib/clock.js` | Act like Meta (batches, repeats, retries, echo timing); the fake's clock |
| `lib/routes/` | The new `/test/...` routes (meta, events, errors, bulkx, cases) |
| `lib/cases/`, `lib/case-runner.js`, `lib/case-report.js` | The test cases, the runner and the reports (`CASE-API.md`) |
| `BULK-TEST-CASES.md`, `SINGLE-TEST-CASES.md`, `COVERAGE.md` | The case lists and the coverage table |
| `tools/system/` | TB-61–TB-64 system scripts (ask first) |
| `tools/page-builder/` | Builds the two test map pages from the lists, with the latest results |
| `reports/` | One JSON file per bulk run; `reports/cases/<ID>/` for the test cases |
| `.env` | Local test values (META_*, ports, test database name), made on the first start |
| `mockgram.db` | The fake's own database (SQLite) |

## More than one fake account

Click the account name in the top bar (for example **@fake.test.shop ▾**). Pick another account, or type a new name and press **Create**. The fake then does it all through magnozy-be's normal routes: it disconnects the current account in magnozy-be (B5), connects the other through Meta's login (L1, B1–B6, B13) and makes its 3 test automations. The fake shows one account at a time, so only one is connected.

Each account has its own world: its own ids, posts, stories, test users and chats, in its own file (`mockgram-<name>.db`). The list is in `accounts.json`.

## Good to know

- **Reset fake** on the page empties the fake's database and adds the seed again. Then run `setup.js` again.
- `setup.js` logs in as magnozy-be's local demo admin (`demo@example.com`) by email code: the test copy runs with `TEST_MODE`, so magnozy-be gives the code back. If the demo team is missing in `magnozy_ti`, it runs magnozy-be's own `pnpm db:seed:demo-admin` once (on `magnozy_ti`).
- The demo team starts on magnozy-be's Free plan: no email or phone step. Setup then makes "TI comment guide" without them and says so. Change the team's plan in magnozy-be to test them.
- Error switches on the page make the next matching call fail on purpose (token expired, outside 24 hours, Instagram down, too slow and more). Some make magnozy-be pause its sending for a few minutes.
- magnozy-be refuses to put some triggers live ("untested"): mention, Live comment, ad comment, ad message and story repost. The fake can send those events, and the cases prove magnozy-be saves them, but the result is "not possible".
