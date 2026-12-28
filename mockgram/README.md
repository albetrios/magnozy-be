# Mockgram

Mockgram is a fake Instagram (Meta) for testing magnozy-be. It lives in magnozy-be's own repo (`mockgram/`), so it
always tests the code you have checked out (your branch).

- It sends signed webhooks to magnozy-be, just like Meta.
- magnozy-be's calls to Meta's Graph API (`graph.facebook.com/v27.0`) come to Mockgram. It checks each call and answers like Meta.
- It plays Meta's business login too ("Unified Login"): magnozy-be's login address, the one-time code, the token.
- It has its own accounts (`@fake.test.shop` first) and its own database (`mockgram.db`), separate from magnozy-be.
- Mockgram itself needs nothing installed: only Node 24's built-in parts. The test copy uses the repo's packages.

**It runs only when you ask.** Nothing starts it by itself: not a commit, a push, CI, `pnpm test`, or opening a
session. Its files are outside every app check (lint, typecheck, unit tests, Docker image).

## Start it (Mac, cloud session, Linux PC, Windows with WSL)

From the repo root:

```bash
pnpm mockgram:start          # Mockgram + a test copy of magnozy-be (server + worker)
pnpm mockgram:start --web    # the same + the website (magnozy-fe)
pnpm mockgram:status         # what runs, on which ports
pnpm mockgram:stop           # stop (data is kept); add --wipe to also delete Mockgram's Docker data
```

You need: Git, Docker (Docker Desktop or OrbStack on a Mac; Docker on Linux), Node 24.15+ and pnpm.
In a cloud session the script starts Docker and adds Node 24 by itself. On Windows, run it inside WSL 2 (Ubuntu).

What `pnpm mockgram:start` does (about 3–10 minutes the first time):

1. Uses this repo's code (no download). With `--web` it also gets the newest `main` of magnozy-fe into
   `mockgram/.apps/` (or uses `FE_DIR=<your magnozy-fe folder>` as it is).
2. Installs packages if needed.
3. Starts **Mockgram's own** Postgres and Redis in Docker (`mockgram-postgres`, `mockgram-redis`).
4. Makes Mockgram's own settings file `mockgram/.run/app.env` (from `.env.example` + safe test values) and the copy database.
5. Starts the fake file store, Mockgram, and the test copy (server + worker), and the website with `--web`.
6. Checks every part answers, connects the Mockgram account, makes the base automations, and prints **READY**.

Busy ports move up by 20 by themselves (so a running app is never touched). The ports are saved in
`mockgram/setup/kit.env`; `bash mockgram/setup/start.sh ports` shows them without starting anything.

## Copy database only (never your real data)

| | Your own magnozy-be (`pnpm dev`) | The test copy (for Mockgram) |
| --- | --- | --- |
| Settings | `.env.local` | `mockgram/.run/app.env` (made by Mockgram). `.env.local` is hidden from the test copy (`hide-env-local.cjs`): never read, never written |
| API port | 3000 | 3100 |
| Worker health | 9090 | 9190 |
| Postgres | `magnozy-be-postgres`, database `magnozy` | **`mockgram-postgres`** (port 5433), **copy** database `magnozy_ti` |
| Redis | `magnozy-be-redis` | **`mockgram-redis`** (port 6380), prefix `magnozy:mockgram:` |
| Meta values | real ones | Mockgram's (`mockgram/.env`) |
| Calls to Meta | go to real Meta | go to Mockgram (`redirect.cjs`) |
| Email, Sentry, Stripe, Google, PostHog | real keys | off (fake email key; only `@example.com` addresses) |

Safety checks (they refuse, they never "fix"):

- The test copy cannot see `.env.local`: `hide-env-local.cjs` is loaded into every test-copy process (server, worker,
  database step, demo seed), so not one of its values can reach the copy.
- The test copy will not start if any database or Redis address points anywhere but Mockgram's own boxes and the
  copy database (`lib/env.js` → `copyOnlyProblems`).
- Mockgram's database tools refuse the database `magnozy`, any name not ending in `_ti`, and magnozy-be's own box
  `magnozy-be-postgres` (`lib/shared.js` → `testDbContainer`, `lib/magnozy-db.js` → `envRefusal`).
- Database logins are turned on only inside `mockgram-postgres` (`setup/db-logins.mjs`), never on port 5432 of your machine.

## Open it

- Mockgram: <http://localhost:4010> (or the port `pnpm mockgram:status` shows). It has 4 pages in the top bar:
  **Play** (users, the two phone screens, posts and tools), **Trips** (every message both ways), **Bulk** (many users
  at once) and **Guide** (what A1–A4, L1, B1–B27 and CDN mean).
- Website (with `--web`): <http://localhost:5174>. Sign in as `demo@example.com`; the code fills itself in.

## Run the parts by hand (optional)

`pnpm mockgram:start` does all of this. To run one part yourself, first load the ports: `source mockgram/setup/kit.env`.

```bash
node mockgram/server.js        # Mockgram and its page
node mockgram/start-app.js     # the test copy (prepares magnozy_ti first)
node mockgram/setup.js         # log in, connect the account, make the test automations
```

## Test cases

Run them only when someone asks ("test mockgram", "run S-HOOK-10", "run the quick set").

All Instagram test cases are in [`test-cases/INSTAGRAM-TESTS.md`](test-cases/INSTAGRAM-TESTS.md) (218 tests, 5 categories).
The list by category, the "what changed → which tests to run" map, the quick set and the run order are in
[`test-cases/INSTAGRAM-TESTS-INDEX.md`](test-cases/INSTAGRAM-TESTS-INDEX.md).

Each test has short steps: the `/test/...` call to make on Mockgram, and what to check. A person or an AI agent
does the steps one by one and fills in the Result (⬜ not run · ✅ pass · ❌ fail · ⚠️ check).
Tests marked "ask first" (time jump, row change, restart mode) need a yes before they run.

## Test report

Record each test while you run it, then build one page in the old test-run report format (top bar with the
counts, tests by category on the left, "What we check / What happened" in the middle, the Instagram ↔ Magnozy
flow on the right). How: [`report/README.md`](report/README.md).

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
| `POST /test/switches` (14 Dec) | Also `custom`, `cut`, `hang`, `wait`, `ok_no_message_id`, many more Meta codes, `delay_ms`, `until_stopped` |
| `POST /test/raw-webhook` | Your own webhook body: signature good / bad / none, any content type, padded size |
| `POST /test/verify-check` | The webhook setup check with a wrong token, mode or no challenge |
| `POST /test/magnozy/move-time`, `/test/magnozy/contact`, `GET /test/magnozy/person` | Move a person's stored times back in magnozy_ti; give her an email / phone; read them |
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
- **Steps:** public reply, opening message, follow check, email and phone are each on, off or half. "Users already follow" is no, yes or half. The final DM is always on.
- **Groups:** each mix of steps is a group with its own fake post and its own magnozy-be automation (`TI bulk <keyword> · R1 O1 F1 E1 P1`). They are made through magnozy-be's normal automation routes (create, then go live) and used again after that.
- **Speed:** per second, per minute or per hour. **Time limit:** seconds per step, or off.
- **Calls:** before the start you see about how many webhooks and API calls the run makes; during and after the run the real counts by kind and per group.
- **magnozy-be decides its own pace and limits.** It spaces out opening DMs and public replies, pauses after Meta errors, and its plan sets the DMs per month and the PRO steps (email, phone). The fake does not change any of that. When magnozy-be refuses something because of its plan, the fake shows magnozy-be's own reason.
- At the end it asks magnozy-be how many runs each group's automation started (a read-only API call).
- Each run is saved to `reports/bulk-<date-time>.json`.

### More options (Bulk page → More options)

All are off by default. The names below are the option keys (`GET /test/bulk/options-catalog` lists every one).

| What | Flags |
| --- | --- |
| Repeat users | `--reuse-percent 30 --reuse-times-min 2 --reuse-times-max 3 --reuse-multi-post --reuse-same-moment on` |
| Spam users | `--spam-users 20 --spam-per-minute 30 --spam-duration-sec 120` |
| Real mixed users | `--mix "double_tap=5,never_tap=5,wrong_email=5,no_answer=5,stop=5,late_answer=5,comes_back=5"` |
| Noise | `--noise "reactions=20,reads=50,edits=5,unsends=5,unreacts=5,plainComments=30"` |
| Speed shape | `--speed-mode ramp --speed-from 1 --speed-to 50 --speed-ramp-sec 300` or `--speed-mode burst --speed-burst-at-sec 300 --speed-burst-rate 50` |
| Long run | `--duration-hours 8 --sample-every 60` |
| Other triggers | `--triggers "comment=50,dm=20,story_reply=10,story_mention=5,share_post=5,starter_tap=5,ref_open=5"` |
| Files | `--files 30 --file-kinds image,audio` |
| Any other event | `--extra "quick_reply=10,mention=5"` |
| All as JSON | `--more '{"reuse":{"percent":10}}'` |

## Things that need your yes

The fake never does these by itself. A test that needs one says "ask first".

1. **Database change:** a paid plan (PRO for email and phone steps and broadcasts; Creator or Studio), more connected accounts, or one row changed for a test.
2. **Restart the test copy** in a special mode (tests marked "Restart mode").
3. **Time jump:** stored times moved forward for a test.
4. **Big runs:** hundreds or thousands of users, hours.

## Files

| File | What it does |
| --- | --- |
| `server.js` | The fake and its page, on port 4010 |
| `hide-env-local.cjs` | Hides the repo's `.env.local` from every test-copy process (copy database only) |
| `redirect.cjs` | Sends the test copy's calls to `graph.facebook.com` (and the old Instagram hosts) to the fake |
| `start-app.js` | Prepares the copy database `magnozy_ti` and starts the test copy of magnozy-be (port 3100) with Mockgram's settings, the redirect and the META_* test values |
| `setup.js` | Demo login (email code), connect, post picker, test automations |
| `setup/` | `start.sh` (start / status / stop), `prepare-env.mjs` (settings), `db-logins.mjs` (copy database), Docker files |
| `report/`, `tools/record-result.mjs` | The test report (record results, build the page) |
| `page/index.html`, `trips.html`, `bulk.html`, `guide.html` | The Play, Trips, Bulk and Guide pages |
| `page/play-events.js`, `page/play-errors.js` | The new Play page cards (more events; error switches, usage headers, fake clock) |
| `page/app.css`, `page/common.js` | Their shared style and header |
| `lib/` | Database, webhooks (A1–A4), Meta API answers (B1–B27), user actions, bulk engine, magnozy-be client |
| `lib/delivery.js`, `lib/clock.js` | Act like Meta (batches, repeats, retries, echo timing); the fake's clock |
| `lib/routes/` | The new `/test/...` routes (meta, events, errors, bulkx, raw, people) |
| `lib/shared.js` | Small shared helpers: safe file writes, event-loop lag, read-only SQL on `magnozy_ti` |
| `test-cases/` | The Instagram test cases (`INSTAGRAM-TESTS.md`) and their index |
| `reports/` | One JSON file per bulk run |
| `.env` | Local test values (META_*, ports, test database name), made on the first start (not in git) |
| `.run/` | `app.env` (the test copy's settings), logs, process ids (not in git) |
| `mockgram.db` | The fake's own database (SQLite, not in git) |

## More than one fake account

Click the account name in the top bar (for example **@fake.test.shop ▾**). Pick another account, or type a new name and press **Create**. The fake then does it all through magnozy-be's normal routes: it disconnects the current account in magnozy-be (B5), connects the other through Meta's login (L1, B1–B6, B13) and makes its 3 test automations. The fake shows one account at a time, so only one is connected.

Each account has its own world: its own ids, posts, stories, test users and chats, in its own file (`mockgram-<name>.db`). The list is in `accounts.json`.

## Good to know

- **Reset fake** on the page empties the fake's database and adds the seed again. Then run `setup.js` again.
- `setup.js` logs in as magnozy-be's local demo admin (`demo@example.com`) by email code: the test copy runs with `TEST_MODE`, so magnozy-be gives the code back. If the demo team is missing in `magnozy_ti`, it runs magnozy-be's own `pnpm db:seed:demo-admin` once (on `magnozy_ti`).
- The demo team starts on magnozy-be's Free plan: no email or phone step. Setup then makes "TI comment guide" without them and says so. Change the team's plan in magnozy-be to test them.
- Error switches on the page make the next matching call fail on purpose (token expired, outside 24 hours, Instagram down, too slow and more). Some make magnozy-be pause its sending for a few minutes.
- magnozy-be refuses to put some triggers live ("untested"): mention, Live comment, ad comment, ad message and story repost. The fake can send those events, and magnozy-be saves them, but those automations can't go live.
