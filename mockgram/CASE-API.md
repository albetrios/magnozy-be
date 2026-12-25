# Case API: how to write a test case

This is the full guide for the test cases in `BULK-TEST-CASES.md` (TB-1–TB-70) and `SINGLE-TEST-CASES.md`
(TS-1–TS-156; the SF grid is TS-64 … TS-151). You can write a case file from this page alone.

- Case files: `mockgram/lib/cases/<name>.js` (one file per group is normal, e.g. `sc-comments.js`).
- Engine: `lib/case-runner.js` (runs cases in lanes). Reports: `lib/case-report.js`. Registry: `lib/cases/index.js`.
- Shared steps: `lib/cases/_helpers.js`. Reference file: `lib/cases/sa-setup.js` (group SA, all 10 cases).
- Files whose name starts with `_` and `index.js` are not case files.

## The safety rules (always)

1. Only the **test copy** of magnozy-be (port 3100, database `magnozy_ti`). Never the real one (3000, `magnozy`).
2. **Database: read only.** Use `t.sql` (it only takes `SELECT` / `WITH`, inside `BEGIN READ ONLY … ROLLBACK`).
   A case that needs a database change (a paid plan, more accounts) must not do it: use `needs` (it then shows
   "Needs your yes: database change").
3. Never start, stop or restart magnozy-be, the fake, Redis, Postgres or Docker from a case. Use `needs:
   ['restart_test_copy']` or a K case with the confirm step.
4. Never change a file in `magnozy-be/`. Use magnozy-be's **normal API** only (`t.meepzo.call`).
5. The fake's clock may move (`t.clock`, `t.age`); magnozy-be's clock never moves.

## 1. A case definition

A case file exports an array (default export):

```js
export default [
  {
    id: 'TS-23',               // the id from the .md list: TB-1, TS-10, TB-70, or a grid cell like TS-65 / TS-151
    list: 'single',            // 'single' or 'bulk'
    group: 'SC',               // the group code from the .md list (SA…SG, A…L); grid cells (TS-64 … TS-151) use 'SF'
    title: 'Same user comments twice on one post',
    lane: 'any',               // 'any' | 'bulk' | 'own-account' | 'alone'   (see "Lanes")
    exclusive: undefined,      // optional key: two cases with the same key never run at the same time
    needs: [],                 // needs keys (see "Needs"); empty = can run now
    blocked: undefined,        // a reason text → never runs, result not_possible with this reason
    timeoutMs: 10 * 60_000,    // optional; default 10 minutes. Over it → fail "took longer than …" (see "Time limits")
    bigTimeoutMs: undefined,   // optional (bulk): the time limit when the batch has big: true
    timeoutFor: undefined,     // optional: (t) → ms, the case's own rule (e.g. TB-27 waits for 00:00 UTC); 0 = the normal rule
    settleMs: 1000,            // optional; wait after run(t) before the proof is read (late calls)
    expectSteps: 5,            // optional; how many t.step() calls → the progress bar
    dbProof: true,             // optional; false = skip the standard database proof (cases with no users)
    manual: {                  // required: how to do the same test by hand on the Play page
      steps: [
        { text: 'Make a new user on the Play page.', action: { kind: 'user' }, expect: 'The user shows in the list.' },
        { text: 'The user comments "guide" on the GUIDE post, two times.', action: { kind: 'act', body: { type: 'comment', text: 'guide' } }, expect: 'Both comments get 200.' },
        { text: 'Wait 1 minute.', expect: 'One opening DM only, one run.' },
      ],
    },
    async run(t) { /* the automatic test, see "The test helper t" */ },
  },
];
```

Rules the registry checks (a case with a problem is left out and shown in `GET /test/cases` → `errors`):

| Field | Rule |
|---|---|
| `id` | `TB-1`…`TB-70` (bulk) or `TS-1`…`TS-156` (single; the SF grid cells are `TS-64`…`TS-151`). Unique across all files. |
| `list` | `'bulk'` or `'single'` |
| `group` | the group code from the .md list (`TS-10` → `SA`, `TB-2` → `A`), grid cells → `'SF'` |
| `title` | not empty (use the .md title) |
| `lane` | `'any'` (default), `'bulk'`, `'own-account'`, `'alone'` |
| `exclusive` | a text key (optional) |
| `bigTimeoutMs` | ms (optional) |
| `timeoutFor` | a function `(t) → ms` (optional) |
| `needs` | array of texts (keys below) |
| `blocked` | a reason text (then `run` is not needed) |
| `run` | `async run(t)`; not needed when `blocked` is set or `needs` has `'manual'` |
| `manual.steps` | at least one step `{ text, action?, expect }` |

### Manual steps (`manual.steps`)

Each step: `text` (what to do, simple English), `expect` (what you should see), and an optional `action`
the Tests page can turn into a button. Action kinds:

| kind | What the button does |
|---|---|
| `act` | `POST /test/act` with `body` (`type`, `text`, …; the page fills `user_id`) |
| `owner` | `POST /test/owner` `{ type: 'verify' \| 'remove' \| 'delete' }` |
| `switch` | `POST /test/switches` with `body` (`error`, `times`, `percent`, `mix`, `user`, `until_stopped`, `delay_ms`, `custom`) |
| `user` | `POST /test/users` (a new user; `body.follows` optional) |
| `post` | `POST /test/posts` with `body` |
| `story` | `POST /test/stories` with `body` |
| `fake` | any fake route: `{ kind: 'fake', method, path, body }` (e.g. `/test/clock`, `/test/age`, `/test/usage`) |
| `open` | opens `url` (a fake page, e.g. `/bulk`) |
| `magnozy` | text only: something you do in the meepzo app (test copy) |

## 2. Lanes (parallel runs)

- A **lane** = one fake account that magnozy-be has **connected right now** (checked on both sides: the fake's
  token and webhooks, and magnozy-be's channel accounts list). Each lane is its own world (database, call log,
  error switches, clock, delivery settings).
- Number of lanes = number of such accounts (a fake account with a bulk run going is left out).
  **One account → everything runs one by one**, and every report says so in `note`.
- A lane runs **one case at a time**, so a case owns its account while it runs. After each case the runner
  clears the error switches, puts the clock, the delivery settings and the usage headers back, and cancels
  waiting resends.
- Lane rules:
  - `bulk`: bulk cases. Any free lane, one case per lane, so **never two bulk runs on one account**, and the
    bulk cases run **side by side on different accounts** (the fake has one bulk engine per account). Free
    lanes take `bulk` cases before `any` cases, the longest first (by the time limit rule below; a case with
    `timeoutFor` first). Default of `bulkCase()` (bulk-a.js) and of the G, H, J cases that only use their own
    account.
  - `any`: the next free lane.
  - `own-account`: for cases that change the account itself (disconnect, connect, token expired, app removed:
    TS-5…TS-15, TS-153, TB-43, …). With 2+ lanes, the **last lane is kept for these cases** while one is left:
    no `any` or `bulk` case uses that account then. After the last one, that lane takes `bulk` and `any` cases
    too, but only when its account is still connected on both sides. With 1 lane they simply run in order.
  - `alone`: run **at the end**, one by one, when no other lane runs (e.g. plan limits, many accounts,
    system tests, anything that touches several accounts or magnozy-be as a whole: TB-41's app-level usage
    headers, TB-44/45's team month counter). Their order: every other `alone` case, then group L (TB-66–TB-70:
    they check a bulk run of this batch, `t.batchStartedAt`), then group K.
- `exclusive: 'key'`: two cases with the same key never run at the same time (a lane waits for the other one).
  `'meta-errors'` (TB-40, TB-42, TB-58): they make Meta answer 429 / 500 / 502 on their account; magnozy-be
  stops EVERY account (instagram_down for all) when 30 % of the accounts are down at once (6 accounts: 2).
- A bulk case must only read its own account: `t.calls`, `t.ctx.db` (this world), SQL with
  `ca.provider_account_id = t.accountUserId` and its own users. Things shared by every account: the fake's
  memory (one process: TB-26 says which other bulk runs went on), magnozy-be's team-wide rules (TB-48's "25 at
  once for the team" reads every world on purpose), the per-IP cap on unsigned webhooks (TB-36).
- Starting a bulk run: the fake starts one run per account at a time; several accounts may start side by
  side. `t.bulk` and `startOnWorld` try again while the fake answers 409 "a bulk run is starting already".
- When a case fails while other lanes ran at the same time, the reason gets "(maybe from load: N other
  lanes ran at the same time)".

## 3. Needs

`needs: ['pro_plan']`. A need that is not met → the case does **not** run; result `not_possible` (or `not_run`)
with the reason shown. Keys:

| Key | Met when | Not met → |
|---|---|---|
| `pro_plan` | the demo team's plan has `email_ask` and `phone_ask` | not_possible "Needs your yes: database change (… a PRO plan is needed)" |
| `more_accounts` / `more_accounts:N` | at least N lanes (default 2) | not_possible "Needs your yes: database change (a plan with N or more connected accounts …)" |
| `creator_plan`, `studio_plan` | the plan name is Creator (or Studio) / Studio | not_possible "Needs your yes: database change (… needs the Creator plan)" |
| `restart_test_copy` | the run call has `yes: ['restart_test_copy']` (the user restarted it and said yes) | not_possible "Needs your yes: restart the test copy …" |
| `meepzo_flags` | `yes: ['meepzo_flags']` | not_possible "Needs your yes: restart the test copy with magnozy-be's test flags on" |
| `system_confirm` | the run call has `confirm: true` (the confirm step on the Tests page) | not_run "Waiting for your yes: …" |
| `manual` | never (a hand-only case) | not_run "Manual test: follow the manual steps …" |

TB-61–TB-64 always need `confirm: true`, even without `system_confirm` in `needs`.
A `blocked: 'reason'` case never runs: not_possible with that reason. Use it for magnozy-be blockers from
MEEPZO-FACTS (e.g. "magnozy-be refuses to go live with a story_repost trigger") — but when the event can still
be sent and its storage proved, prefer running it and ending with `t.notPossible(reason)` after the proof
(see example A).

## 4. The test helper `t`

`run(t)` gets `t`. Everything is bound to the case's lane (its world, its account).

### Facts

| Name | What it is |
|---|---|
| `t.ctx` | the world's context (`ctx.db` SQLite, `ctx.account()`, `ctx.user(id)`, `ctx.post(id)`, `ctx.now()`, …) |
| `t.world` | `{ acct, ctx, bulk }` of this lane |
| `t.worlds` | every world: `{ getWorld(acct), worldByName(name), allWorlds() }` (for `alone` cases) |
| `t.env` | the fake's env (`FAKE_URL`, `MEEPZO_API_URL`, `TEST_DB_NAME`, …) |
| `t.lane`, `t.account`, `t.accountUserId`, `t.channelAccountId` | lane number, fake username, Instagram account id, magnozy-be's `cha_…` id |
| `t.since`, `t.startedAt` | the last call id and the time when the case started |
| `t.batchId`, `t.batchStartedAt` | the batch this case runs in and when that batch started (ms) |
| `t.big`, `t.confirm`, `t.yes` | the batch's choices: `big: true` (the big bulk sizes), `confirm: true`, the `yes` keys (a Set) |
| `t.users`, `t.trips` | test users and trips this case used (filled for you) |
| `t.DAY` | 86 400 000 |
| `t.stopped` | true after Stop was pressed |

### Steps and checks

| Call | What it does |
|---|---|
| `t.step(text)` | a step: shown live on the lane, kept in the report `log` |
| `t.log(text)` | a line in the report `log` only |
| `t.progress(0..1)` | the lane's progress bar (or set `expectSteps`) |
| `t.expect(label, got, pass)` | adds a check `{ expect: label, got, pass }`; returns `pass`. Does not stop. |
| `t.must(label, got, pass)` | like `expect`, but stops the case (result fail) when it does not pass |
| `t.notPossible(reason)` | stops: result `not_possible` with this reason |
| `t.featureMissing(what)` | stops: result fail "fake feature missing: what" |
| `t.sleep(ms)` | waits (Stop ends it at once) |
| `t.note = 'text'` | an extra note in the report |

Result rules: an error → `fail` (reason = the error); `t.notPossible` → `not_possible`; Stop → `not_run`;
else `pass` when every check passed **and there is at least one check**, otherwise `fail`.

### The fake world

| Call | What it does |
|---|---|
| `t.newUser({ follows, tag })` | a new test user (name like `ts23_ab12_1`), returns the user row |
| `t.user(id)`, `t.setUser(user, { follows, last_message_hours_ago })` | read / change a user (window hours: null = never wrote) |
| `t.post({ keyword })` | a new post with that keyword (`keyword: null` = no keyword) |
| `t.story({ keyword, name })` | a new story |
| `t.guidePost()` | the GUIDE post (the "TI comment guide" automation's post) |
| `t.liveStory(keyword?)` | the newest story under 24 hours old |
| `t.act(type, fields)` | a user action (`runAction`): `t.act('comment', { user, post_id, text })`. `user` may be the user row or id. Returns `{ trip_id, sent, status, call_id, why, … }` (`status` = magnozy-be's answer). An unknown type → fail "fake feature missing: action type X" |
| `t.owner(type)` | owner actions: `'verify'` (A1), `'remove'` (A3), `'delete'` (A4, `{ repeat: true }` for the same request) |
| `t.fakeApi(method, path, body)` | any `/test/*` route of the fake for this lane's account. Useful ones: `POST /test/live` (start/end a Live), `POST /test/ads`, `GET /test/events/catalog`, `POST /test/batch` (many actions in one webhook), `POST /test/multi` (many accounts), `POST /test/old-webhook`, `POST /test/resend-new-time`, `GET/DELETE /test/retries`, `POST /test/usage`, `POST /test/age`, `GET /test/errors/catalog`, `GET /test/bulk/options-catalog`, and (14 Dec) `POST /test/raw-webhook` (your own body: `signature` good \| bad \| none, `content_type`, `pad_to_bytes`, `expect_status`, `force`), `POST /test/verify-check` (`verify_token`, `mode`, `challenge`, `expect_status`), `POST /test/meepzo/move-time` (`user`, `minutes` \| `hours` \| `days` \| `to: 'before_midnight'`, `what`, `account`, `dry_run`), `POST /test/meepzo/contact` (`user`, `email`, `phone`), `GET /test/meepzo/person?user=`, `POST /test/users/profile` (`user`, `follower_count`, `name`). The meepzo routes WRITE to magnozy_ti (test copy only; the real database is refused). A route that is not there → fail "fake feature missing: fake route …" |

Action types (`t.act`): `comment` {post_id, text} · `dm` {text} · `dm_change` · `story_reply` {story_id, text} ·
`tap` {title? \| index? \| message_id?} · `email` {value?} · `phone` {value?} · `react` · `read` · `edit` {text?} ·
`delete` · `resend_last` · and the new ones: `story_mention` · `share_post` {post_id, kind:'share'\|'ig_reel'} ·
`starter_tap` {question} · `ref_open` {ref, source?, ad_id?} · `quick_reply` {payload, text} ·
`attachment` {kind:'image'\|'audio'\|'video'\|'file'} · `live_comment` {text, live_id?} · `mention` {where:'caption'\|'comment', text} ·
`ad_comment` {text, ad_id?} · `ad_dm` {text, ad_id?} · `unreact` · `comment_reply` {parent_comment_id, text} ·
`comment_edit` {comment_id, text} · `comment_delete` {comment_id} · `owner_dm` {text} · `story_insights` {story_id} ·
`story_repost` {story_id} · `broadcast_tap` {payload?} · added 14 Dec: `pass_thread` · `take_thread` · `request_thread`
{metadata?} · `standby` {text? \| item?} · `unsupported` {variant?: 'attachment'} · `unknown_field` {field?, value?} ·
`unknown_item` {key?, value?} · `custom_item` {messaging \| change \| standby} · `story_share` {story_id?, attachment_type?}.
File actions (`attachment`, `story_mention`, `share_post`, `story_share`) also take `host` ('fbcdn' \| 'fbsbx' \|
'cdninstagram' \| 'outside' \| any host with `force: true`), `dead: true` (link answers 404), `http: true`, `url` (outside Meta's hosts: `force: true`; port 3000 refused). Every action also takes
`at_ms` (event time, for old webhooks) and `delivery` (per-call delivery options, also `bad_time`: 'missing' \| 'text' \|
'zero' \| 'negative' \| 'future' \| 'ms_as_seconds' \| 'seconds_as_ms', with `future_ms`).

### Reading what happened (since the case started)

| Call | Returns |
|---|---|
| `t.calls(filter?)` | call rows of this world since the case started (`direction` to_app = webhook / from_app = Meta call, `code` A1–A4, B1–B24, L1, `status`, `summary`, `request`, `response`, `checks` [{ok, text}], `user_id`) |
| `t.lastCallId()` | the newest call id now (use it as `after`) |
| `t.messages({ user, from })` | chat rows since the start (`sender` 'user' \| 'app', `kind`, `text`, `buttons`, `quick_replies`) |
| `t.waitFor(pred, { timeout, every })` | waits until `pred({ calls, messages })` is truthy; returns its value, or **null** at the timeout (default 60 s) |
| `t.waitCall(code, filter, { timeout })` | the first call with that code that matches, or null (default 90 s) |
| `t.waitChat(user, textRe, { timeout })` | the first DM from the app to that user whose text/buttons match (RegExp or text), or null |

A `filter` is a function `(call) => bool` or an object with any of: `user` (row or id), `status`, `includes`
(text in the request), `summary` (text or RegExp), `dir` (`'webhook'` \| `'meta'`), `after` (call id), `code`.

### Errors, delivery, clock

| Call | What it does |
|---|---|
| `t.setSwitch(error, { times, percent, mix, target, user, custom, delay_ms, until_stopped })` | turns an error switch on for this world. 14 Dec: `custom` (error 'custom': `{ status, code, subcode, type, message, retry_after, headers, body }`), `delay_ms` (wait first), `until_stopped: true` (stays on until the case ends); new kinds `cut`, `hang`, `wait`, `ok_no_message_id`, `reply_sent`, `too_many_no_wait`, `too_many_bare`, `perm_200`, `access_off_200`, `app_not_approved`, `app_limit_341`, `rate_80006`, `blocked_1893063`, `blocked_2534029`, `blocked_613`, `other_app`, `owned_elsewhere`, `person_2018108`, `person_1545041`, `comment_gone_2534025`, `unknown_1`, `unknown_code`, `bad_param`. `user` (a fake user or its id): the switch only fires on calls about that user (B11 recipient or comment author, B10, B12/B19/B20) and other users' calls skip it without using it up (`ERRORS` keys in `lib/fake.js`: token_expired, token_dead, permission_missing, outside_window, no_user, quick_reply_refused, too_many, down, bad_gateway, slow, bad_json, scopes_missing, wrong_signature, rate_4, rate_17, rate_32, rate_613, rate_80002, app_limit, account_flagged, user_blocked_551, user_unavailable_1545041, user_gone_2018001, user_gone_2534014, blocked_368, access_off, comment_gone, window_closed_2018278, mixed; full list: `GET /test/errors/catalog`). `percent` 1–100 keeps it on for that share of calls until the case ends. Unknown key → fail "fake feature missing: error switch X" |
| `t.clearSwitches()` | all switches off (also done after every case) |
| `await t.delivery(opts)` | this world's delivery settings (`lib/delivery.js` `setDelivery`): `{ echo: 'normal'\|'early'\|'late'\|'missing', repeat: 1..5, shuffle, delayMs: [min,max], reorder, batch: { size, waitMs, mode }, retry: { on, speed } }`. Put back after the case |
| `await t.clock(ms)` | the fake's clock = real time + ms (`lib/clock.js` `setOffset`). Put back after the case |
| `await t.age(kind, id, amount)` | makes a fake thing old: `'story'` hours, `'post'` days, `'comment'` hours, `'window'` (a user's last DM) hours |
| `t.fakeApi('POST', '/test/usage', {...})` | usage headers (x-app-usage) mode, see `lib/routes/errors.js` |

### Database proof (read-only)

`await t.sql(label, sql, params)` runs one `SELECT`/`WITH` on `magnozy_ti` (params `$1, $2 …`; an array becomes
`ARRAY[...]::text[]`, use `= ANY($n)`). Returns the rows (objects) or null on an error; both go into the report
`db.queries`. Write words (`insert`, `update`, `delete`, `set`, …), more than one statement and functions with
side effects are refused before anything runs.

Every case also gets the **standard proof** for its test users on its account (unless `dbProof: false`):
`app.instagram_webhook_events` (kind, status, skip_reason), `app.automation_runs` (automation, status, step,
waiting_for, cancel_reason), `app.contacts` (email, phone, tags, opted out). Useful columns:

- `app.instagram_webhook_events`: `instagram_user_id` (the account), `contact_instagram_user_id` (the person), `event_kind`, `event_key`, `status` (received, queued, processed, skipped, failed), `skip_reason`, `ignored_reason`, `error_message`, `occurred_at`, `created_at`
- `app.automation_runs`: `automation_id`, `contact_id`, `trigger_type`, `status` (running, waiting, completed, failed, cancelled), `current_step`, `waiting_for`, `cancel_reason`, `error_message`, `started_at`, `ended_at`
- `app.contacts`: `channel_account_id`, `instagram_user_id`, `username`, `email`, `phone`, `is_following_account`, `tags`, `opted_out_at`, `came_in_via`, `deleted_at`
- `app.instagram_outgoing_messages`: `contact_id`, `message_type` (opening_message, public_reply, follow_request, email_question, phone_question, message, broadcast, …), `status` (waiting, sending, sent, unknown, failed, skipped, cancelled, expired), `reason`, `instagram_message_id`
- `app.automations`: `public_id` (`aut_…`), `name`, `trigger_type`, `status`; `app.channel_accounts`: `provider_account_id` (the Instagram account id), `connection_status`

### magnozy-be (normal API, demo team)

| Call | What it does |
|---|---|
| `await t.meepzo.call(method, path, { body, idempotent, token })` | magnozy-be's API with the demo team's login. Returns `{ status, json, text }` |
| `await t.meepzo.token(fresh?)` | the demo team's token |
| `await t.meepzo.channelAccount(fresh?)` | magnozy-be's channel account of this lane (`{ id, connection_status, … }`) |
| `t.meepzo.lib` | every export of `lib/meepzo.js` (`connectAccount`, `disconnectAccount`, `ensureAutomations`, `listAutomations`, `readEntitlements`, `brief`, `reasonOf`, `dataOf`, `stepsFor`, `goLive`, …). They take `env` first: `t.meepzo.lib.readEntitlements(t.env, token)` |
| `t.meepzo.need(name)` | a `lib/meepzo.js` function by name; missing → fail "fake feature missing: lib/meepzo.js name" (e.g. `loginSecondTeam`) |

### Sizes and time limits (bulk cases)

- A bulk case has a small and a big size: `def.small` / `def.big` (bulk-a … bulk-f, read with
  `bulkSize(t)` from bulk-a.js) or `def.options.small` / `def.options.big` (bulk-g … bulk-k, read with
  `sizeOf(t)` from bulk-l.js). Both give small, or **small merged with big** when the batch was started with
  `big: true` (`t.big`; `lib/bulk-time.js` `mergeBig`: big's keys win, a key big sets to `null` is removed,
  `note` / `bigNote` are left out, a speed in big replaces small's speed, `confirm: true` over 500 users or for
  a long run). Both write the size used in the report log. `timeout` (the bulk's step time limit) is what the
  def says.
- magnozy-be's pace (magnozy-be `instagram-sending.constants.ts:19-28`, `instagram-account-settings.serializer.ts`
  `resolveInstagramEffectiveLimits`): one account's opening DMs to commenters (private replies) go one per box
  of 3600 ÷ the account's opening hour limit seconds: the owner's `opening_hour_limit` (1–700) when set, else
  150 an hour for an account connected less than 7 days ago, else 600. 1.5 s is only a floor.
  `readOpeningLimit` reads it (GET channel account → `instagram.settings.effective_limits`);
  `node tools/ensure-limits.mjs` sets every fake account's owner limits to the top (700 / 20000 / 100 / 2000).
- `t.bulk` (and `startOnWorld`) raise the bulk's step `timeout` (never lower it) to cover the opening queue:
  `(longest wait for an opening DM + 60 s) × 1.5` (when the openings come faster than the box the oldest user
  waits for the whole queue: magnozy-be sends the newest comment first; with `big: true`, not a long run, always
  the whole queue: `comment users × box`). The report log says so. A case that waits for opening DMs itself
  (`waitDms(t, users, { slow: true })`, e.g. TB-28's batch) gets the same floor (`slowQueueSec`).
  `t.bulk` also adds the case's **known outage** (`outageSecOf` of the size's `case` options: `outageSec`, else
  `waitSec` with a `problem` such as TB-43's token switch, else `downSec`; partial errors add nothing) and uses a
  **2× load margin** when the batch runs 8+ lanes at once (`t.parallelLanes`; `loadMargin`), so the floor is
  `(wait + 60 s + outage) × 1.5 or 2`. (`startOnWorld` in bulk-l.js still uses the plain 1.5× floor.)
- **Past the step limit while magnozy-be still sends** (`lib/bulk.js` `STEP_EXTEND`, TB-43): magnozy-be sends new
  comments newest-first, so the first commenters of a burst get their DM last. A user past her step `timeout`
  is not failed at once: one shared read-only query per account (every 15 s, only while someone is past the
  limit) asks magnozy_ti whether every lane she waits for (`laneForStep`: opening DM to a comment → slow, public
  reply → reply, other DMs → fast) still has DMs waiting/sending AND sent one in the last 3 min. Yes → she waits
  on, at most 3× the step limit in all. A quiet or empty lane, an unreadable queue (60 s) or the cap → she fails
  as before; the reason says why she did (not) wait longer. The bulk report's `stepExtend` (users, got their step
  after, still failed, longest extra wait, the rule) and each user's `extraWaitMs` say so; `t.bulk` logs it.
- **Progress-based waits** (`lib/bulk-wait.js`, `big: true` only): every internal wait of a bulk case
  (`waitDms`, `waitUser`, `waitDmOn`, `waitRunning`, the contact waits, the "settle" sleeps, case loops such as
  TB-50's) first waits as before. If it is not done then, it waits on **while magnozy-be still makes progress**:
  in the last 5 min (`PROGRESS_QUIET_MS`) this account got webhook events finished, runs started or ended,
  contacts made or DMs sent, or the wait's own count rose, or this account still has events waiting while
  magnozy-be finishes other accounts' events (one intake backlog). Hard limit: the case time limit minus a margin
  (`waitHardEndAt`: 5 %, 3–15 min). Then the check runs exactly as before (never weaker). Before the group L
  checks (`t.bulk`, `scriptedProof`, `startOnWorld`, TB-66–TB-70) `settle` waits the same way until this account
  has no event left received/queued and none of the run users' runs is still `running`; the proof window then
  reaches to that time. The report log and note say when a wait was extended, why, how long it waited, the
  backlog (received / queued of the account and of all accounts) and the progress rate.
- **Case time limit** (case-runner.js `caseTimeout`): `def.timeoutMs` was set for the small size. A bulk case
  gets `max(def.timeoutMs, (need × 1.5 + 10 min))`, need = `max(arrivals (users ÷ speed, or the long-run hours),
  slow-lane openings × box, other DMs × 1.5 s) + the longest tap delay + 60 s` (`lib/bulk-time.js` `needSec`,
  `caseLimitMs`). With `big: true`, `def.bigTimeoutMs` wins when set (scripted cases whose own steps take long:
  TB-24 10 h, TB-26 9 h, TB-46 140 min). `def.timeoutFor(t)` (ms) is the case's own rule (TB-27: the wait
  until 23:50 UTC + its run). The rule used is written in the report log ("Time limit: …").
- TB-26 big: the 8-hour long run. When a finished long run of 8+ hours that started after 20:00 India time
  tonight is in `reports/` (any account; `node tools/soak-tb26.mjs --account <name>` starts one outside a
  batch), or one is running now on another account (the case waits for it), the case checks that report and
  runs the smoke version; else it runs the 8 hours itself. "No steady rise": last-hour median ≤ max(1.5 ×
  first-hour median, first + 25 ms) for the webhook answer time, ≤ 1.5 × for the fake's memory.
- TB-27 big: when 00:00 UTC is less than 7 hours ahead, it waits until 23:50 UTC and runs a slow bulk that goes
  on until 00:10 UTC or later; else it runs the small size and says so.

### Bulk

`await t.bulk(options)` starts a bulk run on this lane's account (the same engine and checks as the Bulk page:
`POST /test/bulk/start?account=…`), waits for it, then adds to this report: the totals, the **5 group L checks**
(read-only SQL), 5 sample users and every failed user with full proof (calls, chat, database rows).
Options are the Bulk page settings: `users`, `keyword`, `per_second` \| `per_minute` \| `per_hour`,
`steps: { reply, opening, follow, email, phone }` (each `on` \| `off` \| `half`), `follows` (`no` \| `yes` \| `half`),
`timeout` (seconds or `'off'`), `tap_delay` (`'5-300'`), `start` (`'comment'` \| `'dm'`), `confirm: true` (over 500
users), plus the new BULK options (see `lib/bulk.js` / the Bulk page). Returns `{ result, reason, checks, bulk }`.
Stop stops the bulk run too.

### `_helpers.js`

`import { … } from './_helpers.js'`:

| Helper | What it does |
|---|---|
| `guideTrip(t, user, { post, text, timeout, stopAfter })` | the whole comment path on the GUIDE post (comment → opening DM → tap → follow request → follow → email → phone → final DM), skipping steps the automation has off; a check per stage. `stopAfter`: `'opening'`, `'follow'`, `'email'`, `'phone'`. Returns `{ ok, stage, calls }` |
| `guideSteps(t)` / `guideAutomation(t)` | which steps "TI comment guide" has on (+ `emailWordings`, `phoneWordings`) / the automation itself |
| `expectQuestionDm(t, dm, wordings, 'email'\|'phone', label)`, `isQuestionDm`, `hasWording`, `QUESTION_RULE` | the email / phone question as magnozy-be sends it: B11 200, the step's wording, **no `quick_replies`** (plain text: magnozy-be `instagram-outgoing-message-compose.util.ts:164-171`) |
| `waitUser(t, user, after, pred, timeout)` | waits until one user's calls (after a call id) match `pred(calls)` |
| `userCalls(t, user, after)` | one user's calls |
| `dmsOf(cs)`, `fromApp(cs, code)`, `isEcho(c)`, `isPrivateReply(c)`, `toRecipientId(c)`, `statuses(cs)`, `failedChecks(cs)` | small filters |
| `noFailedChecks(t, cs, allow?)` | a check that every call passed the fake's own checks |
| `dmWorks(t, label)` | a new user DMs "price" and the price DM must come |
| `reconnectAndProve(t, label)` | connect this account again, make the test automations, prove a DM works |
| `NotPossible`, `FeatureMissing`, `CheckFailed` | the error classes (throwing them = `t.notPossible` etc.) |
| `STEP_TEXT` | the test automation texts ("Sent you a DM!", "I'm following", "Get the guide", …) |

The test automations made by `setup.js` on every connected account: **TI comment guide** (comment "guide" on the
GUIDE post: public reply, opening DM with a button, follow check, email, phone, final DM "Get the guide"),
**TI DM price** (DM keyword "price" → "Price list" link), **TI story sale** (story reply "sale" → "See the sale").
Other automations a case needs: make them with `t.meepzo.call('POST', '/api/v1/app/automations', …)` and
`goLive`, named `TI case <ID> …`, and use them again next time (see `ensureAutomations` in `lib/meepzo.js`).

## 5. Report format

`reports/cases/<CASE-ID>/<YYYY-MM-DD_HH-MM-SS>-<runId>.json`, a copy in `latest.json`, and the history in
`index.json` (newest last, at most 500).

```js
{
  version: 1,
  card: { caseId, title, list, group, runId, lane, account, mode: 'auto'|'manual', runner: 'case-runner'|'run-tests.js'|'by hand'|…,
          command, steps: [text], startedAt, endedAt, parallelLanes, laneRule, batchId },
  result: 'pass'|'fail'|'not_possible'|'not_run',
  reason: 'short simple English (+ "maybe from load" when other lanes ran)',
  checks: [{ expect, got, pass }],
  webhooks: [{ id, at, kind, summary, status /* magnozy-be's answer */, user, failedChecks }],
  metaCalls: [{ id, at, code /* B10, B11, L1 … */, method, path, status, text, user, failedChecks }],
  chat: [{ at, from: 'user'|'app', user, kind, text, buttons?, quickReplies?, status }],
  db: { queries: [{ label, sql, rows } | { label, sql, error }] },
  checkYourself: { sql /* paste into DBeaver on magnozy_ti */, ids: { account, users, … } },
  log: [{ at, text }],
  note?: 'text',
  bulk?: { reportFile, settings, totals, groupL: [{ id: 'TB-66'…'TB-70', title, expect, got, pass, sql }],
           samples: [user proof × 5], failedUsers: [user proof], failedUsersTotal, meepzo },
  file: '<the file name>'
}
```

A user proof: `{ n, username, id, group, status, step, reason, ms, webhooks, metaCalls, chat, db: { events, runs, contacts } }`.

Group L (after every bulk case, read-only): **TB-66** no user has two contacts · **TB-67** one run per user per
automation, none left running · **TB-68** DMs magnozy-be marked sent = DMs the fake received (and each message id
once) · **TB-69** runs = users started, completed ≥ users done, magnozy-be's API count = runs · **TB-70** no webhook
event left in `received` or `queued`.

Functions in `lib/case-report.js`: `startCaseRun(card)`, `finishCaseRun(run, data)`, `saveManualResult(m, { db, env })`,
`readLatest(id)`, `readReport(id, run)`, `history(id, n)`, `allLatest()`, `readOnlySql(sql, params)`,
`bulkToCaseReport(bulkReport, caseId, { db, env })`, `bulkReportToCase(bulkReport, caseId, opts)` (writes it).

## 6. HTTP API (for the Tests page)

| Route | What it does |
|---|---|
| `GET /test/cases` | `{ cases: [{ id, list, group, groupName, title, sign ('rt'\|'done'\|'ready'\|'build'\|'check'), signText, statusText, fields, def, latest }], errors, total, running }` |
| `GET /test/cases/state?since=SEQ` | live progress: `{ running, stopping, lanes: [{ lane, account, caseId, title, progress, step, reserved }], counts: { total, done, left, passed, failed, notPossible, notRun }, current, queue, results: [{ id, result, reason, file, lane }], timeline: [{ seq, lane, account, caseId, id, at, dir, code, method, path, status, summary, user }], lastSeq, note }` (timeline = the last 200 calls of every lane; with `since`, only newer ones) |
| `GET /test/cases/stream` | the same as server-sent events: `state` (no timeline), `call` (one timeline item), `case` (one result), `end` |
| `GET /test/cases/lanes` | the lanes possible now and a note |
| `POST /test/cases/run` | `{ ids: ['TS-1'] }` or `{ group: 'SA' }` or `{ all: true }`; plus `confirm: true` (TB-61–TB-64), `yes: ['restart_test_copy', 'meepzo_flags']`, `big: true` (the big bulk sizes, see "Sizes and time limits"), `max_lanes`. 409 while a batch runs |
| `POST /test/cases/stop` | stops: running cases end as not_run "Stopped by you."; cases not started get no report |
| `GET /test/cases/report?id=&run=` | one report (`run` = run id or file; none = latest) |
| `GET /test/cases/history?id=&n=` | the last n runs (newest first) |
| `GET /test/cases/manual-guide?id=` | the manual steps (from the case file, else from the .md) |
| `POST /test/cases/manual` | `{ id, result, note, steps, startedAt, endedAt?, userIds?, checks?, db? }` → saves a manual report; the calls and chat of that time window on the shown account (or `?account=`) are added, and the standard database proof for `userIds` (or the users of those calls) |

`run-tests.js` also writes a report (runner `run-tests.js`) for TS-1–TS-8, TS-11–TS-13, TS-16–TS-18, TS-28, TS-29, TS-31–TS-33,
TS-51–TS-56 and TS-65. `node tools/coverage.mjs` remakes `COVERAGE.md`.

## 7. Example A: a single case with checks and manual steps

```js
// lib/cases/sc-comments.js
import { dmsOf, noFailedChecks, statuses, waitUser } from './_helpers.js';

export default [
  {
    id: 'TS-23',
    list: 'single',
    group: 'SC',
    title: 'Same user comments twice on one post',
    lane: 'any',
    needs: [],
    expectSteps: 3,
    manual: {
      steps: [
        { text: 'Make a new user (not following).', action: { kind: 'user' }, expect: 'A new user in the list.' },
        { text: 'The user comments "guide" on the GUIDE post.', action: { kind: 'act', body: { type: 'comment', text: 'guide' } }, expect: 'A2 → 200, then one opening DM (B11 private reply).' },
        { text: 'The same user comments "guide" again on the same post.', action: { kind: 'act', body: { type: 'comment', text: 'guide' } }, expect: 'A2 → 200, and no second opening DM in 1 minute.' },
        { text: 'In DBeaver (magnozy_ti), run the "check it yourself" SQL of the report.', expect: 'One automation run for this user.' },
      ],
    },
    async run(t) {
      const post = t.guidePost();
      const u = t.newUser();
      t.step('first comment');
      const since = t.lastCallId();
      const r1 = await t.act('comment', { user: u, post_id: post.id, text: 'guide' });
      t.expect('magnozy-be answered the first comment with 200', r1.status, r1.status === 200);
      const first = await waitUser(t, u, since, (cs) => dmsOf(cs).length, 120_000);
      t.must('The opening DM came', statuses(dmsOf(first)), dmsOf(first).some((c) => c.status === 200));

      t.step('second comment, same post');
      const r2 = await t.act('comment', { user: u, post_id: post.id, text: 'guide' });
      t.expect('magnozy-be answered the second comment with 200', r2.status, r2.status === 200);
      await t.sleep(60_000);
      const all = t.calls({ user: u });
      t.expect('Only one opening DM in all', `${dmsOf(all).length} DMs`, dmsOf(all).length === 1);
      noFailedChecks(t, all);

      t.step('database proof');
      const runs = await t.sql(
        'Runs of this user (expect 1)',
        `SELECT r.public_id, r.status FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id
         JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
         WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
        [t.accountUserId, u.id],
      );
      if (runs) t.expect('One automation run for this user', `${runs.length} runs`, runs.length === 1);
    },
  },
];
```

A case that magnozy-be blocks but whose event can still be proved (from MEEPZO-FACTS):

```js
async run(t) {
  const u = t.newUser();
  const story = t.liveStory() || t.story({ keyword: 'sale' });
  const r = await t.act('story_repost', { user: u, story_id: story.id });
  t.expect('magnozy-be answered 200', r.status, r.status === 200);
  await t.sleep(5000);
  const ev = await t.sql('The event', `SELECT event_kind, status, skip_reason FROM app.instagram_webhook_events
    WHERE instagram_user_id = $1 AND contact_instagram_user_id = $2`, [t.accountUserId, u.id]);
  if (ev) t.expect('Stored as unknown, skipped unsupported', JSON.stringify(ev), ev.some((e) => e.event_kind === 'unknown' && e.skip_reason === 'unsupported'));
  t.notPossible('magnozy-be has no way to start a story_repost automation (no classifier path); the event is stored and skipped.');
},
```

(`t.notPossible` after the checks keeps them in the report; the result is `not_possible`.)

## 8. Example B: a bulk case with `t.bulk`

```js
// lib/cases/b-bulk-comments.js
export default [
  {
    id: 'TB-2',
    list: 'bulk',
    group: 'A',
    title: 'Many users comment on many different posts at once',
    lane: 'bulk',                 // any free lane, one bulk run per account, side by side with other bulk cases
    needs: [],
    timeoutMs: 45 * 60_000,
    manual: {
      steps: [
        { text: 'Open the Bulk page.', action: { kind: 'open', url: '/bulk' }, expect: 'The Bulk page shows the settings.' },
        { text: 'Set 100 users, 2 per second, every step "half", time limit off. Press Start.', expect: 'It makes up to 32 groups, each with its own post and automation.' },
        { text: 'Wait until it ends.', expect: '100 of 100 done, 0 failed.' },
        { text: 'Run the group L checks (the "check it yourself" SQL in the report) in DBeaver on magnozy_ti.', expect: 'TB-66–TB-70 all fine.' },
      ],
    },
    async run(t) {
      t.step('bulk: 100 users, every step half');
      const b = await t.bulk({
        users: 100,
        per_second: 2,
        keyword: 'guide',
        steps: { reply: 'half', opening: 'half', follow: 'half', email: 'off', phone: 'off' },
        follows: 'half',
        timeout: 'off',
      });
      // t.bulk already added: "Every user finished" and the 5 group L checks, plus samples and failed users.
      const groups = b.bulk.totals.groups;
      t.expect('Each group finished its own users (no mix-up)', groups.map((g) => `${g.code}: ${g.done}/${g.done + g.failed + (g.stopped || 0)}`).join(' · '), groups.every((g) => !g.failed));
    },
  },
];
```

For a bulk case that needs a PRO plan (email and phone on): `needs: ['pro_plan']`. For many accounts at once:
`lane: 'alone', needs: ['more_accounts:3']` and start a bulk on each world with `t.worlds`/`t.fakeApi`.

## 9. Checklist for a new case file

1. One file per group, `export default [ … ]`, ids and titles from the .md list.
2. Every case has `manual.steps`. Every automatic case has `run(t)` with at least one `t.expect`.
3. New users only (`t.newUser`): magnozy-be sends one opening DM per person per 24 hours.
4. `lane: 'bulk'` for a bulk run on its own account; `'own-account'` when the case changes the account
   (connect, disconnect, token, app removed); `'alone'` when it touches more than one account or magnozy-be as
   a whole; `exclusive` when two such cases must not overlap.
5. Plans, more accounts, restarts: `needs`, never do them yourself. magnozy-be blockers: `blocked` or `t.notPossible`.
6. Database: only `t.sql` (read-only). magnozy-be: only `t.meepzo.call` (normal routes).
7. Check it: `node --check lib/cases/<file>.js`, then `GET /test/cases` shows no `errors`, then run one case.
