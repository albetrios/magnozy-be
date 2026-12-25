# Mockgram: cheat sheet

## The idea in 3 lines

1. **Mockgram** (`localhost:4010`), our fake Instagram, plays Meta (Instagram + Facebook login) on your laptop.
2. **Webhook:** the fake sends a signed event to magnozy-be's webhook route (`/api/v1/app/social/channel-connections/meta/webhooks/instagram`).
3. **API call:** magnozy-be calls `graph.facebook.com`, and `redirect.cjs` sends that call to the fake.

The fake uses a **test copy** of magnozy-be on port **3100** (database `magnozy_ti`). Your real magnozy-be on port 3000 (database `magnozy`, real Meta account, tunnel) keeps running and is not touched.

## Start (from the `Meepzo` folder)

1. Start the fake:

   ```bash
   node mockgram/server.js
   ```

2. Start the test copy of magnozy-be (API on 3100 and worker). It prepares `magnozy_ti` first:

   ```bash
   node mockgram/start-meepzo.js
   ```

   Check for the line `[mockgram] redirect on: graph.facebook.com …`.

3. Run setup once (login, connect, automations):

   ```bash
   node mockgram/setup.js
   ```

**After this update, once:** restart the fake (`server.js`) to load the new code, and (ask first) restart the test copy (`start-meepzo.js`) to load the new file hosts in `redirect.cjs`.

## Test

- **Tests page:** <http://localhost:4010/tests>. Every case of both lists (70 bulk + 156 single). **Run** = automatic, **Do it by hand** = steps with buttons. Reports: `mockgram/reports/cases/<ID>/latest.json`.
- By hand: open <http://localhost:4010>, pick a **new user** and comment "guide".
- Old automatic tests: `node mockgram/run-tests.js`
- One group: `node mockgram/run-tests.js comment`
  (groups: `setup`, `comment`, `events`, `errors`, `connect`, `account`)
- Errors that pause magnozy-be's sending (429, Instagram down): `node mockgram/run-tests.js stops`

## Tests page in 6 lines

1. Pick **Bulk** or **Single**. Filter by status or by last result. Search an id like `TS-23`.
2. **Run** one case, **Run all**, or **Run the shown cases**. **Stop** stops them.
3. **Lanes:** one lane per connected fake account. One account = one by one.
4. Result: **pass**, **fail**, **not possible** (with the reason) or **not run**.
5. "Needs your yes" = a plan change, more accounts or a restart. The case does nothing until you say yes.
6. Terminal: `curl -X POST localhost:4010/test/cases/run -H 'content-type: application/json' -d '{"ids":["TS-23"]}'`

**Big run** (the .md sizes, like 2000 users): `{"ids":["TB-1"],"big":true}`, or `bulk-test.js` by hand. **Ask first**: it takes long.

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

| Card | What it does |
| --- | --- |
| More events | Story mention, share, starter question, ig.me link, quick reply, file, Live comment, @mention, ad comment / ad DM, unreact, comment reply / edit / delete, owner DM, story numbers, story repost, broadcast tap |
| Error switches | More errors (4, 17, 32, 613, 80002, 551, app limit …), **Percent** mode (stays on), **Mixed** |
| Usage headers | `x-app-usage`: off, fixed %, rises with calls, or steps 50 → 80 → 95 % |
| Fake clock | Move the fake's time (1 h, 24 h, 7 d, 8 d), make a story, post, comment or person old |

## Bulk test (many users at once)

Many **new** users (`bulk_0001`, `bulk_0002`, …) comment the keyword, and the fake answers every DM like a real user would.

- On the page: <http://localhost:4010/bulk>. Pick the steps, press **Start**, watch it live, click a user for their timeline and chat.
- In the terminal:

  ```bash
  node mockgram/bulk-test.js --users 20 --per-second 2 --check-db
  ```

**Steps.** Each one is **On**, **Off** or **Half** (half the users get it). The final DM is always on.

| Option | Default | What it does |
| --- | --- | --- |
| `--reply on\|off\|half` | on | Public reply under the comment |
| `--opening on\|off\|half` | on | Opening message (first DM with a button) |
| `--follow-check on\|off\|half` | on | Asks the user to follow first |
| `--follows no\|yes\|half` | no | Do the users already follow? |
| `--email on\|off\|half` | on | Asks for the email (magnozy-be PRO plan) |
| `--phone on\|off\|half` | on | Asks for the phone (magnozy-be PRO plan) |

**Run.**

| Option | Default | What it does |
| --- | --- | --- |
| `--users N` | 10 | How many users (up to 20000). More than 500 asks you first |
| `--keyword WORD` | guide | The comment text |
| `--per-second N` / `--per-minute N` / `--per-hour N` | 60 per minute | How fast new users start |
| `--timeout S\|off` | 120 | Time limit per step. `off` = wait until done, or until you stop it |
| `--account NAME` | the active one | Run on another fake account |
| `--check-db` | off | Count the runs in the test database `magnozy_ti` (read-only) |

**More options** (Bulk page → More options). All off by default. `--help` lists all.

| Option | Example | Case |
| --- | --- | --- |
| Repeat users | `--reuse-percent 30 --reuse-times-max 3` | TB-4 |
| Spam users | `--spam-users 20 --spam-per-minute 30` | TB-8 |
| Mixed users | `--mix "double_tap=10,never_tap=10,stop=10"` | TB-39 |
| Noise | `--noise "reactions=20,reads=50,unsends=5"` | TB-22 |
| Speed shape | `--speed-mode burst --speed-from 1 --speed-burst-rate 50` | TB-25 |
| Long run | `--duration-hours 8` | TB-26 |
| Other starts | `--triggers "comment=50,dm=20,story_mention=10,ref_open=20"` | TB-12–TB-21 |
| Files | `--files 30 --file-kinds image,audio` | TB-10 |
| Other events | `--extra "quick_reply=10,mention=5"` | |

- Each mix of steps is a **group**: its own test post and its own magnozy-be automation (`TI bulk <keyword> · R1 O1 F1 E1 P1`).
- **magnozy-be decides the pace and the limits**, not the fake: it spaces out opening DMs and public replies, pauses after Meta errors, and its plan sets the DMs per month and the PRO steps. If magnozy-be refuses a step because of its plan, the page shows magnozy-be's reason.
- Each run is saved in `mockgram/reports/bulk-<date-time>.json` and shows under **Past runs**.

## Act like real Meta (delivery)

`POST /test/delivery` (per account; `{"reset":true}` = normal):
`echo` normal / early / late / missing · `repeat` 1–5 · `shuffle` · `reorder` · `delayMs` · `batch` (many events in one webhook) · `retry` (resend like Meta for 36 h; `speed` makes it faster).

## New routes

| Route | For |
| --- | --- |
| `GET /test/events/catalog` | New event types (send with `POST /test/act`) |
| `POST /test/live`, `POST /test/ads` | Live on/off, make an ad |
| `POST /test/batch`, `POST /test/multi` | Many events / many accounts in one webhook |
| `POST /test/old-webhook`, `POST /test/resend-new-time` | Old event, same event with a new time |
| `GET/DELETE /test/retries` | Meta's resend queue |
| `POST /test/switches`, `GET /test/errors/catalog` | Error switches (`percent`, `mix`) |
| `POST /test/usage`, `POST /test/clock`, `POST /test/age` | Usage headers, fake clock, make it old |
| `/cdn/...` | Fake file host for photos, voice, video, files |
| `/test/cases…` | Tests page API (`CASE-API.md`) |

## More test controls (added 14 Dec)

Every one is opt-in: without the new options the fake works as before. `?account=<username>` picks another fake account.

**Errors** (`POST /test/switches`, `GET /test/errors/catalog` lists every kind with its code and magnozy-be group)

| Body | What magnozy-be gets |
| --- | --- |
| `{"error":"perm_200"}` … | More Meta codes: `perm_200` (200), `access_off_200` (200/2534041), `app_not_approved` (200/2018028), `app_limit_341`, `rate_80006`, `blocked_1893063`, `blocked_2534029`, `blocked_613` (613/2018338), `other_app` (10/2018300), `owned_elsewhere` (100/2534037), `person_2018108`, `person_1545041`, `comment_gone_2534025`, `unknown_1` (code 1, HTTP 500), `unknown_code` (999999), `bad_param` (100), `reply_sent` (10/2534023, private replies only) |
| `{"error":"too_many_no_wait"}` / `too_many_bare` | 429 with no Retry-After (with code 4 / plain text) |
| `{"error":"custom","custom":{"status":400,"code":190,"subcode":460,"message":"…","retry_after":7,"headers":{}}}` | Any error you want. `retry_after` left out = no header. `{"status":200,"body":"{}"}` = 200 with empty JSON |
| `{"error":"ok_no_message_id"}` | Send DM answers 200 with no `message_id` (DM saved, echo sent) |
| `{"error":"cut"}` | Socket closed, no answer (closest to "connection refused") |
| `{"error":"hang"}` | No answer until magnozy-be gives up (cut after 120 s) |
| `{"error":"wait","delay_ms":3000}` | Slow answer, your own time, then the normal success |
| any Graph switch + `"delay_ms":1500` | Waits first, then answers (webhook switches like `wrong_signature` refuse `delay_ms`) |
| any switch + `"until_stopped":true` | Stays on until `DELETE /test/switches`. `times` can be 1–1,000,000 |

The send-DM call now also answers `sender_action`: `mark_seen`, `typing_on`, `typing_off`, `react` / `unreact`.

**Webhooks**

| Route / body | What it sends |
| --- | --- |
| `POST /test/raw-webhook` `{"body":{…}, "signature":"good\|bad\|none", "content_type":"text/plain", "pad_to_bytes":5452596, "expect_status":413}` | Your own body. 413 needs more than 5,242,880 bytes (use 5452596, not 5.2 million) |
| `POST /test/verify-check` `{"verify_token":"wrong"}` | Setup check with a wrong token (also `mode`, `challenge: null`). magnozy-be answers 400; `expect_status:403` for a strict check |
| `POST /test/act` `{"type":"pass_thread"}` | Also `take_thread`, `request_thread`, `standby` {text}, `unsupported` {variant}, `unknown_field` {field, value}, `unknown_item` {key, value}, `custom_item` {messaging \| change \| standby}, `story_share` {attachment_type} (best guess) |
| any action + `"delivery":{"bad_time":"text"}` | Broken time: `missing`, `text`, `zero`, `negative`, `future` (+`future_ms`), `ms_as_seconds`, `seconds_as_ms`. Also for the account (`POST /test/delivery`) or a batch (`POST /test/batch` `bad_time`) |
| `attachment` + `"host":"outside"`, `"dead":true`, `"http":true`, `"url":"…"` | File link options (also `story_mention`, `share_post`, `story_share`). Hosts: `fbcdn`, `fbsbx`, `cdninstagram`, `outside` (= files.example.invalid). Any other host or `url` needs `"force":true`, because magnozy-be's test copy would fetch it from the real internet. Port 3000 is always refused |

**magnozy-be's test database (magnozy_ti) and people** — needs OrbStack running. `"dry_run":true` shows the SQL only.

| Route / body | What it does |
| --- | --- |
| `POST /test/meepzo/move-time` `{"user":"@name","hours":25,"what":["window"]}` | Moves her stored times back in magnozy_ti. `what`: window, opening, messages, runs, comments, limits, broadcast, conversation, contact, all. `to:"before_midnight"`. `account:true` also moves the account's times (new_account, limits), in the same step: all saved or nothing. `account` needs `minutes`/`hours`/`days` (not `before_midnight`) and moves whole minutes |
| `POST /test/meepzo/contact` `{"user":"@name","email":"a@example.com"}` | She "already has" an email / phone (`null` clears) |
| `GET /test/meepzo/person?user=@name` | Her stored times, email, phone (read-only) |
| `POST /test/users/profile` `{"user":"@name","follower_count":250000}` | The fake's own profile answer (follower count, name) |
| `POST /test/clock` `{"preset":"midnight"}` | Fake clock presets now: 1h, 60m, 24h, 7d, 8d, 30d, midnight |

Good to know: magnozy-be keeps some limits in Redis (the account hour limit list, queued waits). Those are not moved by SQL; the account hour limit may still hold for up to 1 hour.

## TB-61–TB-64 system scripts

`mockgram/tools/system/` (read its README). Test copy only.

1. **Ask first.** Without `--yes-i-asked-the-user` they only print the plan.
2. TB-61 Redis down (relay; restart the test copy through it once), TB-62 worker restart, TB-63 API restart, TB-64 short table lock (also `--db-yes`).
3. The Tests page asks you on every TB-61–TB-64 run.

## Needs your yes

- **Database change:** PRO / Creator / Studio plan, more connected accounts, TB-64's lock.
- **Restart the test copy:** new `redirect.cjs` file hosts (once), TB-61 relay, TB-65 flags.
- **TB-61–TB-64:** every run. **Big runs:** every time.
- **Not possible (magnozy-be blocks):** mention, Live comment, ad comment, ad message and story repost triggers can't go live. The fake still sends them and proves they are saved.

## Check

1. **Fake page timeline:** A2 → 200, then B10, B11, B12 with green checks.
2. **DBeaver, test copy** (Postgres, `localhost:5432`, database **`magnozy_ti`**, user/pass `magnozy`):
   - `app.instagram_webhook_events`: was it `processed`?
   - `app.automation_runs`: is it `completed` or `waiting`?
   - `app.channel_accounts`: is the fake account `connected`?
3. **DBeaver, fake** (SQLite): `mockgram/mockgram.db`

Only look in DBeaver. Don't edit or delete rows. Database `magnozy` is your real one.

## The 3 automations

| Keyword | Type |
| --- | --- |
| guide | comment on post 1 |
| price | DM keyword |
| sale | story reply |

## Golden rules

1. **Test the fake only with `start-meepzo.js`** (the test copy on 3100). Plain `pnpm dev` is your real magnozy-be.
2. **Use a new user for each test.** magnozy-be sends one opening DM per person per 24 hours.
3. **Turn error switches OFF** after you use them.
4. **Something broken?** Restart `start-meepzo.js`, then run `setup.js` again.
5. **No magnozy-be file is changed** (not even `.env.local`). All test files live in `mockgram/`.

## If something goes wrong

| What you see | Why | Fix |
| --- | --- | --- |
| "Port 4010 is busy" | The fake is already running | Use it, or stop it and start again |
| "Port 3100 is busy" | The test copy is already running | Use it, or stop it first |
| A2 is 200 but no B calls | The test copy's worker is down, or magnozy-be paused sending after an error | Restart `start-meepzo.js`, or wait for the pause to end |
| Run `failed` with `190` | The token is unknown or expired | Run `setup.js` (it connects again) |
| No follow request | The user is marked as following in the fake | Turn Follow OFF, use a new user |
| Setup: "email and phone steps are off" | The demo team is on magnozy-be's Free plan | Change the team's plan in magnozy-be |
| Bulk: "is not connected" | magnozy-be has another account, or none | Run `setup.js`, or pick the account with `--account` |
| Bulk: last users fail with "within 120 s" | magnozy-be's queue is longer than the time limit | Slower speed, a bigger `--timeout`, or `--timeout off` |
| Bulk: Start does nothing | The page is open as a file, not from the fake | Open <http://localhost:4010/bulk> |
