# `_flow.js` — shared helpers for the flow list (S-<GROUP>-<NN>)

`import { … } from './_flow.js';` in your `s-<group>.js`. The export names and signatures stay stable (new ones may be
added). Examples of use: `s-hook.js` (webhook door, log checks, DB-write test) and `s-event.js` (event rows, act + signed
posts). Read CASE-API.md first; this file only lists what `_flow.js` adds.

## Rules that the helpers already follow (keep them in your own code too)

- Unique words: every automation name, keyword, mid, ref code, tag, starter question a case makes must be unique to
  the case run (`uniq`, `uniqWord`, `newMid`, `digitsId`). meepzo-be keeps event keys for ±2 days: a fixed mid such as
  `raw-1` is a REPEAT on the second run (no new row), so the case would read an old row.
- Cleanup: `makeAutomation` deletes what it made when the case ends (`t.onEnd`, always runs). Switches, delivery
  options and the fake clock are reset by the runner.
- Base automations (every lane): "TI comment guide" (comment `guide` on the GUIDE post), "TI DM price" (DM `price`),
  "TI story sale" (story reply `sale`). A DM `hi` / comment `hi` starts nothing. Never change them.
- The test copy runs with `RATE_LIMIT_RELAXED_CAPS=true` (meepzo-be/.env.local): rate caps are 5000/min, not 60 or
  1200. `SCALED_SWEEPS_ENABLED` is off unless the case has `restartMode: 'scaled-sweeps'`.
- `lib/meepzo.js` `UNTESTED_TRIGGERS` is stale. meepzo-be now refuses go-live only for `mention`
  (`APP_UNTESTED_META_TRIGGER_TYPES`, instagram-sending.constants.ts). Use `_flow.js` `UNTESTED_TRIGGERS`.
- meepzo-be's API log: the test copy's stdout goes to `Meepzo/test-run-<date>/logs/test-copy.log` (pino JSON lines,
  prefixed `[api]` / `[worker]`). `logFile()` finds the newest one (or `TI_TEST_COPY_LOG`). The server's request id is
  the answer header `x-request-id`; every webhook log line carries it as `requestId`, and event rows keep it in
  `request_id`. Calls the fake sends (`t.act`) do not keep response headers: take the request id from the event row.
- Event rows: `payload` is emptied when intake processes the event (flag `SCALED_SWEEPS_ENABLED` off). To read a
  payload, the case needs `restartMode: 'api-alone'` (rows stay `received`). Skipped rows never keep a payload.

## 1. Small things

| Export | What | Example |
|---|---|---|
| `MIN`, `HOUR`, `DAY` | ms | `t.sleep(2 * MIN)` |
| `uniq(t, tag?)` | text unique to this run: `shook12-k3f9-1` | `const name = uniq(t, 'auto')` |
| `uniqWord(t, tag?)` | same, letters+digits only (keywords) | `const kw = uniqWord(t)` |
| `newMid(t, tag?)` | unique message id `ti-shook12-k3f9-2-dm` | `dmItem(t, { mid: newMid(t) })` |
| `digitsId(lead?)` | 17-digit id (comment / media ids) | `changeItem('comments', { id: digitsId(), … })` |
| `sha256(text)` / `metaSha(value)` | hex SHA-256; `metaSha` = meepzo-be's `sha256Hex` (string as is, else compact JSON) | `` `change:foo:${metaSha({ a: 1 })}` `` |
| `hmacHex(body, secret, algo?)` | HMAC hex | `hmacHex(raw, t.env.META_APP_SECRET, 'sha1')` |
| `signatureOf(t, body)` | right `X-Hub-Signature-256` for these bytes | `signedPost(t, pretty, { signature: signatureOf(t, compact) })` |
| `ms(v)`, `utcDay(ms)` | SQL time → ms; ms → `YYYY-MM-DD` (UTC) | `utcDay(Date.now() - DAY)` |

## 2. Webhook bodies (what Meta sends)

| Export | What | Example |
|---|---|---|
| `messagingItem(t, { from, to, timestamp, ...rest })` | one `messaging[]` item; `from`/`to` = user row or id (default the account); `null` leaves the key out | `messagingItem(t, { from: u, postback: { title: 'Buy', payload: 'BUY' } })` |
| `dmItem(t, { from, to, mid, text, timestamp, message })` | a DM item (`message.mid` unique by default) | `dmItem(t, { from: u, text: 'hi' })` |
| `changeItem(field, value)` | one `changes[]` item | `changeItem('mentions', { comment_id: digitsId() })` |
| `entryOf(t, { id, time, messaging, changes, ...extra })` | one entry (id default the account, time default now s; `null` = left out) | `entryOf(t, { id: 'abc', messaging: [item] })` |
| `deliveryOf(entries, { object })` | `{ object: 'instagram', entry }` (`object: null` = left out) | `deliveryOf([entryOf(t, { changes })])` |
| `dmDelivery(t, opts)` | one DM delivery → `{ body, mid, item }` | `const d = dmDelivery(t, { from: u }); await signedPost(t, d.body)` |

## 3. Sending to the test copy's webhook door

| Export | What | Example |
|---|---|---|
| `signedPost(t, body, { signature, contentType, headers, label, user, timeoutMs, agent, pauseMs })` | POSTs YOUR exact bytes (object → compact JSON; string/Buffer as is). `signature`: `'good'` (default), `'bad'` (64 zeros), `'none'`, `'upper'`, or any header text. Logged as an A2 call. `agent: false` = a new connection (huge bodies); `pauseMs: 1500` = write 64 KiB, wait for an early answer, then the rest (a body refused at the headers, e.g. 413, would else lose its answer to a TCP reset). Returns `{ status, text, json, headers, requestId, ms, callId, bytes, raw, sentAt, answeredAt }`. Resend the same bytes: `signedPost(t, r.raw)` | `const r = await signedPost(t, body, { signature: 'none', contentType: 'text/plain' })` |
| `expectOk(t, r, label?)` | 3 checks: 200, `text/plain; charset=utf-8`, body `OK` | `expectOk(t, r, 'The signed DM')` |
| `expectRefused(t, r, status, reason?, label?)` | check status + `error.reason` | `expectRefused(t, r, 400, 'invalid_webhook_signature')` |
| `errorFields(r)` | `error.errors[].field` list | `errorFields(r).some((f) => f.includes('hub.challenge'))` |
| `verifyGet(t, params, { label })` | the GET setup check (object params; `undefined` = left out; or a raw query string). Logged as A1 | `await verifyGet(t, { 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken(t), 'hub.challenge': 'abc123' })` |
| `verifyToken(t)` | the right verify token | |
| `rawHttp({ method, url, headers, body, timeoutMs, agent })` | plain node:http call (not logged); for floods | `await rawHttp({ url })` |

## 4. meepzo-be's log (read only)

| Export | What | Example |
|---|---|---|
| `logMark()` | where the log is now (take it BEFORE you send) | `const mark = logMark()` |
| `readLog(mark, { msg, requestId, where })` | lines after the mark (objects) | `readLog(mark, { msg: 'instagram.webhook.entry_stored', where: (o) => o.instagramUserId === t.accountUserId })` |
| `waitLog(t, mark, filter, { timeout, count })` | wait for lines | |
| `expectLog(t, label, mark, filter, { test, timeout, count, none })` | one check on the log (skipped with a note when no log file is found); `none: true` = the line must NOT come | `await expectLog(t, 'API log: unreadable_body', mark, { msg: 'instagram.webhook.unreadable_body', requestId: r.requestId })` |
| `logText(lines)`, `logFile()` | short text of lines; the file | |

## 5. Metrics

| `readMetric(t, name)` | a counter of the test copy's `/metrics` (sum of its series; null if unreadable). Use an `exclusive` key when you check "+1" | `const before = await readMetric(t, 'instagram_webhook_unknown_account_entries_total')` |
|---|---|---|

## 6. Database, read only (meepzo_ti)

| Export | What | Example |
|---|---|---|
| `eventsByKeys(t, keys, { label, until, timeout, account, withPayload })` | event rows of these keys on the lane's account; waits for `until(rows)` first | `await eventsByKeys(t, [\`message:${mid}\`], { until: (r) => r.length > 0 })` |
| `eventsOfUsers(t, users, opts)` | event rows of these people since the case started | |
| `keyRows(t, keys, { label, account })` | `app.instagram_webhook_event_keys` rows (`event_day`) | |
| `countEvents(t, { since, label, account })` | number of event rows of the account | `const n0 = await countEvents(t)` |
| `accountRow(t, { label, account })` | channel account + instagram account stamps (`last_event_received_at`, `messages_webhook_seen_at`, `routing_owned_elsewhere_at`, …) | |
| `pollSql(t, sql, params, until, { timeout, every })` | poll a read-only query (not in the report) | |
| `waitSql(t, label, sql, params, until, opts)` | `pollSql` then `t.sql` (in the report) | |
| `runsOf(t, users, label?)` / `outgoingOf(t, users, label?)` | automation runs / planned messages of these people | `const out = await outgoingOf(t, [u])` |
| `EVENT_COLS` | the event columns these helpers select | |

## 7. Database WRITE — only the 5 approved row-change tests

| `openOwnerSession(t, { label })` / `withOwnerDb(t, fn, opts)` | one pg session as the owner login on meepzo_ti (refuses another database; needs `needs: ['db_row_change']` and the run's yes). Closed at the case end. Save the old value first (read times as `col::text` and write back with `$1::timestamptz`, so nothing is lost to JS Date ms) and put it back in `t.onEnd`; close a session that holds a row lock BEFORE the put-back (see S-HOOK-29) | `const db = await openOwnerSession(t); const old = (await db.query('SELECT …')).rows[0]; t.onEnd(() => db.query('UPDATE … SET x = $1', [old.x]))` |
|---|---|---|

## 8. Redis (read only)

| `redisRead(t, args)` | one read command on the test copy's keys | `await redisRead(t, ['GET', key])` |
|---|---|---|
| `intakeJob(t, group)` | BullMQ's waiting intake job of this account: `{ key, jobId, name }` (group `messages` / `live` / `comments`). Only useful with `restartMode: 'api-alone'` (the worker takes jobs at once) | `const j = await intakeJob(t, 'messages')` |

## 9. Automations (meepzo-be's normal routes)

| Export | What | Example |
|---|---|---|
| `TRIGGERS` | every trigger_type: `{ label, act (the t.act type that starts it), scopes, needs, keywords }` | `TRIGGERS.ref_link.act === 'ref_open'` |
| `UNTESTED_TRIGGERS` | go-live refused (`['mention']`) | |
| `FLOW_TEXT` | default texts the helpers put in steps | `t.waitChat(u, FLOW_TEXT.hello)` |
| `stepsOf(spec)` | meepzo-be `steps`. `hello: true \| { text, button, buttons, wait, nudge }`, `follow: true \| { text, profile, following }`, `email` / `phone: true \| [wordings]`, `message: 'text'` (one final DM with a link button; `link: false` = no button) or `messages: ['text' \| { kind, … }]`, `tags: ['a']` | `stepsOf({ hello: true, follow: true, message: 'Here!' })` |
| `automationBody(t, spec)` | the POST body (see `makeAutomation`) | |
| `makeAutomation(t, spec)` | creates + goes live (+ deletes at the end). spec: `trigger` (default comment), `label`, `keywords` (default one unique word; `[]` = any), `match`, `post` (row / id / `'guide'`), `scope`, `story`, `startsAt`/`endsAt`, `activeStartsAt`/`activeEndsAt`, `publicReply` (true / lines), `likePerson`, `hide`, `replyHourLimit`, `mentionReply`, `alsoStartFrom`, `ref`, `starters`, `adId`, `tag`, `mentionSources`, `defaultMode`, step parts (`hello`, `follow`, `email`, `phone`, `message`, `messages`, `tags`, `link`) or `steps`, `fields` (raw extra fields), `live: false`, `cleanup: 'delete' \| 'pause' \| false`, `allowFail: true` (return `{ ok:false, created, goLive }` instead of failing). Returns `{ ok, id, name, keywords, body, automation, created, live, goLive }` | `const a = await makeAutomation(t, { trigger: 'dm_keyword', hello: true, message: 'Here!' })` then `await t.act('dm', { user: u, text: a.keywords[0] })` |
| (checked 14 Dec) | `automationBody` was created (POST 200) for all 16 triggers; go-live 200 for comment (all asks + public reply + tags), live_comment, ad_comment, story_reply, dm_keyword (text + quick_replies), shared_post, ref_link, tag_added, tag_removed. Go-live NOT tried for story_mention, story_repost, first_message, starter_question, default_reply, ad_message (they catch every event of that kind on a lane): check your first run of those | |
| `goLive(t, id)` / `stopAutomation(t, id, 'delete' \| 'pause')` | go-live with the 10 s cooldown retried; delete or pause (never throws) | |
| `settingsOf(t, a)` / `useSettings(t, autos, note?)` | the `t.settings` line of what the automation really has on | `useSettings(t, a)` |
| `baseSettings(t, 'guide' \| 'price' \| 'sale', note?)` | `t.settings` for a base automation (guide: read from meepzo-be) | `await baseSettings(t, 'price')` |
| `onEnd(t, fn)` | cleanup that always runs | |

## 10. Fake helpers

| Export | What | Example |
|---|---|---|
| `callById(t, id)` | one call row of the lane | |
| `responseOf(call)` | `{ status, contentType, body }` of a logged call | |
| `actCall(t, r)` | the webhook call of a `t.act` result + its answer | `actCall(t, r).body` |
| `expectActOk(t, r, label?)` | the 3 OK checks on a `t.act` webhook | `expectActOk(t, await t.act('dm', { user: u, text: 'hi' }))` |
| `requestBodyOf(call)` | the JSON body the fake sent in a logged call | `requestBodyOf(actCall(t, r).call).entry[0].messaging[0].timestamp` |
| `startLive(t, title?)` | starts a Live (ended at the case end) | |
| `newAd(t, post?)` | makes an ad (for `ad_comment` / `ad_dm`) | |
| `appDmTo(t, user, { text })` | makes the app DM this user (she DMs `price`; "TI DM price" answers). Returns `{ message }` (the fake row; `message.id` = Meta's mid) | `const { message } = await appDmTo(t, u)` then `t.act('react', { user: u })` |
| `userInWorld(world, username)` | a user in ANOTHER fake account (two-account cases) | `userInWorld(t.worlds.allWorlds()[1], 'b_user')` |

## Patterns that worked (HOOK / EVENT)

- meepzo-be saves the rows BEFORE it answers 200, so right after a `200 OK` the rows are there (no long wait);
  `eventsByKeys(…, { until })` still waits a few seconds to be safe.
- A signed DM for ANOTHER account: `entryOf(t, { id: B, messaging: [dmItem(t, { from: userInWorld(world, name), to: B })] })`.
- The item the fake really sent (to build an expected key from its timestamp): `requestBodyOf(actCall(t, r).call).entry[0].messaging[0]`.
- The request id of a `t.act` delivery: the event row's `request_id` (then `expectLog(…, { requestId })`).
- Reading the waiting intake job (`intakeJob`) or a row's `payload` needs `restartMode: 'api-alone'`.
- Cases that change an account (disconnect, hand-off) use `lane: 'own-account'`; flood / rate-limit / several-account
  cases use `lane: 'alone'`; "metric +1" cases share an `exclusive` key.

## 11. Results

| Export | What | Example |
|---|---|---|
| `evText(rows)` | short text of event rows for a `got` | |
| `expectFields(t, label, row, want)` | one check that a row has these values (`null` = NULL, function = test) | `expectFields(t, 'The row', rows[0], { event_kind: 'message', skip_reason: null })` |
| `notPossibleIfPassed(t, reason)` | ends `not_possible` with this reason when every check so far passed (a failed check keeps the fail). For a case that covers part of the steps and needs the user's yes for the rest | `notPossibleIfPassed(t, 'Needs your yes: database change (…)')` |
