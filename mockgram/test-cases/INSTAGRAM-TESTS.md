# Magnozy — Instagram tests for Mockgram

Mockgram is our fake Instagram. Every test below checks how Magnozy works with Instagram. The list by category, the "what changed → which tests to run" map and the run order are in **INSTAGRAM-TESTS-INDEX.md**.

## Contents

- [0. Connect and stay connected (21)](#0-connect-and-stay-connected-21)
- [1. Instagram sends to us (49)](#1-instagram-sends-to-us-49)
- [2. We send to Instagram (42)](#2-we-send-to-instagram-42)
- [3. Instagram answers us (75)](#3-instagram-answers-us-75)
- [4. We read from Instagram (31)](#4-we-read-from-instagram-31)

## How to read a test

| Part | Meaning |
|---|---|
| **Mockgram** | `Ready` (switch or action in brackets) · `Needs change: …` Mockgram must learn this first |
| **Result** | ⬜ not run · ✅ pass · ❌ fail · ⚠️ check |
| **Before you start** | `Own account` · `Runs alone` · `Time jump (ask first)` · `Row change (ask first)` · `Restart mode: … (ask first)` |
| **Note** | Something to do or know so the test reads right |
| **Check** | An open point: confirm it while running |
| **Real Instagram check needed** | Mockgram plays a guess here: confirm once on a real account |
| **Setup "as S-XXX-NN"** | Copy that test's setup (not a run order) |

## Shared setup (every test uses this)

| What | Value |
|---|---|
| Start Mockgram | `pnpm mockgram:start` (repo root) → wait for **READY**. Only when someone asks for a test run |
| Ports | In `mockgram/setup/kit.env` (or `pnpm mockgram:status`): `FAKE_PORT` (Mockgram, normally 4010), `API_PORT` (app, normally 3100). A busy port moves up by 20 |
| `{MOCKGRAM}` | `http://localhost:$FAKE_PORT` |
| `{API}` | `http://localhost:$API_PORT` |
| Sign in | `POST {API}/api/v1/auth/email/send-code {"email":"demo@example.com"}` → test mode returns `debug_verification_code` → `POST {API}/api/v1/auth/email/login` with email + code → send `Authorization: Bearer <token>` on every app call. The kit helper `loginDemo()` in `mockgram/lib/magnozy.js` does this and switches to the demo team. |
| Database | the COPY database `magnozy_ti` in Mockgram's own Postgres box `mockgram-postgres` (never your own database) |
| Account | `@fake.test.shop` is connected; base automations `TI comment guide`, `TI DM price`, `TI story sale` are made (setup does this at start) |
| Mockgram call log | `GET {MOCKGRAM}/test/calls` (add `?user=<id>` for one person) |
| Record results | `node mockgram/tools/record-result.mjs start "<title>"`, then per test `begin <ID>` … `done <ID> pass\|fail --checks '<JSON>'`, then `end`, `node mockgram/report/build.mjs` (report page) — see `mockgram/report/README.md` |
| Graph short names | B1 token exchange · B2 `/me` · B3 shared accounts · B4/B5/B14 webhooks on/off/read · B6 permissions · B7 posts · B8 stories · B9 one post · B10 profile + follow · B11 send DM · B12 public reply · B13 account · B15 starter questions · B16 chats · B17 Live · B18 comments · B19 one comment · B20 hide · B21 upload · B22–B24 ads · B25 mentions · B26 comment replies · L1 Meta login page |

---

## 0. Connect and stay connected (21)

Meta login, token, webhook subscription, message access.

### S-CONN-01 · Connect one account (happy path)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Needs change: answer the business-name read (`GET /{business_id}?fields=name`); `B3` should also send `name` and `followers_count` | ⬜ not run |

**In short**
- **Given** a Mockgram account that is not connected in any team
- **When** the team connects it through Meta's login and picks it
- **Then** every Meta call has the right shape, the account is `connected`, webhooks are on and message access is `on`

**Why it matters:** connecting is the first thing every customer does. If one call has the wrong shape, real Meta refuses it and nobody can use Magnozy.

**Before you start:** shared setup. `GET {MOCKGRAM}/test/state` shows `connected` false for the account. No starter-questions automation is live. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {API}/api/v1/app/social/channel-connections/meta/start` (no body) | 200. `data.login_url` starts with `https://www.facebook.com/dialog/oauth?` and has `client_id`, `config_id`, `redirect_uri` = `http://localhost:5173/callback/meta`, `response_type=code`, `prompt=login` and a 43-character `state` → `<state>`. `data.state_expires_at` is set |
| 2 | `POST {MOCKGRAM}/test/connect-code {"login_url":"<login_url>"}` | 200. `code` ends with `#_` → `<code>`. Call log: `L1` 302, all checks ok |
| 3 | `POST {API}/api/v1/app/social/channel-connections/meta/callback {"code":"<code>","state":"<state>"}` + `X-Idempotency-Key: channel-connect:<state>` | 200. `outcome` `connected`, `is_reconnect` false. `channel_connection.id` → `<conn id>`. `accounts[0]`: `provider_account_id` = Mockgram `user_id` (→ `<ig id>`), same `username`, `state` `free` |
| 4 | `GET {MOCKGRAM}/test/calls` | In this order: `B1` (code sent without `#_`) → `B2` `/me` asking `client_business_id` → business-name read `GET /<business id>?fields=name` → `B3` asking `id,username,name,followers_count` with `limit=100` → `B6` |
| 5 | `POST {API}/api/v1/app/social/channel-connections/<conn id>/accounts {"channel":"instagram","provider_account_ids":["<ig id>"]}` + `X-Idempotency-Key: conn-01-pick` | 200. `results[0].result` `connected`. `results[0].channel_account.id` → `<acct id>` |
| 6 | Wait 10 s. `GET {MOCKGRAM}/test/calls` | After step 4, in this order: `B3` again, `B13` for `<ig id>`, `B4` with the 8 core fields (`comments`, `live_comments`, `messages`, `messaging_postbacks`, `messaging_referral`, `message_reactions`, `messaging_seen`, `mentions`), `B4` with the 8 + `message_edit`, `B16` `conversations?platform=instagram&limit=1&fields=id`. No `B15` (no starter automation). No `story_insights` (no `instagram_manage_insights`) |
| 7 | `GET {MOCKGRAM}/test/state` | `webhooks_on` true. `subscribed_fields` = the 8 core fields + `message_edit` |
| 8 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | `connection_status` `connected`. `instagram.instagram_user_id` `<ig id>`. `instagram.is_webhook_subscribed` true. `instagram.message_access.status` `on` |
| 9 | Look at every call of steps 4 and 6 | Path starts with `/v27.0/`. Every call with a token has `Authorization: Bearer` and `appsecret_proof`. All Mockgram checks ok (except the business-name read, see Check) |

**Pass when:** all 9 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** today Mockgram logs the business-name read as `B9` and answers 400 code 100 subcode 33. The app reads it best effort, so connect still works, but `channel_connection.business_name` stays null. Today `accounts[0].name` and `accounts[0].followers_count` are null, because Mockgram's `B3` sends only `id` and `username`.

**Code:** `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CONN-02 · A needed permission is missing

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready (`scopes_missing`) | ⬜ not run |

**In short**
- **Given** a Mockgram account that is not connected in any team
- **When** on Meta's login the person unticks "manage comments" (`instagram_manage_comments` declined)
- **Then** the callback answers 422 with the missing permission, and nothing is saved or subscribed

**Why it matters:** real people untick permissions. Without this one, comment automations can't work, so the app must refuse clearly, not half-connect.

**Before you start:** shared setup. `GET {MOCKGRAM}/test/state` shows `connected` false. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"scopes_missing"}` | 200 |
| 2 | S-CONN-01 step 1 | 200 → `<login_url>`, `<state>` |
| 3 | S-CONN-01 step 2 | 200 → `<code>` |
| 4 | S-CONN-01 step 3 | 422 `provider_permissions_missing`. `error.missing_permissions` = `["instagram_manage_comments"]` |
| 5 | `GET {MOCKGRAM}/test/calls` | `B6` answer lists `instagram_manage_comments` with `status` `declined`, the others `granted`. No `B4` after it |
| 6 | `GET {API}/api/v1/app/social/channel-connections` | No connection with the `client_business_id` of the step-5 `B2` answer |
| 7 | `GET {MOCKGRAM}/test/state` | `webhooks_on` false |

**Pass when:** all 7 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection.service.ts`

### S-CONN-03 · Only optional permissions missing

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Needs change: `B6` list should include `instagram_manage_insights` and `pages_read_engagement`, and a switch to decline one optional permission (`ads_read`, `instagram_manage_insights`, `pages_read_engagement`) | ⬜ not run |

**In short**
- **Given** a login that grants the 3 needed permissions but not the optional ones
- **When** the team connects and picks the account
- **Then** connect works; insights, ads and collaborators stay off; `story_insights` is not subscribed

**Why it matters:** Meta lets people untick optional permissions. If we demand them, connect fails. If we ignore them, Meta refuses our calls later.

**Before you start:** shared setup. `GET {MOCKGRAM}/test/state` shows `connected` false. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | S-CONN-01 steps 1–5 | 200 each. `outcome` `connected`. → `<conn id>`, `<acct id>` |
| 2 | `GET {MOCKGRAM}/test/calls` | `B6` answer has no `instagram_manage_insights` and no `pages_read_engagement`. No `B4` has `story_insights` |
| 3 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` `connected`. `scopes` has `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`, and no `instagram_manage_insights`. `has_collaborators_access` false. `has_ads_access` true (Mockgram grants `ads_read` today) |
| 4 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>/capabilities` | Feature `insights`: `is_allowed` false, `reason` `permission_not_granted`, `permission` `instagram_manage_insights`, `fix` `reconnect` |
| 5 | Needs change: reconnect (S-CONN-08 steps 4–6) with `ads_read` declined. `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `has_ads_access` false |
| 6 | Needs change: `GET {API}/api/v1/app/social/channel-connections/<conn id>/ad-accounts` | 200. `meta.ad_access` `missing`. No `B22` in `GET {MOCKGRAM}/test/calls` |
| 7 | Needs change: reconnect with `instagram_manage_insights` and `pages_read_engagement` granted. Wait for the next 10-minute subscription check (up to 11 min). `GET {MOCKGRAM}/test/calls` | A `B4` with the 8 core fields + `message_edit` + `story_insights` |
| 8 | Needs change: repeat steps 3 and 4 | `has_collaborators_access` true. `insights` is no longer refused with `permission_not_granted` |

**Pass when:** all 8 checks hold (steps 1–4 can run today). **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.service.ts`, `channel-connection/channel-connection.serializer.ts`, `channel-account/channel-account-capabilities.constants.ts`

### S-CONN-04 · Person cancels the Meta login

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready | ⬜ not run |

**In short**
- **Given** the team started a connect
- **When** the person cancels on Meta's page, and Meta sends back `error=access_denied` and `error_reason=user_denied` instead of a code
- **Then** the answer is `cancelled`, no call goes to Meta, nothing is saved, and the state can't be used again

**Why it matters:** many people close Meta's login. The app must take Meta's cancel reply calmly, not crash or call Meta without a code.

**Before you start:** shared setup. This plays Meta's cancel reply by hand; Mockgram only shows that no call came.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {API}/api/v1/app/social/channel-connections/meta/start` | 200 → `<state>` |
| 2 | `GET {MOCKGRAM}/test/calls` | Note the newest call `id` → `<last>` |
| 3 | `POST {API}/api/v1/app/social/channel-connections/meta/callback {"state":"<state>","error":"access_denied","error_reason":"user_denied"}` + `X-Idempotency-Key: channel-connect:<state>` | 200. `data.outcome` `cancelled`. `meta.error_reason` `user_denied` |
| 4 | `GET {MOCKGRAM}/test/calls?since=<last>` | No `B1` (no Meta call) |
| 5 | `POST {API}/api/v1/app/social/channel-connections/meta/callback {"code":"AQBtest","state":"<state>"}` + `X-Idempotency-Key: conn-04-again` | 400 `channel_connect_state_invalid` (the state is spent) |
| 6 | Step 1 again → `<state 2>`. Then callback `{"state":"<state 2>","error":"access_denied"}` + `X-Idempotency-Key: channel-connect:<state 2>` | 200. `data.outcome` `cancelled`. `meta.error_reason` `access_denied` (no `error_reason` sent) |
| 7 | `GET {API}/api/v1/app/social/channel-connections` | No new connection |

**Pass when:** all 7 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection.controller.ts`, `channel-connection/channel-connection.dto.ts`

### S-CONN-06 · Many shared accounts (paging of 100)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Needs change: one login shares 101+ accounts in `B3` (today `B3` lists only the logged-in account) | ⬜ not run |

**In short**
- **Given** one Meta login shares 101 Instagram accounts
- **When** the team connects
- **Then** the app reads both pages of `B3` (100 + 1) and lists all 101

**Why it matters:** agencies share many accounts. If we read only the first page, account 101 and later can never be connected.

**Before you start:** shared setup. Own account. Mockgram change done: the login shares 101 accounts.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | S-CONN-01 steps 1–3 | 200. `accounts` has 101 items, each `state` `free`, no id twice |
| 2 | `GET {MOCKGRAM}/test/calls` | Two `B3`: the first with `limit=100`, the second with `after=<cursor from page 1>`. Then `B6` |
| 3 | `GET {API}/api/v1/app/social/channel-connections/<conn id>/shared-assets` | 101 items. `meta.is_complete` true |
| 4 | Pick account number 101 (S-CONN-01 step 5, key `conn-06-pick`) | `results[0].result` `connected` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CONN-07 · Connect with the page login

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Needs change: `L1` should accept the page config id (today it accepts only `META_CONFIG_ID`); a start mode that gives the test copy `META_PAGE_CONFIG_ID` | ⬜ not run |

**In short**
- **Given** the test copy has a second login config for the Facebook Page login (`META_PAGE_CONFIG_ID`)
- **When** the team starts connect with `with_page: true`
- **Then** the login link uses the page config, and connect works

**Why it matters:** some accounts get message webhooks only when connected through a Facebook Page. The page login must send Meta the right config, or Meta shows the wrong login.

**Before you start:** shared setup. Own account. Restart mode: a mode that sets `META_PAGE_CONFIG_ID` (does not exist yet) (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Today (kit leaves `META_PAGE_CONFIG_ID` empty): `GET {API}/api/v1/app/social/channel-connections/meta/connect-options` | `is_page_login_offered` false |
| 2 | Today: `POST {API}/api/v1/app/social/channel-connections/meta/start {"with_page":true}` | 400 `instagram_page_login_not_configured` |
| 3 | Needs change: restart with `META_PAGE_CONFIG_ID` set. Step 1 again | `is_page_login_offered` true |
| 4 | Step 2 again | 200. `login_url` has `config_id` = the page config id (not `META_CONFIG_ID`) and `prompt=login` → `<state>` |
| 5 | `POST {MOCKGRAM}/test/connect-code {"login_url":"<login_url>"}` | 200 → `<code>`. `L1` all checks ok |
| 6 | Callback (S-CONN-01 step 3) | 200. `outcome` `connected` → `<conn id>` |
| 7 | In `magnozy_ti`: `SELECT config_id FROM app.channel_connections WHERE public_id = '<conn id>'` | The page config id |
| 8 | `POST {API}/api/v1/app/social/channel-connections/<conn id>/reconnect {"with_page":true}` | 200. `login_url` has the page config id |

**Pass when:** all 8 checks hold (steps 1–2 can run today). **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection-meta/meta-login.ts`, `channel-connection/channel-connection.service.ts`

### S-CONN-08 · Reconnect after the token died

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready (`token_dead`) | ⬜ not run |

**In short**
- **Given** a connected account whose token Meta kills (code 190)
- **When** the team reconnects through Meta's login
- **Then** the answer is `reconnected`, the account is `connected` again, webhooks are set again, and reads work with the new token

**Why it matters:** tokens die when the person changes the password or removes the app. Reconnect is the only fix; if it fails, the customer is stuck.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`, `<acct id>`, `<ig id>`. No message-access check in the last 60 s.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"token_dead","target":"B16","times":1}` | 200 |
| 2 | `POST {API}/api/v1/app/social/instagram/accounts/<acct id>/message-access-checks` | 409 `instagram_not_connected`. Mockgram: `B16` answered 400 code 190 |
| 3 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` `error`. `last_check_error` `auth (code 190, HTTP 400)`. `channel_accounts[0].connection_status` `error` |
| 4 | `POST {API}/api/v1/app/social/channel-connections/<conn id>/reconnect` | 200. New `login_url` → new `<state>` |
| 5 | `POST {MOCKGRAM}/test/connect-code {"login_url":"<login_url>"}` | 200 → `<code>` |
| 6 | `POST {API}/api/v1/app/social/channel-connections/meta/callback {"code":"<code>","state":"<state>"}` + `X-Idempotency-Key: channel-connect:<state>` | 200. `outcome` `reconnected`. `is_reconnect` true. `reconnected_account_ids` has `<acct id>`. `channel_connection.status` `connected` |
| 7 | Wait 10 s. `GET {MOCKGRAM}/test/calls` | New `L1`, `B1`, `B2`, `B3`, `B6`, then `B4` (8 core fields), `B4` (+ `message_edit`), `B16`. All checks ok |
| 8 | Wait 60 s. Step 2 again | 200. `status` `on`. `is_from_meta` true |
| 9 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | `connection_status` `connected`. `instagram.is_webhook_subscribed` true |

**Pass when:** all 9 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection.service.ts`, `instagram-account/instagram-account-message-access.service.ts`

### S-CONN-09 · Disconnect one account

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready | ⬜ not run |

**In short**
- **Given** a connected account, the only one on its connection
- **When** the team disconnects it
- **Then** Instagram gets the starter-questions removal (`B15` DELETE) and the webhooks-off call (`B5`); adding the account back turns webhooks on again

**Why it matters:** after disconnect, Instagram must stop sending us that account's events, and our starter questions must not stay on the profile. Adding it back must work.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`, `<acct id>`, `<ig id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `DELETE {API}/api/v1/app/social/channel-accounts/<acct id>` | 204 |
| 2 | `GET {MOCKGRAM}/test/calls` | `B15` DELETE with `platform=instagram` and `fields` `["ice_breakers"]`, then `B5` DELETE `/<ig id>/subscribed_apps`. All checks ok |
| 3 | `GET {MOCKGRAM}/test/state` | `webhooks_on` false. `subscribed_fields` empty. `ice_breakers` null |
| 4 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | 404 `channel_account_not_found` |
| 5 | `POST {MOCKGRAM}/test/users` → `<her id>`. Then `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | `sent` false. `why` `webhooks are off (connect first)` |
| 6 | `GET {API}/api/v1/app/social/channel-connections?include_revoked=true` | `<conn id>` has `status` `revoked` (its last account left) |
| 7 | Add it back: S-CONN-01 steps 1–3 | 200. `outcome` `connected`. `is_reconnect` false. `accounts[0].state` `free` |
| 8 | Pick: S-CONN-01 step 5 with key `conn-09-pick` | `results[0].result` `connected` |
| 9 | Wait 10 s. `GET {MOCKGRAM}/test/state` | `webhooks_on` true. `subscribed_fields` = the 8 core fields + `message_edit` |

**Pass when:** all 9 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-account/channel-account.routes.ts`, `channel-account/channel-account.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CONN-10 · Disconnect the whole business

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready | ⬜ not run |

**In short**
- **Given** a connected business with its account
- **When** the team disconnects the whole business
- **Then** Instagram gets one `B5` per account (webhooks off), and the connection is `revoked`

**Why it matters:** if one account is missed, Instagram keeps sending us events for a business the customer removed.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`, `<acct id>`, `<ig id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `DELETE {API}/api/v1/app/social/channel-connections/<conn id>` | 204 |
| 2 | `GET {MOCKGRAM}/test/calls` | One `B5` DELETE `/<ig id>/subscribed_apps` per account of the connection. No `B15`. All checks ok |
| 3 | `GET {MOCKGRAM}/test/state` | `webhooks_on` false. `subscribed_fields` empty |
| 4 | `GET {API}/api/v1/app/social/channel-connections?include_revoked=true` | `<conn id>`: `status` `revoked`, `disconnected_at` set |
| 5 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | 404 `channel_account_not_found` |
| 6 | `POST {MOCKGRAM}/test/users` → `<her id>`. `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | `sent` false. `why` `webhooks are off (connect first)` |
| 7 | Step 1 again | 404 `channel_connection_not_found` |
| 8 | Connect again: S-CONN-01 steps 1–6 | `outcome` `connected`, `is_reconnect` false. `GET {MOCKGRAM}/test/state` → `webhooks_on` true |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection.service.ts`, `channel-account/channel-account.service.ts`

### S-CONN-11 · Meta "remove app" (deauthorize)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Needs change: answer `GET /debug_token` (app token in the `Authorization` header, no `appsecret_proof`); sign the Meta person id, not the Instagram id; a start mode with `META_CALLBACK_VERIFY_ENABLED=false` | ⬜ not run |

**In short**
- **Given** a connected account, with the token check on (kit default `META_CALLBACK_VERIFY_ENABLED=true`)
- **When** the owner removes our app, and Meta posts a signed `signed_request` to our deauthorize route
- **Then** we answer 200 at once, revoke nothing yet, ask Meta (`debug_token`) within a minute, and revoke only when Meta says the token is invalid

**Why it matters:** Meta sends this when the owner removes our app. An old or doubtful request must not cut off a working account, and a real one must stop us using a dead token.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`, `<acct id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/owner {"type":"remove"}` | 200. Call log `A3` to `/api/v1/app/social/channel-connections/meta/deauthorize`, form field `signed_request`, answer 200 `{"data":null,…}`, all checks ok |
| 2 | `GET {MOCKGRAM}/test/state` | `app_removed` true. `webhooks_on` false (Mockgram plays Meta: the token ended) |
| 3 | In `magnozy_ti`: `SELECT ck.reason, ck.result FROM app.channel_connection_checks ck JOIN app.channel_connections cc ON cc.id = ck.channel_connection_id WHERE cc.public_id = '<conn id>' ORDER BY ck.requested_at DESC LIMIT 1` | `deauthorize`, `pending` |
| 4 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` still `connected` (nothing revoked before Meta answers) |
| 5 | Wait 2 min. `GET {MOCKGRAM}/test/calls` | One `GET /v27.0/debug_token?input_token=…` with `Authorization: Bearer <app id>\|<app secret>` |
| 6 | Needs change: Mockgram answers it `{"data":{"is_valid":false}}`. Step 3 SQL again, with `ck.checked_at` | `result` `invalid`, `checked_at` set |
| 7 | Needs change: `GET {API}/api/v1/app/social/channel-connections?include_revoked=true` | `<conn id>` `status` `revoked`. `GET …/channel-accounts/<acct id>` → 404 |
| 8 | `POST {MOCKGRAM}/test/owner {"type":"remove","repeat":true}` | 200 again (Meta may send the same request twice). `A3` checks ok |
| 9 | Needs change: restart with `META_CALLBACK_VERIFY_ENABLED=false` (ask first). Connect again, then step 1 | 200. Connection `revoked` at once. No `debug_token` and no `B5` in `GET {MOCKGRAM}/test/calls` |

**Pass when:** all 9 checks hold (steps 1–5 and 8 can run today). **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** today Mockgram logs `debug_token` as `B9` and answers 400 code 100 (no `appsecret_proof`), so the check ends `failed` and nothing is revoked. Today Mockgram signs the Instagram id as the payload `user_id`; real Meta signs the person's id (the `id` in the `B2` `/me` answer). The app looks for the person first, then the account id, then the business id, so today it matches by account id. A "token still valid" case (`valid`, connection stays) also needs a way to send the remove request without ending the token. After the test: connect again (S-CONN-01 steps 1–6, or S-CONN-08 steps 4–7 when the connection is not `revoked`).

**Code:** `channel-connection/channel-connection-meta-callback.routes.ts`, `channel-connection/channel-connection-meta-callback.service.ts`, `channel-connection/workers/channel-connection-token-check.processor.ts`

### S-CONN-12 · Meta "delete my data"

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Needs change: answer `GET /debug_token`; a start mode with `META_CALLBACK_VERIFY_ENABLED=false` | ⬜ not run |

**In short**
- **Given** a connected account, with the token check on (kit default)
- **When** Meta posts a signed data-deletion request
- **Then** we answer Meta's own shape (status link + confirmation code), the same code for the same request, and revoke only when Meta says the token is invalid

**Why it matters:** Meta requires this answer for app review. A wrong shape fails review; a fake request must not erase a working account.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/owner {"type":"delete"}` | 200. Call log `A4` to `/api/v1/app/social/channel-connections/meta/data-deletion`. Answer (not inside `data`): `{"url":"http://localhost:5173/instagram/data-deletion?code=<c>","confirmation_code":"<c>"}`. `<c>` is 21 characters, only `0-9` and `a-z`. All checks ok |
| 2 | `POST {MOCKGRAM}/test/owner {"type":"delete","repeat":true}` | 200. Same `confirmation_code` `<c>` |
| 3 | SQL of S-CONN-11 step 3 | `data_deletion`, `pending` |
| 4 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` still `connected` |
| 5 | Wait 2 min. `GET {MOCKGRAM}/test/calls` | One `GET /v27.0/debug_token?input_token=…` |
| 6 | Needs change: Mockgram answers `{"data":{"is_valid":false}}`. Step 3 SQL again | `result` `invalid`. Connection `revoked` (`GET …/channel-connections?include_revoked=true`) |
| 7 | Needs change: restart with `META_CALLBACK_VERIFY_ENABLED=false` (ask first). Connect again, then step 1 | 200, same answer shape. Connection `revoked` at once. No `debug_token` call |

**Pass when:** all 7 checks hold (steps 1–5 can run today). **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** today Mockgram logs `debug_token` as `B9` and answers 400 code 100, so the check ends `failed` and nothing is revoked. After the test: connect again (S-CONN-01 steps 1–6, or S-CONN-08 steps 4–7 when the connection is not `revoked`).

**Code:** `channel-connection/channel-connection-meta-callback.routes.ts`, `channel-connection/channel-connection-meta-callback.service.ts`, `channel-connection/channel-connection-meta-callback.serializer.ts`

### S-CONN-13 · Fake or broken `signed_request`

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready | ⬜ not run |

**In short**
- **Given** our Meta callback routes are open to anyone
- **When** a request comes with a wrong signature, no field, a doubled field, a wrong body type or a huge body
- **Then** it is refused (400, 413 or 415) and nothing changes

**Why it matters:** these routes are public. If a fake request is accepted, anyone could cut off a customer's account.

**Before you start:** shared setup. Send each request by hand (for example with curl), with `Content-Type: application/x-www-form-urlencoded` unless the step says else. `<D>` = `{API}/api/v1/app/social/channel-connections/meta/deauthorize`, `<X>` = `{API}/api/v1/app/social/channel-connections/meta/data-deletion`. A real signed value: open an earlier `A3` call in `GET {MOCKGRAM}/test/calls` (for example from S-CONN-11); its `request` shows `signed_request=<sig>.<payload>` → `<real>`. Never send `<real>` alone. If there is no `A3` call, skip steps 6–7.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | In `magnozy_ti`: `SELECT now()` | → `<t0>` |
| 2 | `POST <D>` body `signed_request=AAAA.eyJhbGdvcml0aG0iOiJITUFDLVNIQTI1NiIsInVzZXJfaWQiOiIxIn0` | 400 `instagram_signed_request_invalid` |
| 3 | `POST <X>` same body | 400 `instagram_signed_request_invalid` |
| 4 | `POST <D>` body `foo=bar` | 400 `instagram_signed_request_invalid` |
| 5 | `POST <X>` body `foo=bar` | 400 `instagram_signed_request_invalid` |
| 6 | `POST <D>` body `signed_request=<real>&signed_request=<real>` | 400 `instagram_signed_request_invalid` (doubled) |
| 7 | `POST <D>` body `signed%5Frequest=<real>` | 400 `instagram_signed_request_invalid` (an escaped name is another field) |
| 8 | `POST <D>` body `{"signed_request":"AAAA.eyJhbGdvcml0aG0iOiJITUFDLVNIQTI1NiIsInVzZXJfaWQiOiIxIn0"}` with `Content-Type: application/json` | 415 |
| 9 | `POST <D>` body `signed_request=` followed by 17,000 × `a` | 413 |
| 10 | In `magnozy_ti`: `SELECT count(*) FROM app.channel_connection_checks WHERE requested_at > '<t0>'` | 0. No connection changed status |

**Pass when:** all 10 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta-callback-ingress.plugin.ts`, `channel-connection/channel-connection-meta/meta-signature.ts`, `channel-connection/channel-connection-meta-callback.routes.ts`

### S-SUB-01 · Subscription lost

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready (`custom` on `B14`) | ⬜ not run |

**In short**
- **Given** a connected account with webhooks on
- **When** Instagram's subscription read (`B14`) shows our app is not subscribed
- **Then** the 10-minute check sees it and subscribes again (`B4`), and the account shows subscribed again

**Why it matters:** Meta can drop an app's subscription. Without this check, the account silently gets no comments or DMs.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<acct id>`, `<ig id>`. The check runs only with `SENDING_ENABLED=true` (kit default).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B14","times":1,"custom":{"status":200,"body":{"data":[]}}}` | 200 |
| 2 | Wait for the next 10-minute check (cron `*/10`, up to 11 min). `GET {MOCKGRAM}/test/calls` | `B14` `/<ig id>/subscribed_apps` answered `{"data":[]}`. Then `B4` (8 core fields), `B4` (+ `message_edit`), `B16` `limit=1`. All checks ok. Other reads (missed comments) may come in between |
| 3 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | `instagram.is_webhook_subscribed` true |
| 4 | In `magnozy_ti`: `SELECT webhook_subscribed_at FROM app.instagram_accounts WHERE instagram_user_id = '<ig id>'` | A time after the step-2 `B14` |
| 5 | Wait for the next check. `GET {MOCKGRAM}/test/calls` | `B14` with the real answer (8 core fields + `message_edit`). No new `B4` |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-account/workers/instagram-account-tasks.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-SUB-02 · An extra field refused

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready (`custom` on `B14` and `B4`) | ⬜ not run |

**In short**
- **Given** a connected account whose core fields are on but `message_edit` is missing
- **When** the 10-minute check asks to add `message_edit` and Instagram refuses it
- **Then** the account stays subscribed (core is on), and `message_edit` is not asked again for 24 hours

**Why it matters:** Meta may refuse an extra field for some accounts. A refused extra must not count as a lost subscription, and we must not ask Meta again every 10 minutes.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<acct id>`, `<ig id>`. `<app id>` = the `client_id` in a `login_url`. `<core>` = `["comments","live_comments","messages","messaging_postbacks","messaging_referral","message_reactions","messaging_seen","mentions"]`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B4","times":1,"custom":{"status":400,"code":100,"type":"OAuthException","message":"(#100) Param subscribed_fields must be one of the allowed fields - got \"message_edit\""}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B14","times":2,"custom":{"status":200,"body":{"data":[{"id":"<app id>","subscribed_fields":<core>}]}}}` | 200 |
| 3 | Wait for the next 10-minute check (up to 11 min). `GET {MOCKGRAM}/test/calls` | `B14` (core only), then one `B4` with the 8 core fields + `message_edit`, answered 400 code 100. No `B4` with only the core fields |
| 4 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | `instagram.is_webhook_subscribed` true |
| 5 | Wait for the next check. `GET {MOCKGRAM}/test/calls` | `B14` again (core only). No new `B4` (refused less than 24 h ago) |
| 6 | Optional (ask first): delete the Redis key `app:instagram_account:optional_field_refused:<acct id>:message_edit`, add the step-2 switch again with `times` 1, wait for the next check | One `B4` with the 8 core fields + `message_edit`, answered 200 |

**Pass when:** checks 1–5 hold (and 6 when run). **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** the Redis client may add its own prefix before `app:instagram_account:optional_field_refused`; look the key up with a pattern. Refusing a field at the first connect (not in the 10-minute check) needs a "refuse one field" switch in Mockgram.

**Code:** `instagram-account/workers/instagram-account-tasks.processor.ts`, `instagram-account/instagram-account.constants.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-SUB-03 · "Allow access to messages" off

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready (`access_off`, `perm_200`, `access_off_200`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** Instagram answers our message-access check with 10/2534077, 200 or 200/2534041
- **Then** we read it as `off`; a normal answer reads `on`; an outage or an unknown error is not read as `off`

**Why it matters:** with "Allow access to messages" off, Instagram refuses every DM. Reading Meta's answer right is how the owner learns the real fix.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<acct id>`, `<ig id>`. Wait 60 s after the last message-access check before each check that must reach Meta.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"access_off","target":"B16","times":1}` | 200 |
| 2 | `POST {API}/api/v1/app/social/instagram/accounts/<acct id>/message-access-checks` | 200. `status` `off`. `is_from_meta` true |
| 3 | `GET {MOCKGRAM}/test/calls` | One `B16` `/<ig id>/conversations?platform=instagram&limit=1&fields=id`, answered 400 code 10 subcode 2534077 |
| 4 | Step 2 again at once | 200. `status` `off`. `is_from_meta` false. No new `B16` |
| 5 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | `instagram.message_access.status` `off` |
| 6 | Wait 60 s. Step 2 | 200. `status` `on`. `is_from_meta` true |
| 7 | Wait 60 s. Switch `{"error":"perm_200","target":"B16","times":1}`, then step 2 | 200. `status` `off` |
| 8 | Wait 60 s. Switch `{"error":"access_off_200","target":"B16","times":1}`, then step 2 | 200. `status` `off` |
| 9 | Wait 60 s. Switch `{"error":"bad_param","target":"B16","times":1}`, then step 2 | 200. `status` `unknown` |
| 10 | Wait 60 s. Switch `{"error":"down","target":"B16","times":1}`, then step 2 | 503 `instagram_unavailable`. Step 5 still shows the step-9 value |
| 11 | Wait 60 s. Step 2 | 200. `status` `on` |

**Pass when:** all 11 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** the app's own comment says code 200 and code 10 / subcode 2534077 for "access off" are not in Meta's docs (seen, not confirmed).

**Code:** `instagram-account/instagram-account.routes.ts`, `instagram-account/instagram-account-message-access.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-SUB-04 · DMs come but no webhook

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready (`wrong_signature`, `B16`) | ⬜ not run |

**In short**
- **Given** an account subscribed more than 24 hours ago that never got a messaging webhook
- **When** Instagram's chat list (`B16`) shows a DM newer than the subscription
- **Then** the account is flagged "messages webhook missing", and a later messaging webhook clears the flag

**Why it matters:** Meta sometimes delivers comments but not DMs (for example without a linked page). Without this check, DM automations look broken and nobody knows why.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<acct id>`, `<ig id>`. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | In `magnozy_ti`: `SELECT webhook_subscribed_at, messages_webhook_seen_at FROM app.instagram_accounts WHERE instagram_user_id = '<ig id>'` | Note the values |
| 2 | Row change: `UPDATE app.instagram_accounts SET webhook_subscribed_at = now() - interval '25 hours', messages_webhook_seen_at = NULL WHERE instagram_user_id = '<ig id>'` | 1 row |
| 3 | `POST {MOCKGRAM}/test/switches {"error":"wrong_signature"}` | 200 |
| 4 | `POST {MOCKGRAM}/test/users` → `<her id>`. `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | The app refuses the webhook (not 200). Mockgram keeps the DM |
| 5 | Wait for a 10-minute check that runs in UTC minutes :00–:09 (India :30–:39). `GET {MOCKGRAM}/test/calls` | `B14`, then `B16` `/<ig id>/conversations?platform=instagram&fields=updated_time&limit=5`. Its `updated_time` is after `webhook_subscribed_at` |
| 6 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>` | `instagram.is_messages_webhook_missing` true |
| 7 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi again"}` | Delivered, app answers 200 |
| 8 | Step 6 again | `instagram.is_messages_webhook_missing` false |
| 9 | Put back `webhook_subscribed_at` to its step-1 value | 1 row |

**Pass when:** all 9 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** the exact status the app gives a wrongly signed webhook (step 4); any non-200 is fine here.

**Code:** `instagram-account/workers/instagram-account-tasks.processor.ts`, `instagram-account/instagram-messages-webhook-watch.util.ts`, `instagram-account/instagram-account.repository.ts`

### S-SUB-05 · Only subscribed fields arrive

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Needs change: send only subscribed fields; add `instagram_manage_insights` to the `B6` list | ⬜ not run |

**In short**
- **Given** the app did not subscribe `story_insights` (no `instagram_manage_insights`)
- **When** a story gets new numbers
- **Then** Mockgram does not send a `story_insights` webhook, like real Meta

**Why it matters:** real Meta never sends fields we did not subscribe. If Mockgram sends them, tests pass here that fail on real Instagram.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {MOCKGRAM}/test/state` | `subscribed_fields` has no `story_insights` |
| 2 | `POST {MOCKGRAM}/test/stories {"name":"sub-05 story"}` | 200 → `story.id` = `<story id>` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"story_insights","story_id":"<story id>"}` | Needs change: `sent` false (not subscribed). Today Mockgram sends it |
| 4 | Needs change: reconnect (S-CONN-08 steps 4–6) with `instagram_manage_insights` granted. Wait for the next 10-minute check (up to 11 min) | A `B4` that adds `story_insights`. Step 1 shows `story_insights` |
| 5 | Step 3 again | `sent` true. The app answers 200 |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** which webhook fields really arrive for each subscription.

**Code:** `channel-connection/channel-connection-meta/meta-graph.client.ts`, `instagram-account/workers/instagram-account-tasks.processor.ts`

### S-TOKEN-01 · Daily token check, token fine

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready | ⬜ not run |

**In short**
- **Given** a connection last checked more than 24 hours ago
- **When** the hourly token sweep reaches it
- **Then** the app reads the shared accounts, each account and the business name, and stamps the check with no error

**Why it matters:** this daily read is how we find dead tokens and unshared accounts before customers do. Its calls must be right, or every check fails.

**Before you start:** shared setup. A connected account → `<conn id>`, `<ig id>`. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Row change: `UPDATE app.channel_connections SET last_checked_at = now() - interval '25 hours' WHERE public_id = '<conn id>'` | 1 row |
| 2 | Wait for the hourly sweep (cron `0 * * * *` in the scheduler's time zone, up to 60 min). `GET {MOCKGRAM}/test/calls` | `B3` asking `id,username,name,followers_count` with `limit=100`, then `B13` for `<ig id>` asking `id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website`, then the business-name read `GET /<business id>?fields=name`. No `debug_token` |
| 3 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` `connected`. `last_check_error` null. `last_checked_at` newer than step 1 |
| 4 | Same answer | `channel_accounts[0].connection_status` `connected` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** this check does not use `debug_token`: it reads `B3`, `B13` and the business name. Today Mockgram answers the business-name read as `B9` 400 code 100 subcode 33; the app reads it best effort, so the result does not change.

**Code:** `channel-connection/workers/channel-connection-token-check.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-TOKEN-02 · Token ends soon

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready (`token_expires_in`) | ⬜ not run |

**In short**
- **Given** Meta gives a token that ends in 6 days (`expires_in`)
- **When** the daily token check runs
- **Then** the connection is flagged `token_expires_soon`; when the token really ends, Meta's 190/463 breaks the connection

**Why it matters:** the app has no token refresh. If a token can end, the owner must be warned before Meta starts refusing every call.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`, `<acct id>`. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/settings {"token_expires_in":518400}` | 200. `account.token_expires_in` 518400 |
| 2 | Reconnect: S-CONN-08 steps 4–6 | 200. `outcome` `reconnected` |
| 3 | `GET {MOCKGRAM}/test/calls` and `GET {MOCKGRAM}/test/state` | The new `B1` answer has `expires_in` 518400. `token_ends_at` ≈ now + 6 days |
| 4 | In `magnozy_ti`: `SELECT t.expires_at FROM app.channel_connection_tokens t JOIN app.channel_connections cc ON cc.id = t.channel_connection_id WHERE cc.public_id = '<conn id>'` | ≈ now + 6 days → `<end>` |
| 5 | Row change: `UPDATE app.channel_connections SET last_checked_at = now() - interval '25 hours' WHERE public_id = '<conn id>'`. Wait for the hourly sweep (up to 60 min) | `B3` and `B13` in `GET {MOCKGRAM}/test/calls` |
| 6 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` `connected`. `last_check_error` `token_expires_soon (expires_at <end>)`, with `<end>` as an ISO time (for example `2027-01-01T10:00:00.000Z`) |
| 7 | `POST {MOCKGRAM}/test/settings {"token_expires_in":120}`. Reconnect (S-CONN-08 steps 4–6). Wait 3 min | Mockgram `token_ends_at` has passed |
| 8 | `POST {API}/api/v1/app/social/instagram/accounts/<acct id>/message-access-checks` | 409 `instagram_not_connected`. `B16` answered 400 code 190 subcode 463 |
| 9 | Step 6 again | `status` `error`. `last_check_error` `auth (code 190, subcode 463, HTTP 400)` |
| 10 | Clean up: `POST {MOCKGRAM}/test/settings {"token_expires_in":0}`. Reconnect (S-CONN-08 steps 4–6) | `outcome` `reconnected` |

**Pass when:** all 10 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** does a real token end, and when?

**Code:** `channel-connection/workers/channel-connection-token-check.processor.ts`, `channel-connection/workers/channel-connection-token-check.constants.ts`, `channel-connection/channel-connection.service.ts`

### S-TOKEN-03 · Token check gets 190

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | High | Ready (`token_dead`) | ⬜ not run |

**In short**
- **Given** a connection due for its daily check
- **When** Instagram answers the shared-accounts read (`B3`) or the account read (`B13`) with code 190
- **Then** the connection and its accounts go to `error`, with Meta's code in `last_check_error`

**Why it matters:** a dead token found by the daily check must stop us at once and tell the owner to reconnect. Otherwise every DM fails quietly.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"token_dead","target":"B3","times":1}` | 200 |
| 2 | Row change: `UPDATE app.channel_connections SET last_checked_at = now() - interval '25 hours' WHERE public_id = '<conn id>'` | 1 row |
| 3 | Wait for the hourly sweep (up to 60 min). `GET {MOCKGRAM}/test/calls` | `B3` answered 400 code 190 |
| 4 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` `error`. `last_check_error` `auth (code 190, HTTP 400)`. `channel_accounts[0].connection_status` `error` |
| 5 | Reconnect (S-CONN-08 steps 4–6) | `outcome` `reconnected`. `status` `connected` |
| 6 | Switch `{"error":"token_dead","target":"B13","times":1}`. Step 2 again. Wait for the sweep | `B3` ok, then `B13` answered 400 code 190 |
| 7 | Step 4 again | `status` `error`. `last_check_error` `auth (code 190, HTTP 400)` |
| 8 | Clean up: reconnect (S-CONN-08 steps 4–6) | `outcome` `reconnected` |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** the daily check does not call `debug_token`, so 190 is played on `B3` and `B13` (both break the connection).

**Code:** `channel-connection/workers/channel-connection-token-check.processor.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-TOKEN-04 · A permission removed later

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 0. Connect and stay connected | Medium | Ready (`permission_missing`, `scopes_missing`) | ⬜ not run |

**In short**
- **Given** a connected account whose owner later removes "manage comments" in Meta
- **When** the daily check gets code 10 on `B3` and re-reads `/me/permissions`
- **Then** `scopes` loses `instagram_manage_comments`, and the comment features show `permission_not_granted` with fix `reconnect`

**Why it matters:** owners change permissions after connecting. If we don't notice, comment replies fail at Meta with no clear reason.

**Before you start:** shared setup. Own account, connected as in S-CONN-01 → `<conn id>`, `<acct id>`. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"B3","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"scopes_missing"}` | 200 |
| 3 | Row change: `UPDATE app.channel_connections SET last_checked_at = now() - interval '25 hours' WHERE public_id = '<conn id>'`. Wait for the hourly sweep (up to 60 min) | 1 row |
| 4 | `GET {MOCKGRAM}/test/calls` | `B3` answered 400 code 10. Then `B6`, whose answer has `instagram_manage_comments` `declined` |
| 5 | `GET {API}/api/v1/app/social/channel-connections/<conn id>` | `status` `connected`. `last_check_error` `auth (code 10, HTTP 400)`. `scopes` has no `instagram_manage_comments` |
| 6 | `GET {API}/api/v1/app/social/channel-accounts/<acct id>/capabilities` | Features `reply_like_person` and `past_comments`: `is_allowed` false, `reason` `permission_not_granted`, `permission` `instagram_manage_comments`, `fix` `reconnect` |
| 7 | Reconnect (S-CONN-08 steps 4–6). Step 5 again | `scopes` has `instagram_manage_comments` again |
| 8 | Step 6 again | `reply_like_person` and `past_comments` are no longer refused with `permission_not_granted` |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/workers/channel-connection-token-check.processor.ts`, `channel-account/channel-account-capabilities.constants.ts`

---

## 1. Instagram sends to us (49)

Webhooks and echoes Instagram sends.

### S-HOOK-01 · Setup check answers the challenge

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`/test/owner` verify) | ⬜ not run |

**In short**
- **Given** the app's webhook address and the right verify token
- **When** Instagram sends its setup check with `hub.mode=subscribe` and `hub.challenge=abc123`
- **Then** the app answers `200`, plain text, body exactly `abc123`

**Why it matters:** Meta turns the webhook on only when it gets its challenge back. Without this, no event ever arrives.

**Before you start:** shared setup. Read `META_WEBHOOK_VERIFY_TOKEN` from `mockgram/.env`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-connections/meta/webhooks/instagram?hub.mode=subscribe&hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>&hub.challenge=abc123` | Status `200`; `Content-Type` = `text/plain; charset=utf-8` |
| 2 | Look at the body of step 1 | Exactly `abc123`: no JSON envelope, no quotes |
| 3 | `POST {MOCKGRAM}/test/owner {"type":"verify"}` (Mockgram's own setup check, random challenge) | Call log: `A1`, status `200`, check "Answer is the same challenge" is green |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`, `instagram-webhook/instagram-webhook.controller.ts`

### S-HOOK-02 · Setup check refuses a wrong token

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready | ⬜ not run |

**In short**
- **Given** the app's webhook address
- **When** a setup check comes with the right mode but a wrong verify token
- **Then** the app answers `400` `invalid_webhook_verify_token` and never echoes the challenge

**Why it matters:** if a wrong token were accepted, anyone could pass the setup check for our address.

**Before you start:** shared setup. Pick two wrong tokens: one of another length, and one of the same length as `META_WEBHOOK_VERIFY_TOKEN` with one character changed.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-connections/meta/webhooks/instagram?hub.mode=subscribe&hub.verify_token=<wrong token, other length>&hub.challenge=abc123` | `400`; `error.reason` = `invalid_webhook_verify_token` |
| 2 | Look at the body of step 1 | It does not contain `abc123` |
| 3 | Repeat step 1 with `<wrong token, same length>` | Same answer: `400`, `invalid_webhook_verify_token`, no `abc123` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`, `instagram-webhook/instagram-webhook-error.util.ts`

### S-HOOK-03 · Setup check refuses a wrong mode

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready | ⬜ not run |

**In short**
- **Given** the right verify token
- **When** a setup check comes with `hub.mode=unsubscribe`
- **Then** the app answers `400` `invalid_webhook_verify_token`; with `subscribe` it answers `200`

**Why it matters:** only `subscribe` is a real setup check. Echoing any mode would accept calls Meta never makes.

**Before you start:** shared setup. Read `META_WEBHOOK_VERIFY_TOKEN` from `mockgram/.env`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-connections/meta/webhooks/instagram?hub.mode=unsubscribe&hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>&hub.challenge=abc123` | `400`; `error.reason` = `invalid_webhook_verify_token`; no `abc123` in the body |
| 2 | Control: the same GET with `hub.mode=subscribe` | `200`, body `abc123` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`, `instagram-webhook/instagram-webhook.constants.ts`

### S-HOOK-05 · Setup check challenge length edge

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready | ⬜ not run |

**In short**
- **Given** the right mode and token
- **When** the challenge is 256 characters, then 257
- **Then** 256 is echoed with `200`; 257 gets `400` `invalid_field`

**Why it matters:** real challenges must always be echoed, and oversized ones must not be.

**Before you start:** shared setup. Make a challenge of exactly 256 characters (`a` 256 times) and one of 257.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-connections/meta/webhooks/instagram?hub.mode=subscribe&hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>&hub.challenge=<256 characters>` | `200`; the body is the same 256 characters |
| 2 | The same GET with the 257-character challenge | `400`; `error.code` = `invalid_field`; an `error.errors[]` item for `hub.challenge` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.dto.ts`

### S-HOOK-06 · Setup check challenge with a space

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready | ⬜ not run |

**In short**
- **Given** the right mode and token
- **When** the challenge holds a space (`a b`)
- **Then** the app answers `400` `invalid_field`; `ab` still works

**Why it matters:** Meta never sends spaces. Refusing them keeps the plain-text echo to what Meta sends.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-connections/meta/webhooks/instagram?hub.mode=subscribe&hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>&hub.challenge=a%20b` | `400`; `error.code` = `invalid_field`; item for `hub.challenge`; the body does not echo `a b` |
| 2 | The same GET with `hub.challenge=a+b` | Same `400` |
| 3 | Control: the same GET with `hub.challenge=ab` | `200`, body `ab` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.dto.ts`

### S-HOOK-07 · Setup check with a missing or extra param

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready | ⬜ not run |

**In short**
- **Given** the app's webhook address
- **When** a setup check misses `hub.challenge`, `hub.mode` or `hub.verify_token`, or carries extra params
- **Then** a missing part gets `400` `invalid_field`; extra params are ignored

**Why it matters:** Meta may add params, so they must not break the check. A missing part must never be accepted.

**Before you start:** shared setup. `<base>` = `{API}/api/v1/app/social/channel-connections/meta/webhooks/instagram`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET <base>?hub.mode=subscribe&hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>` (no challenge) | `400`; `error.code` = `invalid_field` |
| 2 | The same GET with `&hub.challenge=` (empty) | `400` `invalid_field` |
| 3 | `GET <base>?hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>&hub.challenge=extra123` (no mode) | `400` `invalid_field` |
| 4 | `GET <base>?hub.mode=subscribe&hub.challenge=extra123` (no token) | `400` `invalid_field` |
| 5 | `GET <base>?hub.mode=subscribe&hub.verify_token=<META_WEBHOOK_VERIFY_TOKEN>&hub.challenge=extra123&hub.foo=1&other=x` | `200`, body `extra123` |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.dto.ts`

### S-HOOK-09 · Signed delivery is saved, then answered OK

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready | ⬜ not run |

**In short**
- **Given** a connected account
- **When** Instagram posts a DM webhook with a right `X-Hub-Signature-256`
- **Then** the event is saved first, then the app answers `200` plain text `OK`

**Why it matters:** an `OK` before the save would lose events. No quick `200` makes Meta resend and finally turn the webhook off.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<user>","text":"hello"}` | 200; note `message_id` → `<mid>` |
| 2 | `GET {MOCKGRAM}/test/calls?user=<user>` | The `A2` call: answer `200`, `Content-Type: text/plain; charset=utf-8`, body `OK` |
| 3 | In `magnozy_ti`: `SELECT event_kind, event_key, status, request_id, created_at FROM app.instagram_webhook_events WHERE event_key = 'message:<mid>'` | One row; its `created_at` is before the `A2` answer time |
| 4 | `SELECT * FROM app.instagram_webhook_event_keys WHERE event_key = 'message:<mid>'` | One row |
| 5 | Read the API log for that request | `instagram.webhook.entry_stored`, then `instagram.webhook.delivery_received` with `storedEventCount: 1` |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.controller.ts`, `instagram-webhook/instagram-webhook-ingress.plugin.ts`

### S-HOOK-10 · Wrong signature is refused

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`wrong_signature`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a webhook arrives with a wrong signature
- **Then** the app answers `400` `invalid_webhook_signature` and saves nothing

**Why it matters:** without the check, anyone could post fake DMs or comments and start automations.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"wrong_signature"}` (signs with `sha256=` + 64 zeros) | 200; the switch is listed |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<user>","text":"sig-test"}` | 200; note `message_id` → `<mid>` |
| 3 | `GET {MOCKGRAM}/test/calls?user=<user>` | The `A2` call: `400`; body `error.reason` = `invalid_webhook_signature` |
| 4 | In `magnozy_ti`: look for `event_key = 'message:<mid>'` in `app.instagram_webhook_events` and `app.instagram_webhook_event_keys` | No row in either table |
| 5 | Read the API log | `instagram.webhook.signature_rejected` with `hasSignatureHeader: true`; the line holds no header value and no body |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-ingress.plugin.ts`, `instagram-webhook/instagram-webhook-error.util.ts`

### S-HOOK-11 · Missing signature is refused before the body is read

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a POST comes with no `X-Hub-Signature-256` header (a huge body, or `text/plain`)
- **Then** the app answers `400` at once, not `413` or `415`, and saves nothing

**Why it matters:** unsigned junk must cost almost nothing. Reading or parsing big unsigned bodies is a cheap attack.

**Before you start:** shared setup. Note the row count of `app.instagram_webhook_events`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":{"object":"instagram","entry":[]},"signature":"none","pad_to_bytes":6291456}` (6 MiB, `application/json`) | Answer `status` `400` (not `413`); `answer` has `error.reason` = `invalid_webhook_signature` |
| 2 | `GET {MOCKGRAM}/test/calls`, the `A2` call of step 1 | Answered at once (`ms` under 2,000): the body was not read |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":"hello","signature":"none","content_type":"text/plain"}` | Answer `status` `400` (not `415`) |
| 4 | Read the API log | `instagram.webhook.signature_rejected` with `hasSignatureHeader: false` |
| 5 | Count rows in `app.instagram_webhook_events` | Same count as before |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-ingress.plugin.ts`

### S-HOOK-12 · Signature is checked on the raw bytes

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a DM body signed as compact JSON
- **When** the same JSON is sent pretty-printed with that signature
- **Then** the app answers `400`; the exact signed bytes get `200 OK`

**Why it matters:** Meta signs the raw bytes. Checking rebuilt JSON would refuse real deliveries or accept changed ones.

**Before you start:** shared setup. Read `META_APP_SECRET` from `mockgram/.env`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Write the compact body `{"object":"instagram","entry":[{"id":"<account>","time":<now s>,"messaging":[{"sender":{"id":"<user>"},"recipient":{"id":"<account>"},"timestamp":<now ms>,"message":{"mid":"raw-1","text":"hi"}}]}]}`. Get its HMAC-SHA256 hex with key `META_APP_SECRET` → `<hex>` | You have 64 hex characters |
| 2 | `POST {MOCKGRAM}/test/raw-webhook {"body":"<the same JSON, pretty-printed with extra spaces and new lines, as one string>","signature":"sha256=<hex>"}` | Answer `status` `400`; `error.reason` = `invalid_webhook_signature` |
| 3 | In `magnozy_ti`: look for `event_key = 'message:raw-1'` | No row |
| 4 | `POST {MOCKGRAM}/test/raw-webhook {"body":"<the exact compact bytes of step 1, as one string>","signature":"sha256=<hex>"}` | Answer `status` `200`, `answer` `OK`; the row `message:raw-1` is saved |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-ingress.plugin.ts`, `channel-connection/channel-connection-meta/meta-signature.ts`

### S-HOOK-13 · Signature hex case is ignored

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a DM body and its right signature
- **When** the signature's hex is sent in upper case
- **Then** the app answers `200 OK` and saves the event

**Why it matters:** a right signature must never be refused only for its letter case, or real events would be lost.

**Before you start:** shared setup. Read `META_APP_SECRET` from `mockgram/.env`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Write a DM body like S-HOOK-12 step 1 with a new mid `<mid>`. Get its HMAC-SHA256 hex → `<hex>` | You have 64 hex characters |
| 2 | `POST {MOCKGRAM}/test/raw-webhook {"body":"<the body, as one string>","signature":"sha256=<hex in UPPER CASE>"}` | Answer `status` `200`, `answer` `OK` |
| 3 | In `magnozy_ti`: look for `event_key = 'message:<mid>'` | One row |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-signature.ts`

### S-HOOK-14 · Signature with a wrong prefix or length

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a DM body
- **When** the signature is `sha1=…`, 63 hex characters, or 64 plus one more
- **Then** the app answers `400` each time and saves nothing

**Why it matters:** only the full SHA-256 form is safe. A loose format check could let weaker or cut signatures through.

**Before you start:** shared setup. Read `META_APP_SECRET` from `mockgram/.env`. Use a new mid for each step.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":"<DM body>","signature":"sha1=<40 hex HMAC-SHA1 of the body>"}` | Answer `status` `400`; `invalid_webhook_signature` |
| 2 | Same, with `"signature":"sha256=<first 63 hex characters of the right HMAC-SHA256>"` | `400` |
| 3 | Same, with `"signature":"sha256=<the right 64 hex characters + one more character>"` | `400` |
| 4 | In `magnozy_ti`: look for the 3 mids in `app.instagram_webhook_events` | No rows |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-signature.ts`

### S-HOOK-21 · Object that is not instagram

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a signed delivery comes with `"object":"page"`
- **Then** the app answers `200 OK` and saves nothing

**Why it matters:** Facebook Page deliveries may reach this address. Saving them would mix wrong events into Instagram automations.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":{"object":"page","entry":[<a good DM entry for the account, new mid>]},"signature":"good"}` | Answer `status` `200`, `answer` `OK` |
| 2 | Read the API log | `instagram.webhook.unsupported_object` |
| 3 | In `magnozy_ti`: look for the mid | No row |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`, `instagram-webhook/instagram-webhook.constants.ts`

### S-HOOK-24 · Entry with only changed_fields

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** an entry comes with `changed_fields` but no `changes` and no `messaging`
- **Then** the app answers `200`, logs `instagram.webhook.entry_without_values`, saves nothing

**Why it matters:** this is Meta's "Include values" switch off. The log line is the only hint that the app gets no data.

**Before you start:** shared setup. Note the row count of `app.instagram_webhook_events`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":{"object":"instagram","entry":[{"id":"<account>","time":<now s>,"changed_fields":["comments"]}]},"signature":"good"}` | Answer `status` `200`, `answer` `OK` |
| 2 | Read the API log | `instagram.webhook.entry_without_values` |
| 3 | Count rows in `app.instagram_webhook_events` | Unchanged |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`

### S-HOOK-32 · Same delivery twice is saved once

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`/test/delivery` repeat) | ⬜ not run |

**In short**
- **Given** Mockgram sends each webhook twice with the same bytes
- **When** she sends the DM `price`
- **Then** both POSTs get `200 OK`, one event row is saved, and one reply DM goes out

**Why it matters:** Meta resends often. Without this, a person gets the same automated DM twice.

**Before you start:** shared setup (`TI DM price` live).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/delivery {"repeat":2}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<user>","text":"price"}` | 200; note `message_id` → `<mid>` |
| 3 | `GET {MOCKGRAM}/test/calls?user=<user>` | Two `A2` calls (copy 1 and 2, same bytes), both `200 OK` |
| 4 | `SELECT count(*) FROM app.instagram_webhook_events WHERE event_key = 'message:<mid>'`; same in `app.instagram_webhook_event_keys` | `1` in both tables |
| 5 | Read the API log of the second POST | `instagram.webhook.delivery_received` with `storedEventCount: 0` and `duplicateEventCount: 1` |
| 6 | Wait 10 s, then `GET {MOCKGRAM}/test/calls?user=<user>` | Only one `B11` reply DM |
| 7 | `POST {MOCKGRAM}/test/delivery {"reset":true}` | 200 |

**Pass when:** all 7 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.ts`

### S-HOOK-33 · Same item twice in one delivery

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** one delivery holds the same DM twice (one entry, or two entries)
- **Then** only one row is saved

**Why it matters:** Meta can repeat an item inside one delivery. Saving it twice would run the automation twice.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<one entry whose messaging holds the same DM twice, mid dup-1>,"signature":"good"}` | Answer `status` `200`, `answer` `OK` |
| 2 | In `magnozy_ti`: count rows with `event_key = 'message:dup-1'` | `1` |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<one delivery with two entries of the account, each holding mid dup-2>,"signature":"good"}` | `200 OK` |
| 4 | Count rows with `event_key = 'message:dup-2'` | `1` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`

### S-HOOK-34 · Same key a day later

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/old-webhook`, `/test/resend-new-time`) | ⬜ not run |

**In short**
- **Given** a DM with mid `M` saved with yesterday's time
- **When** Instagram resends `M` with today's time
- **Then** it is a repeat and is not saved; days 3 apart are two events

**Why it matters:** Meta's resends over 36 hours move the event day. Without the nearby-day check, a resend would run automations again.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/old-webhook {"type":"dm","user_id":"<user>","text":"day test","hours":24}` | 200; note the mid → `M` |
| 2 | In `magnozy_ti`: rows for `message:<M>` in `app.instagram_webhook_events` and `app.instagram_webhook_event_keys` | One row each; the key's `event_day` is yesterday (UTC) |
| 3 | `POST {MOCKGRAM}/test/resend-new-time` (the same webhook, times moved to now) | 200; the app answered `200 OK` |
| 4 | Look at the same rows again | Still one row and one key row (yesterday's `event_day`) |
| 5 | Control: `POST {MOCKGRAM}/test/old-webhook {"type":"dm","user_id":"<user>","text":"day test 2","days":3}` → mid `N`, then `POST {MOCKGRAM}/test/resend-new-time` | Two rows for `message:<N>` (same day or up to 2 days earlier is a repeat; 3 days is not) |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.ts`, `instagram-webhook/instagram-webhook-event/instagram-webhook-event-key.repository.ts`

### S-EVENT-01 · Comment is read as a comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready | ⬜ not run |

**In short**
- **Given** a post on Mockgram
- **When** she comments on it (changes field `comments`)
- **Then** the row is kind `comment`, key `comment:<value.id>` (else `comment_id`), contact = `from.id`, group `comments`

**Why it matters:** comments start the main automation. A wrong key or contact would send twice or DM the wrong person.

**Before you start:** shared setup. A post `<post>` on Mockgram.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<user>","post_id":"<post>","text":"hi"}` | 200; `changes[0].field` = `comments`, `value` = `{id, text, from:{id, username}, media:{id}, timestamp}`; note `comment_id` |
| 2 | In `magnozy_ti`: the row with `event_key = 'comment:<comment_id>'` | `event_kind` = `comment`; `contact_instagram_user_id` = `<user>`; `intake_group` = `comments`; `skip_reason` `NULL` |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<the same shape with value.comment_id instead of value.id, new id>,"signature":"good"}` | `event_key` = `comment:<comment_id>` |
| 4 | Same, with both `id` and `comment_id` | The key uses `id` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-02 · Own comment is skipped

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a post on Mockgram
- **When** a comment arrives whose `from.id` is the account itself
- **Then** the row is skipped `own_comment`, with no contact and no run

**Why it matters:** our own public reply comes back as a comment. Taking it in would make the bot answer itself in a loop.

**Before you start:** shared setup. A post `<post>` on Mockgram.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with changes[0].field = "comments", value = {"id":"<new id>","text":"thanks","from":{"id":"<account's instagram_user_id>"},"media":{"id":"<post>"}}>,"signature":"good"}` | Answer `status` `200` |
| 2 | In `magnozy_ti`: the row `comment:<new id>` | `event_kind` = `comment`; `status` = `skipped`; `skip_reason` = `own_comment`; `contact_instagram_user_id` `NULL`; `payload` `NULL` |
| 3 | Look for an automation run for it | None starts |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-03 · Live comment is read as a live_comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/live`) | ⬜ not run |

**In short**
- **Given** a Live on air
- **When** she comments on the Live (changes field `live_comments`)
- **Then** the row is kind `live_comment`, key `live_comment:<value.id>`, group `live`, job `intake-live`

**Why it matters:** Live comments need their own fast lane. Mixed with post comments, they would wait during the Live.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/live {"on":true}` | 200; a Live is on air |
| 2 | `POST {MOCKGRAM}/test/act {"type":"live_comment","user_id":"<user>","text":"hi"}` | 200; `changes[0].field` = `live_comments`, `value` = `{id, text, from:{id}, media:{id, media_product_type:"LIVE"}}`; note `comment_id` |
| 3 | In `magnozy_ti`: the row `live_comment:<comment_id>` | `event_kind` = `live_comment`; `contact_instagram_user_id` = `<user>`; `intake_group` = `live` |
| 4 | Bull Board, queue `instagram-webhook` | An `intake-live` job (not `intake-comments`) |
| 5 | `POST {MOCKGRAM}/test/live {"on":false}` | 200; the Live ended |

**Pass when:** checks 2–4 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`, `instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.ts`

### S-EVENT-04 · Mention is read as a mention

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready | ⬜ not run |

**In short**
- **Given** a connected account
- **When** she @mentions the account in a caption, then in a comment
- **Then** the row is kind `mention`, key `mention:<media_id>[:<comment_id>]`, no contact

**Why it matters:** mentions feed the team's list. A wrong key loses them or saves them twice.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"mention","user_id":"<user>","where":"caption"}` | 200; `changes[0].field` = `mentions`, `value` = `{media_id}` |
| 2 | In `magnozy_ti`: the row `mention:<media_id>` | `event_kind` = `mention`; `contact_instagram_user_id` `NULL`; `skip_reason` `NULL` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"mention","user_id":"<user>","where":"comment"}` | 200; `value` = `{media_id, comment_id}` |
| 4 | Look for the row | `event_key` = `mention:<media_id>:<comment_id>` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-05 · Mention without a media id

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a `mentions` change comes with no `media_id` (or one that is not digits)
- **Then** the row is kind `unknown`, skipped `unsupported`

**Why it matters:** a mention without its post cannot be read. It must be kept aside, not break intake.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with changes[0] = {"field":"mentions","value":{"comment_id":"123"}}>,"signature":"good"}` | Answer `status` `200` |
| 2 | In `magnozy_ti`: the newest row | `event_kind` = `unknown`; `event_key` = `change:mentions:<SHA-256 of the value as compact JSON>`; `status` = `skipped`; `skip_reason` = `unsupported` |
| 3 | Repeat step 1 with `"media_id":"abc"` (not digits) | Same kind and skip reason |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-06 · Story numbers arrive as a story_insight

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Needs change: send only subscribed fields; add `instagram_manage_insights` to the permission list | ⬜ not run |

**In short**
- **Given** an account connected with `instagram_manage_insights`, so the app subscribed `story_insights`
- **When** a story ends and Instagram sends its numbers (changes field `story_insights`)
- **Then** the row is kind `story_insight`, key `story_insight:<media_id>`, no contact; without the permission nothing arrives

**Why it matters:** an ended story's numbers come only once. Losing them leaves the story insights empty.

**Before you start:** shared setup. The account's login holds `instagram_manage_insights` (needs the Mockgram change). A story on Mockgram: `POST {MOCKGRAM}/test/stories {}` → `<story>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {MOCKGRAM}/test/calls`, the connect's `B4` calls | One `B4` has `story_insights` in `subscribed_fields` |
| 2 | `POST {MOCKGRAM}/test/act {"type":"story_insights","story_id":"<story>"}` | 200; `changes[0].field` = `story_insights`, `value` = `{media_id, impressions, reach, taps_forward, taps_back, exits, replies}` |
| 3 | In `magnozy_ti`: the row `story_insight:<story>` | `event_kind` = `story_insight`; `contact_instagram_user_id` `NULL`; `skip_reason` `NULL`; `intake_group` = `messages` |
| 4 | Control: connect an account without `instagram_manage_insights`, then repeat step 2 | Its `B4` calls have no `story_insights`; Mockgram sends no `A2` (nothing saved) |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** The app subscribes `story_insights` only for an account that granted `instagram_manage_insights` (asked best effort, after the core fields). Mockgram today sends every field, even ones never subscribed, and its permission list has no `instagram_manage_insights`.
**Real Instagram check needed:** which webhook fields really arrive for each subscription. The app's own note says whether Meta takes `story_insights` without the permission is not verified (owner test NO1).

**Check:** how Mockgram will grant `instagram_manage_insights` and skip unsubscribed fields is not built yet. Use its new control once added.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-EVENT-07 · DM is read as a message

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready | ⬜ not run |

**In short**
- **Given** a connected account
- **When** she sends a DM (messaging item with `message.mid` and `text`)
- **Then** the row is kind `message`, key `message:<mid>`, contact = sender

**Why it matters:** DMs are the core trigger. The key keeps repeats out and the contact routes the reply.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<user>","text":"hi"}` | 200; `messaging[0]` = `{sender:{id:<user>}, recipient:{id:<account>}, timestamp:<ms>, message:{mid, text}}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `message:<mid>` | `event_kind` = `message`; `contact_instagram_user_id` = `<user>`; `intake_group` = `messages`; `skip_reason` `NULL` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-08 · DM sent as a messages change

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`dm_change`) | ⬜ not run |

**In short**
- **Given** the API runs without the worker, so the row keeps its `payload`
- **When** a DM arrives as changes field `messages` instead of a messaging item
- **Then** it gets the same kind and key as a messaging DM, and the whole change is kept

**Why it matters:** Meta sends DMs in both shapes. Treating them differently would save a DM twice or lose it.

**Before you start:** shared setup. Restart mode: api-alone (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm_change","user_id":"<user>","text":"hi"}` | 200; `changes[0]` = `{field:"messages", value:{sender:{id}, recipient:{id}, timestamp:"<ms as text>", message:{mid, text}}}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `message:<mid>` | `event_kind` = `message`; `contact_instagram_user_id` = the sender |
| 3 | Read its `payload` | `payload->>'field'` = `messages`; `payload->'value'->'message'->>'mid'` = `<mid>` |
| 4 | `POST {MOCKGRAM}/test/raw-webhook {"body":<the same mid as a messaging[] item>,"signature":"good"}` | No second row (same key) |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-09 · Story reply is read as a story_reply

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready | ⬜ not run |

**In short**
- **Given** a story on Mockgram
- **When** she replies to the account's story
- **Then** the row is kind `story_reply`, key `message:<mid>`; a DM with `reply_to` but no story id stays a `message`

**Why it matters:** story-reply automations must start only on real story replies, in Instagram's real shape.

**Before you start:** shared setup. A story: `POST {MOCKGRAM}/test/stories {}` → `<story>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"story_reply","user_id":"<user>","story_id":"<story>","text":"nice"}` | 200; `messaging[0].message` = `{mid, text, reply_to:{story:{id, url}}}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `message:<mid>` | `event_kind` = `story_reply` |
| 3 | Control: `POST {MOCKGRAM}/test/raw-webhook {"body":<a DM with reply_to but no story.id, new mid>,"signature":"good"}` | `event_kind` = `message` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-10 · Story mention is read as a story_mention

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready | ⬜ not run |

**In short**
- **Given** a connected account
- **When** she tags the account in her story (a `story_mention` attachment)
- **Then** the row is kind `story_mention`, key `message:<mid>`; with a story reply too, story reply wins

**Why it matters:** story-mention automations must start only when the person tags the account in a story.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"story_mention","user_id":"<user>"}` | 200; `messaging[0].message` = `{mid, attachments:[{type:"story_mention", payload:{url}}]}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `message:<mid>` | `event_kind` = `story_mention` |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<a message with both reply_to.story.id and a story_mention attachment, new mid>,"signature":"good"}` | `event_kind` = `story_reply` (the story reply rule comes first) |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-11 · Shared post or reel is read as a shared_post

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`share_post`) | ⬜ not run |

**In short**
- **Given** a post on Mockgram
- **When** she shares a post or reel in a DM (`share`, `ig_reel`, `ig_post` or `reel` attachment)
- **Then** the row is kind `shared_post`, key `message:<mid>`; a plain photo stays a `message`

**Why it matters:** shared-post automations must start on every kind of post or reel share, and never on a plain photo.

**Before you start:** shared setup. A post `<post>` on Mockgram.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"share_post","user_id":"<user>","post_id":"<post>"}` | 200; `messaging[0].message.attachments[0].type` = `share`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `message:<mid>` | `event_kind` = `shared_post` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"share_post","user_id":"<user>","post_id":"<post>","kind":"ig_reel"}` | Attachment type `ig_reel`; `event_kind` = `shared_post` |
| 4 | `POST {MOCKGRAM}/test/raw-webhook {"body":<a DM with attachment type ig_post, new mid>,"signature":"good"}`, then the same with type `reel` | `shared_post` each time |
| 5 | Control: `POST {MOCKGRAM}/test/act {"type":"attachment","user_id":"<user>","kind":"image"}` | `event_kind` = `message` |
| 6 | `GET {MOCKGRAM}/test/calls?user=<user>` | Note any `B9` read after a share (see the Note) |

**Pass when:** checks 1–5 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** When a live "any post" share automation exists, intake may read a post the app has not saved with one `B9` call that asks `username`, and answers only the account's own posts. Mockgram posts have no `username` field yet, so such a share is not taken as the account's own. A link-only share is looked up. The caption is kept (see S-SHARE-04). Look at: no `B9` when no such automation is live; with one live, one `B9` per unsaved post.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`, `instagram-webhook/workers/instagram-webhook-intake.processor.ts`

### S-EVENT-12 · Button tap is read as a postback

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`tap`) | ⬜ not run |

**In short**
- **Given** she got a DM with a tap button
- **When** she taps it (a `postback` with `mid`), or a postback comes with no `mid`
- **Then** the key is `postback:<mid>`, or `postback:<sender>:<ts>:<sha256 of payload>` with no mid

**Why it matters:** button taps move flows forward. A wrong key loses taps or runs them twice.

**Before you start:** shared setup. She commented `guide` on the GUIDE post and got the `TI comment guide` hello with its button.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<user>"}` | 200; `messaging[0].postback` = `{mid, title, payload}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `postback:<mid>` | `event_kind` = `postback`; contact = the sender |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with messaging[0] = {"sender":{"id":"<user>"},"recipient":{"id":"<account>"},"timestamp":T,"postback":{"title":"Buy","payload":"BUY"}}>,"signature":"good"}` | Answer `status` `200` |
| 4 | Look for the row | `event_key` = `postback:<user>:<T>:<hex>`, where `<hex>` = SHA-256 hex of the text `BUY` |
| 5 | Send the same bytes again (repeat step 3) | No second row |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-13 · Starter question tap is read as an ice_breaker

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`starter_tap`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** she taps a starter question (postback payload starting `starter:`)
- **Then** the row is kind `ice_breaker`; payload `start:x` stays a `postback`

**Why it matters:** starter-question automations must start on the starter tap, not on any button.

**Before you start:** shared setup. Starter questions set in magnozy-be for the account, or type one in the action.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"starter_tap","user_id":"<user>","question":"Price?"}` | 200; `messaging[0].postback` = `{mid, title, payload:"starter:<question>"}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `postback:<mid>` | `event_kind` = `ice_breaker` |
| 3 | Control: `POST {MOCKGRAM}/test/raw-webhook {"body":<a postback with a new mid and payload start:x>,"signature":"good"}` | `event_kind` = `postback` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-15 · Link or ad opening is read as a referral

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`ref_open`, `ad_dm`) | ⬜ not run |

**In short**
- **Given** a connected account and an ad on Mockgram
- **When** she opens the chat from a link, or DMs from an ad (`referral` on the item or on the message)
- **Then** the row is kind `referral`, key `referral:<sender>:<ts>:<sha256 of ref and source>`

**Why it matters:** link and ad openings start their own automations. A wrong key saves them twice or not at all.

**Before you start:** shared setup. An ad: `POST {MOCKGRAM}/test/ads {"post_id":"<post>"}` → `<ad>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"ref_open","user_id":"<user>","ref":"ti_link"}` | 200; `messaging[0]` = `{sender, recipient, timestamp:T, referral:{ref:"ti_link", source:"SHORTLINK", type:"OPEN_THREAD"}}` |
| 2 | In `magnozy_ti`: the newest row for `<user>` | `event_kind` = `referral`; `event_key` = `referral:<user>:<T>:<hex>`, where `<hex>` = SHA-256 of `{"ref":"ti_link","source":"SHORTLINK"}` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"ad_dm","user_id":"<user>","ad_id":"<ad>","text":"hi"}` | 200; `message` = `{mid, text, referral:{…}}`; the row: `event_kind` = `referral` (not `message`), same key form |
| 4 | `POST {MOCKGRAM}/test/raw-webhook {"body":<a referral item with no sender>,"signature":"good"}` | `event_kind` = `unknown`; `skip_reason` = `unsupported` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-16 · Reaction is read as a reaction

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`react`, `unreact`) | ⬜ not run |

**In short**
- **Given** she has a DM from the account
- **When** she reacts ❤️ to it, then takes it back
- **Then** the react row is kind `reaction`, key `reaction:<mid>:react:<ts>`; the unreact is skipped `unsupported`

**Why it matters:** a reaction keeps her 24-hour window open. Losing it can block a later reply.

**Before you start:** shared setup. She has a DM from the account (for example she sent `price` and got the `TI DM price` reply).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"react","user_id":"<user>"}` | 200; `messaging[0]` = `{sender, recipient, timestamp:T, reaction:{mid:<target>, action:"react", reaction:"love", emoji:"❤️"}}` |
| 2 | In `magnozy_ti`: the row `reaction:<target mid>:react:<T>` | `event_kind` = `reaction`; `skip_reason` `NULL`; contact = the sender |
| 3 | Control: `POST {MOCKGRAM}/test/act {"type":"unreact","user_id":"<user>"}` | The row `reaction:<mid>:unreact:<T>`: `status` = `skipped`; `skip_reason` = `unsupported` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-17 · Owner's own message is read as an echo

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`owner_dm`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** the owner types to her in the Instagram app (`is_echo`, or `is_self`, or sender = account)
- **Then** the row is kind `echo`, key `echo:<mid>`, contact = the recipient

**Why it matters:** when the owner types by hand, automations must hold back for that person, not start.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"owner_dm","user_id":"<user>","text":"hi"}` | 200; `messaging[0]` = `{sender:{id:<account>}, recipient:{id:<user>}, message:{mid, text, is_echo:true}}`; note `message_id` → `<mid>` |
| 2 | In `magnozy_ti`: the row `echo:<mid>` | `event_kind` = `echo`; `contact_instagram_user_id` = `<user>` (the recipient) |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<the same shape with is_self: true and no is_echo, new mid>,"signature":"good"}` | `event_kind` = `echo` |
| 4 | Same, with neither flag but `sender.id` = the account | `event_kind` = `echo` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-18 · Echo of our own sent message is not saved

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`/test/delivery` echo late) | ⬜ not run |

**In short**
- **Given** the app sent a DM and saved Meta's id `M`
- **When** Instagram's echo of `M` arrives later
- **Then** it is dropped at store; an owner's own echo is still saved

**Why it matters:** our own sends must not look like the owner typing, or every automation would hold itself back.

**Before you start:** shared setup (`TI comment guide` live on the GUIDE post `<guide post>`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/delivery {"echo":"late"}` (echo 5 s after the answer) | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<user>","post_id":"<guide post>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls?user=<user>` | A `B11` send, answer `200` with `message_id` = `M` |
| 4 | In `magnozy_ti`: `SELECT instagram_message_id FROM app.instagram_outgoing_messages WHERE instagram_message_id = '<M>'` | One row |
| 5 | Wait 6 s. Look at the call log | The echo `A2`: `messaging[0]` = `{sender:{id:<account>}, recipient:{id:<user>}, message:{mid:M, is_echo:true}}`, answer `200 OK` |
| 6 | Look for `event_key = 'echo:<M>'`; read the API log | No row; `instagram.webhook.entry_stored` with `droppedEventCount: 1` |
| 7 | Control: `POST {MOCKGRAM}/test/act {"type":"owner_dm","user_id":"<user>","text":"hi"}` | Its row `echo:<mid>` is saved |
| 8 | `POST {MOCKGRAM}/test/delivery {"reset":true}` | 200 |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.ts`

### S-EVENT-19 · Echo to the account itself

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** API and worker running
- **When** an echo comes whose sender and recipient are both the account
- **Then** it is saved with no contact, then closed for good as `failed` `event_payload_invalid:contact_missing`

**Why it matters:** an echo that names no person must be closed for good, not retried or left to block the queue.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with messaging[0] = {"sender":{"id":"<account>"},"recipient":{"id":"<account>"},"timestamp":<now ms>,"message":{"mid":"self-echo-1","text":"x","is_echo":true}}>,"signature":"good"}` | Answer `status` `200`, `answer` `OK` |
| 2 | In `magnozy_ti`: the row `echo:self-echo-1` | `event_kind` = `echo`; `contact_instagram_user_id` `NULL` |
| 3 | Wait a few seconds for intake; read the row again | `status` = `failed`; `error_message` = `event_payload_invalid:contact_missing`; `next_attempt_at` `NULL` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`, `instagram-webhook/instagram-webhook-event-dispatch.util.ts`

### S-EVENT-20 · Edit is read as an edit

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`edit`) | ⬜ not run |

**In short**
- **Given** she sent a DM, and the API runs without the worker
- **When** she edits it (`message_edit` with `mid` and `num_edit`)
- **Then** the row is kind `edit`, key `edit:<mid>:<num_edit>`, status `received`

**Why it matters:** the team inbox must show the latest text. A wrong key would drop later edits.

**Before you start:** shared setup. She has a DM in the chat. Restart mode: api-alone (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"edit","user_id":"<user>","text":"hi again"}` | 200; `messaging[0].message_edit` = `{mid:<target>, text, num_edit:1}` |
| 2 | In `magnozy_ti`: the row `edit:<target>:1` | `event_kind` = `edit`; `status` = `received`; `skip_reason` `NULL` |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<the same edit with num_edit: 2>,"signature":"good"}` | A second row `edit:<target>:2` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** Mockgram always sends `message_edit`. The app asks for it best effort; whether Meta sends it for our login type is not verified (owner test OT-2).

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-21 · Unsend is read as unsend (flag on)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`delete`) | ⬜ not run |

**In short**
- **Given** `SCALED_SWEEPS_ENABLED` is on and she sent a DM
- **When** she unsends it (`message.is_deleted`)
- **Then** the row is kind `unsend`, key `unsend:<mid>`

**Why it matters:** with the flag on, the unsend must stop what her message started. A wrong kind leaves the run going.

**Before you start:** shared setup. She has a DM in the chat. Restart mode: scaled-sweeps (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"delete","user_id":"<user>"}` | 200; `messaging[0].message` = `{mid:<target>, is_deleted:true}` |
| 2 | In `magnozy_ti`: the row `unsend:<target>` | `event_kind` = `unsend`; `skip_reason` `NULL` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-22 · Unsend is read as unsent (flag off)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`delete`) | ⬜ not run |

**In short**
- **Given** `SCALED_SWEEPS_ENABLED` is off (default `false`) and she sent a DM
- **When** she unsends it (`message.is_deleted`)
- **Then** the row is kind `unsent`, key `deleted:<mid>`

**Why it matters:** the inbox must erase a message she took back. A wrong kind would keep her deleted text.

**Before you start:** shared setup. She has a DM in the chat.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"delete","user_id":"<user>"}` | 200; `messaging[0].message` = `{mid:<target>, is_deleted:true}` |
| 2 | In `magnozy_ti`: the row `deleted:<target>` | `event_kind` = `unsent`; `skip_reason` `NULL` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-23 · Read receipt is read as seen

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`read`) | ⬜ not run |

**In short**
- **Given** she got a DM from the account
- **When** she reads it (`read` with `mid`), or a `read` comes with no `mid`
- **Then** the row is kind `seen`, key `seen:<mid>`; a read with no mid is not saved

**Why it matters:** the inbox shows "seen" from these. A read with nothing to point at must not leave a broken row.

**Before you start:** shared setup. She has a DM from the account (for example the `TI DM price` reply).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"read","user_id":"<user>"}` | 200; `messaging[0].read` = `{mid:<our message mid>}` |
| 2 | In `magnozy_ti`: the row `seen:<mid>` | `event_kind` = `seen` |
| 3 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with messaging[0] holding "read":{} (no mid)>,"signature":"good"}` | Answer `status` `200 OK`; no new row; API log `instagram.webhook.entry_stored` with `droppedEventCount: 1` |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-24 · Unknown messaging item

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a messaging item matches no rule (for example an opt-in)
- **Then** the row is kind `unknown`, key `messaging:<sha256>`, skipped `unsupported`

**Why it matters:** new Meta item types must be kept aside, not break the save or start a wrong automation.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with messaging[0] = {"sender":{"id":"<user>"},"recipient":{"id":"<account>"},"timestamp":T,"optin":{"ref":"x"}}>,"signature":"good"}` (or `POST {MOCKGRAM}/test/act {"type":"story_repost","user_id":"<user>"}`, which sends a `story_repost` item) | Answer `status` `200` |
| 2 | In `magnozy_ti`: the newest row | `event_kind` = `unknown`; `event_key` = `messaging:<SHA-256 of the item as compact JSON, keys in the order sent>`; `status` = `skipped`; `skip_reason` = `unsupported`; contact = the sender |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-25 · Unknown change field

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a change comes with field `foo`
- **Then** the row is kind `unknown`, key `change:foo:<sha256>`, skipped `unsupported`, no contact

**Why it matters:** an unknown field must be kept aside and never be mistaken for a comment or a DM.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with changes[0] = {"field":"foo","value":{"a":1}}>,"signature":"good"}` | Answer `status` `200` |
| 2 | In `magnozy_ti`: the newest row | `event_kind` = `unknown`; `event_key` = `change:foo:<SHA-256 of {"a":1}>`; `status` = `skipped`; `skip_reason` = `unsupported`; `contact_instagram_user_id` `NULL` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-26 · Unsupported message

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a message comes with `is_unsupported` (media Instagram cannot hand over)
- **Then** the row is kind `unknown`, key `unsupported:<mid>`, skipped, no payload

**Why it matters:** this media has no text. Starting a run on it would answer with nonsense.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with messaging[0] = {"sender":{"id":"<user>"},"recipient":{"id":"<account>"},"timestamp":<now ms>,"message":{"mid":"unsup-1","is_unsupported":true}}>,"signature":"good"}` | Answer `status` `200` |
| 2 | In `magnozy_ti`: the row `unsupported:unsup-1` | `event_kind` = `unknown`; `status` = `skipped`; `skip_reason` = `unsupported`; `payload` `NULL` |

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-27 · Hand-off notice

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a connected account
- **When** a message comes with `admin_text` and `handoff_reason`
- **Then** the row is kind `unknown`, key `handoff:<mid>`, skipped `unsupported`, and the account notes the hand-off

**Why it matters:** a hand-off notice is for the business, not her message. Starting a run on it would DM her by mistake.

**Before you start:** shared setup. Note the account's `routing_owned_elsewhere_at` and `last_handoff_reason` in `app.instagram_accounts`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook {"body":<entry with messaging[0] = {"sender":{"id":"<user>"},"recipient":{"id":"<account>"},"timestamp":<now ms>,"message":{"mid":"ho-1","text":"x","admin_text":"Handed over","handoff_reason":"human_requested"}}>,"signature":"good"}` | Answer `status` `200` |
| 2 | In `magnozy_ti`: the row `handoff:ho-1` | `event_kind` = `unknown`; `status` = `skipped`; `skip_reason` = `unsupported` |
| 3 | Read `app.instagram_accounts` for the account | `routing_owned_elsewhere_at` = the item's time (never later than now); `last_handoff_reason` = `human_requested` |
| 4 | Repeat step 1 with a new mid, `"handoff_reason":"foo"` and a later time | `last_handoff_reason` = `other` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`, `instagram-webhook/instagram-webhook.service.ts`

### S-EVENT-28 · Time in seconds or milliseconds

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`/test/raw-webhook`) | ⬜ not run |

**In short**
- **Given** a time `T` in the last 8 days, in Unix seconds
- **When** three DMs come with `timestamp` = `T`, `T×1000`, and `"T×1000"` as text
- **Then** all three rows have the same `occurred_at`

**Why it matters:** Meta mixes seconds and milliseconds. A wrong read puts events in 1970 or far in the future and breaks the 24-hour and 8-day rules.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/raw-webhook` three times with a DM each: mid `ts-s` with `"timestamp":T`, mid `ts-ms` with `"timestamp":<T×1000>`, mid `ts-text` with `"timestamp":"<T×1000>"` (`"signature":"good"`) | Each answer `status` `200` |
| 2 | In `magnozy_ti`: the rows `message:ts-s`, `message:ts-ms`, `message:ts-text` | The same `occurred_at` (= `T`) |

Use different mids: the same mid again is a repeat (`message:<mid>`) and is not saved.

**Pass when:** both checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-event-classifier.util.ts`

### S-EVENT-33 · Echo settles a DM waiting for its retry

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`down`, `owner_dm`) | ⬜ not run |

**In short**
- **Given** the opening private reply got a `500` from Instagram, so it waits 1 minute for its retry
- **When** Instagram's echo of that DM arrives before the retry
- **Then** the DM is marked `sent` with the echo's id, and it is never sent again

**Why it matters:** a `500` from Instagram does not always mean "not sent". If the app retries a DM Instagram already delivered, she gets it twice.

**Before you start:** shared setup (`TI comment guide` live on the GUIDE post `<guide post>`, hello on). A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":1}` | 200; the switch is listed |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<guide post>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` (wait until the `B11` shows; other lanes can wait up to 2 min) | One `B11` private reply (`recipient.comment_id`), answered `500` (code `2`); no echo after it |
| 4 | In `magnozy_ti`: her row in `app.instagram_outgoing_messages` (`channel` = `private_reply`) | `status` = `waiting`; `tries` = `1`; `instagram_message_id` `NULL`; its `app.instagram_send_attempts` row has `result_group` = `try_later`, `http_status` = `500` |
| 5 | Within 1 minute of the `B11` in step 3: `POST {MOCKGRAM}/test/act {"type":"owner_dm","user_id":"<her id>","text":"Want the free styling guide?"}` (the opening DM's exact visible text) | 200; note `message_id` → `E`; the app answered `200 OK` |
| 6 | Wait 5 s. Read the same row | `status` = `sent`; `instagram_message_id` = `E` |
| 7 | Wait 3 more minutes. `GET {MOCKGRAM}/test/calls?user=<her id>` | Still only the one `B11` from step 3: the DM was not sent again |

**Pass when:** all 7 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** Mockgram's `down` answers `500` without delivering, so it sends no echo. Step 5 stands in for the echo Instagram sends when a `500` call was in fact delivered. Its webhook has the same shape as Mockgram's own `B11` echo (`{mid, text, is_echo:true}`, text = the button template's visible text). Check the opening DM's text in the `B11` request of step 3 and use exactly that.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-INBOX-04 · Unclear team reply, late echo confirms it

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | High | Ready (`slow`) | ⬜ not run |

**In short**
- **Given** Instagram answers the team's send too late (11 s), so the app saves the reply `failed` `no_answer`
- **When** Instagram's echo of that reply arrives afterwards
- **Then** the reply turns `sent`, with no extra copy, and Instagram got it only once

**Why it matters:** real Instagram is sometimes slow but still delivers. Without the echo, the team sees "failed" and sends it again: she gets it twice.

**Before you start:** shared setup. A person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat is there → `<conv id>` |
| 3 | `POST {MOCKGRAM}/test/switches {"error":"slow","target":"B11","times":1}` | 200; the switch is listed |
| 4 | `POST {API}/api/v1/app/social/instagram/conversations/<conv id>/messages {"text":"Thanks, we got it"}` + `X-Idempotency-Key: inbox-04-a` | After about 10 s: `200`; `send_status` = `failed`; `failure_reason` = `no_answer` |
| 5 | Wait 3 s. `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B11`, answered `200` after 11 s with `message_id` = `M`; then an `A2` echo `{message:{mid:M, text:"Thanks, we got it", is_echo:true}}`, answered `200 OK` |
| 6 | `GET {API}/api/v1/app/social/instagram/conversations/<conv id>/messages` | The reply: `send_status` = `sent`, `failure_reason` `null`; no message with `sender_type` = `instagram_app` and text `Thanks, we got it` |
| 7 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat: `state` = `waiting_on_contact` |
| 8 | Repeat step 4 with the same key | Same answer as step 4; still only one `B11` |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`, `instagram-webhook/workers/instagram-webhook-intake.processor.ts`

### S-INBOX-09 · Owner sends a photo in the Instagram app

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`custom_item`) | ⬜ not run |

**In short**
- **Given** her chat is in the inbox
- **When** the owner sends her a photo from the Instagram app, and Instagram echoes it (`is_echo` with an `image` attachment)
- **Then** the inbox shows it as the Instagram app's message, kind `image`, with its file

**Why it matters:** Instagram echoes everything the owner sends by hand. If the photo's file is lost, the team sees an empty message and does not know what she got.

**Before you start:** shared setup. A person `<her id>`. Use a new mid each run (here `inbox09-1`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat → `<conv id>` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"custom_item","user_id":"<her id>","messaging":{"sender":{"id":"<account>"},"recipient":{"id":"<her id>"},"message":{"mid":"inbox09-1","is_echo":true,"attachments":[{"type":"image","payload":{"url":"https://scontent.xx.fbcdn.net/image/inbox09.png"}}]}}}` | 200; the app answered `200 OK` |
| 4 | In `magnozy_ti`: the row `echo:inbox09-1` | `event_kind` = `echo`; `contact_instagram_user_id` = `<her id>` |
| 5 | Wait 5 s. `GET {API}/api/v1/app/social/instagram/conversations/<conv id>/messages` | Newest message: `sender_type` = `instagram_app`; `kind` = `image`; `text` `null`; `attachments` = 1 item, `type` = `image`, `url` not `null` |
| 6 | `GET {MOCKGRAM}/test/calls` | One `CDN` call for `inbox09.png`, status `200` (the app copied the photo) |

**Pass when:** all 6 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-conversation-message.util.ts`, `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`

### S-INBOX-13 · She edits, then unsends a DM

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Medium | Ready (`edit`, `delete`) | ⬜ not run |

**In short**
- **Given** she sent the DM `hi there`
- **When** she edits it, then unsends it
- **Then** the inbox first shows the new text (edited), then shows the message as unsent with no text

**Why it matters:** the team must see what she really says now. Keeping text she took back is wrong and can be a privacy problem.

**Before you start:** shared setup. A person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi there"}` | 200; note `message_id` → `<mid>` |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` → `<conv id>`; then `GET …/conversations/<conv id>/messages` | Her message: `text` = `hi there`; `is_edited` = `false` → note its `id` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"edit","user_id":"<her id>","text":"hi there, edited"}` | 200; `message_edit` = `{mid:<mid>, text:"hi there, edited", num_edit:1}` |
| 4 | Wait 3 s. `GET …/conversations/<conv id>/messages` | Same `id`: `text` = `hi there, edited`; `is_edited` = `true`; no new message from her |
| 5 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat: `last_message.preview` = `hi there, edited` |
| 6 | `POST {MOCKGRAM}/test/act {"type":"delete","user_id":"<her id>"}` | 200; `message` = `{mid:<mid>, is_deleted:true}` |
| 7 | Wait 3 s. `GET …/conversations/<conv id>/messages` | Same `id`: `is_unsent` = `true`; `text` `null`; `attachments` = `[]` |
| 8 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat: `last_message.preview` `null`; `last_message.is_unsent` = `true` |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** Mockgram always sends `message_edit`. The app asks for it best effort; whether Meta sends it for our login type is not verified (owner test OT-2).

**Code:** `instagram-webhook/instagram-webhook-conversation-message.util.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`

### S-SHARE-04 · A shared post's caption is kept

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 1. Instagram sends to us | Low | Ready (`share_post` kind `ig_reel`, `custom_item`) | ⬜ not run |

**In short**
- **Given** a post with a caption on Mockgram
- **When** she shares it in a DM and Instagram sends the caption as `payload.title`
- **Then** the inbox message is kind `shared_post` and its file keeps the caption

**Why it matters:** the caption tells the team which post she means. Without it, they see only a link.

**Before you start:** shared setup. A person `<her id>`. A post: `POST {MOCKGRAM}/test/posts {"count":1}` → `<post>` and its `caption`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"share_post","user_id":"<her id>","post_id":"<post>","kind":"ig_reel"}` | 200; `payload` → `attachments[0]` = `{type:"ig_reel", payload:{url, title:<the post's caption>, reel_video_id}}` |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` → `<conv id>`; wait 3 s; `GET …/conversations/<conv id>/messages` | Newest message: `kind` = `shared_post`; `attachments[0].type` = `ig_reel`; `attachments[0].caption` = the post's caption |
| 3 | `POST {MOCKGRAM}/test/act {"type":"custom_item","user_id":"<her id>","messaging":{"message":{"mid":"share04-1","attachments":[{"type":"ig_post","payload":{"url":"https://scontent.cdninstagram.com/share/<post>.jpg","ig_post_media_id":"<post>","title":"Summer sale, caption kept"}}]}}}` | 200 |
| 4 | Wait 3 s. `GET …/conversations/<conv id>/messages` | Newest message: `kind` = `shared_post`; `attachments[0].caption` = `Summer sale, caption kept` |
| 5 | Control: `POST {MOCKGRAM}/test/act {"type":"share_post","user_id":"<her id>","post_id":"<post>"}` (type `share`, no `title`) | Newest message: `kind` = `shared_post`; `attachments[0].caption` `null` |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/instagram-webhook-conversation-message.util.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`

---

## 2. We send to Instagram (42)

Messages, replies, files, starter questions in Instagram's format.

### S-STEP-01 · Hello with a "next" button

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a person who never sent us a DM, and a live comment automation whose hello has a `next` button
- **When** she comments `guide` on the post
- **Then** Instagram gets one button template DM, its tap button carries `<aut>::<run>::<igm>`, and her run waits for the tap

**Why it matters:** with a wrong payload her tap names no run, and the flow stops after the hello.

**Before you start:** shared setup. A new person: `POST {MOCKGRAM}/test/users {"username":"anna.k"}` → `<her id>`. A new post: `POST {MOCKGRAM}/test/posts {"count":1,"mode":"same","keyword":"guide"}` → `<post id>`. Save the post in the app first: `GET {API}/api/v1/app/social/instagram/accounts/<cha id>/media` must list `<post id>` (the answer is cached 60 s; if the post is missing, wait 60 s and read again). A live `comment` automation, keyword `guide`, on `<post id>` only (`target_scope` `specific`); `steps.hello` on, wait `now`, one version `{text:'Hi {name}!', buttons:[{title:'Send it', action:'next'}]}`; one plain text message.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B11`: `message.attachment.type` `template`, `payload.template_type` `button`, `payload.text` `Hi <her name>!` |
| 3 | Look at the `buttons` of that `B11` | `[{type:'postback', title:'Send it', payload:'<aut_…>::<run_…>::<igm_…>'}]` |
| 4 | In `magnozy_ti`, compare the 3 payload parts | `aut_…` = `app.automations.public_id`; `run_…` = `app.automation_runs.public_id`; `igm_…` = the `public_id` of the `opening_message` row in `app.instagram_outgoing_messages` |
| 5 | After the send result, read her run in `app.automation_runs` | `status` `waiting`, `waiting_for` `opening_message_button` |

**Pass when:** one button template DM with the right payload, and her run waits for the tap. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved in the app first, else 409 `target_post_not_found`, so the setup reads `…/media` first. Go-live also starts a 7-day past-comments read: extra `B18` calls in the log are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `automation/automation-run/automation-run-button-payload.util.ts`, `automation/automation-run/automation-run.service.ts`

### S-STEP-02 · First DM as private reply

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a person who never sent us a DM, so her chat window is closed
- **When** she comments `guide` on the post
- **Then** the first DM goes as a private reply: the recipient is her comment, not her id

**Why it matters:** Instagram lets us write to a stranger only as a private reply to her comment. Any other send is refused.

**Before you start:** shared setup. New person, new post saved in the app, and the same automation as S-STEP-01. Her `app.contact_activities.last_direct_message_received_at` is null (window closed).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200, the answer has `comment_id` → `<her comment id>` |
| 2 | Read the `opening_message` row in `app.instagram_outgoing_messages` | `lane` `slow`, `channel` `private_reply` |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` | The `B11` body `recipient` is `{comment_id:'<her comment id>'}` and has no `id` |
| 4 | Read the row again after the send | Ends `sent`, `instagram_message_id` is set |

**Pass when:** the first DM goes with recipient `{comment_id}` only and ends `sent`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.ts`, `instagram-sending/instagram-send-compose.service.ts`

### S-STEP-03 · First DM as normal DM

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a person who sent us a DM in the last 24 hours, so her chat window is open
- **When** she comments `guide` on the post
- **Then** the first DM goes as a normal DM to her id, not as a private reply

**Why it matters:** the private-reply queue is slow and limited per hour. An open chat must use the fast normal DM.

**Before you start:** shared setup. New person, new post saved in the app, and the same automation as S-STEP-01.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` (matches no automation) | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 3 | Read the `opening_message` row in `app.instagram_outgoing_messages` | `lane` `fast`, `channel` `direct` |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | The `B11` `recipient` is `{id:'<her id>'}`, no `comment_id` |
| 5 | Same call list | No `B11` with `recipient.comment_id` for this run |

**Pass when:** the first DM goes with recipient `{id}` on the fast lane. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.ts`, `instagram-sending/instagram-send-compose.service.ts`

### S-STEP-04 · Later DMs of a comment run

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment run whose hello went as the private reply
- **When** she taps the hello button
- **Then** every later DM goes to her id; no second private reply is sent

**Why it matters:** Instagram allows one private reply per comment. A second one is refused and the rest of the flow is lost.

**Before you start:** shared setup. New person who never sent a DM, new post saved in the app (as S-STEP-01). Comment automation with a hello (`next` button) and two plain text messages (`wait_minutes` 0).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200; `GET {MOCKGRAM}/test/calls?user=<her id>`: the hello `B11` uses `recipient.comment_id` |
| 2 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` (Mockgram sends the stored postback) | 200 |
| 3 | Read the rows for message 1 and message 2 in `app.instagram_outgoing_messages` | Both `channel` `direct`, `lane` `fast` |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | Both message `B11` calls use `recipient.id`; no second `B11` with `recipient.comment_id` |

**Pass when:** only the hello uses `comment_id`; both later DMs use `{id}`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.ts`

### S-STEP-05 · Hello link button

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a hello with a link button `Shop` and a `Next` button
- **When** she comments `guide`, once with the link base set and once without it
- **Then** the link goes as a `web_url` button: a tracked `<base>/l/<code>` link when the base is set, the owner's own link when it is not

**Why it matters:** without the tracked link the owner sees no clicks. A broken one sends her nowhere.

**Before you start:** shared setup. New person, new post saved in the app (as S-STEP-01). Hello version buttons `[{title:'Shop', action:'link', url:'https://shop.example.com/a'}, {title:'Next', action:'next'}]`. Run it twice: once with `LINK_REDIRECT_BASE_URL=https://localhost:3100` in the test copy's env, once with it unset (restart the API and worker between). This run also proves the "base set" half of S-STEP-20, S-STEP-30 and S-STEP-33. Restart mode: `link-redirect-base` (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Base set: `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` button 1 is `{type:'web_url', title:'Shop', url:…}` |
| 3 | Look at that `url`, then at `app.tracked_links` | `url` is `https://localhost:3100/l/<code>`; a row with that `code`, `slot` `button_1`, `target_url` `https://shop.example.com/a`, `instagram_outgoing_message_public_id` = the hello's `igm_…` |
| 4 | `GET {API}/l/<code>` (the test copy itself, same code) | 302 to `https://shop.example.com/a` |
| 5 | Restart with the base unset. A second new person comments `guide`, then read her `B11` | Button 1 `url` is `https://shop.example.com/a`; no new `app.tracked_links` row |

**Pass when:** both runs send a `web_url` button with the right link, and the tracked link redirects. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-send-compose.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `tracked-link/tracked-link.routes.ts`

### S-STEP-06 · Hello without a next button

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a comment automation whose hello has only a link button
- **When** the owner tries to put it live
- **Then** go-live refuses it with `next_button_missing`, so Instagram never gets a link-only hello

**Why it matters:** a hello with no next button would leave her run stuck forever.

**Before you start:** shared setup. New post saved in the app (as S-STEP-01). A draft comment automation on that post whose hello version has only `[{title:'Shop', action:'link', url:'https://shop.example.com'}]`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {API}/api/v1/app/automations/<aut id>/go-live` | 409 `automation_not_ready` |
| 2 | Look at `errors[]` in the answer | One with field `steps.hello.versions.0.buttons`, reason `next_button_missing` |
| 3 | Same `errors[]` list | No `target_post_not_found` (the post was saved first) |
| 4 | Only if step 1 ever answers 200: she comments `guide`, then read her `B11` and her run | `B11` has only `web_url` buttons; `waiting_for` is never `opening_message_button`; message 1's row is saved right after the hello's `sent` result and goes out |

**Pass when:** go-live is refused with `next_button_missing`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Go-live on one specific post also refuses an unsaved post (409 `target_post_not_found`). Save the post first, so the only problem left is `next_button_missing`.

**Code:** `automation/automation.validator.ts`, `automation/automation-run/automation-run-step.util.ts`

### S-STEP-11 · Public reply

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with public reply lines `Sent you a DM!` and `Check your inbox`, on a plan without line rotation
- **When** she comments `guide` and the hello is sent
- **Then** Instagram gets one public reply under her comment, with the first line

**Why it matters:** a missing or doubled public reply is seen by everyone under the post.

**Before you start:** shared setup. New person, new post saved in the app (as S-STEP-01). Comment automation with hello (`next` button), `is_public_reply_enabled: true`, `public_reply_texts: ['Sent you a DM!', 'Check your inbox']`, `is_public_reply_mention_enabled: false` (send it: the app turns the mention on when it is missing). Go live first (go-live refuses 2 lines on a plan without the switch), then turn the plan switch `multiple_public_reply_lines` off for the demo team (an entitlement override on `magnozy_ti`, removed at the end). Runs alone. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200, `comment_id` → `<her comment id>` |
| 2 | After the hello's `sent` result, read her rows in `app.instagram_outgoing_messages` | One row `message_type` `public_reply`, `lane` `reply`, `channel` `comment_reply` |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B12` `POST /<her comment id>/replies` with body `{message:'Sent you a DM!'}` |
| 4 | Read `app.automation_comment_logs` for her comment | `public_reply_status` `sent`, `public_reply_text` `Sent you a DM!`, `public_reply_at` set |

**Pass when:** exactly one `B12` with the first line, and the log says `sent`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** (1) Going live on one specific post needs that post saved first, else 409 `target_post_not_found`. (2) `{name}` is filled in public replies; these lines have no `{name}`, so the text must stay the same.

**Code:** `instagram-sending/instagram-reply-lane.service.ts`, `automation/automation-run/automation-run.service.ts`

### S-STEP-13 · Reply with @mention

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with public reply lines and the mention switch on
- **When** `anna.k` comments `guide`
- **Then** the public reply starts with `@anna.k `

**Why it matters:** without the mention she may not see that the reply was for her.

**Before you start:** shared setup. New person `anna.k` (`POST {MOCKGRAM}/test/users {"username":"anna.k"}`), new post saved in the app (as S-STEP-01). Automation as S-STEP-11 (same two lines) plus `is_public_reply_mention_enabled: true`. No plan change.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B12` with body `{message:'@anna.k Sent you a DM!'}` (or `@anna.k Check your inbox`: without the plan change, either line may be picked) |
| 3 | Read `app.automation_comment_logs.public_reply_text` | The same text as the `B12` body |

**Pass when:** the reply is `@<username> <line>`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** (1) Going live on one specific post needs that post saved first, else 409 `target_post_not_found`. (2) `{name}` is filled in public replies; these lines have no `{name}`, so only the `@anna.k ` part is added.

**Code:** `instagram-sending/instagram-reply-lane.service.ts`

### S-STEP-16 · Hide comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with "hide the comment after the DM" on
- **When** she comments `guide` and the hello is sent
- **Then** Instagram gets one hide call for her comment, and our comment inbox shows it hidden

**Why it matters:** the owner's comment inbox would show the comment as visible while Instagram hides it.

**Before you start:** shared setup. New person, new post saved in the app (as S-STEP-01). Comment automation with hello (`next` button) and `is_hide_comment_after_direct_message_enabled: true`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200, `comment_id` → `<her comment id>` |
| 2 | After the hello's `sent` result, read her rows in `app.instagram_outgoing_messages` | A row `message_type` `hide_comment`, `lane` `reply`, `channel` `comment_hide`, then `sent` |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B20` `POST /<her comment id>` with `hide=true` |
| 4 | Read `app.automation_comment_logs` and `app.instagram_comments` | Log: `hide_status` `sent`, `hidden_at` set. Comment row: `is_hidden` true, `hidden_at` set |
| 5 | `GET {API}/api/v1/app/social/instagram/accounts/<cha id>/comments` | Her comment shows `is_hidden` true |

**Pass when:** one `B20` with `hide=true`, and both the log and the inbox say hidden. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-reply-lane.service.ts`, `automation/automation-run/automation-run.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-STEP-18 · Live comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** a live `live_comment` automation and a Live that is on
- **When** she comments `guide` on the Live
- **Then** she gets the hello as a private reply on the fast lane, and no public reply or hide is tried

**Why it matters:** Live comments cannot be replied to or hidden. Those calls would only fail and pile up errors.

**Before you start:** shared setup. New person. `POST {MOCKGRAM}/test/live {"on":true}`. A live `live_comment` automation, keyword `guide`, hello wait `now` with a `next` button, public reply and hide off (go-live with either on answers 409 `automation_not_ready`, reason `not_allowed`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"live_comment","user_id":"<her id>","text":"guide"}` | 200, `comment_id` → `<her comment id>` |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>`, then read her row in `app.instagram_outgoing_messages` | `B11` with `recipient.comment_id`; the row has `lane` `fast`, `channel` `private_reply` |
| 3 | Same call list, her rows and `app.automation_comment_logs` | No `B12` or `B20`; no `public_reply` or `hide_comment` row; `public_reply_status` and `hide_status` stay `off` |
| 4 | Copy the automation with `is_public_reply_enabled: true`, then `POST {API}/api/v1/app/automations/<copy id>/go-live` | 409, reason `not_allowed` |

**Pass when:** one private reply on the fast lane, and nothing public. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.ts`, `automation/automation.validator.ts`

### S-STEP-19 · Follow check: following

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with the follow step on, and a person who follows the account
- **When** she comments `guide` and taps the hello
- **Then** we read her profile once, save "following", send no follow ask, and go to the next step

**Why it matters:** asking a follower to follow annoys her and slows the flow.

**Before you start:** shared setup. New person, new post saved in the app (as S-STEP-01). Comment automation with hello (`next` button) and `steps.follow` on (one version). She follows: `PATCH {MOCKGRAM}/test/users {"id":"<her id>","follows":true}` (Mockgram reads `id`, not `user_id`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` | 200 |
| 3 | Read her rows in `app.instagram_outgoing_messages` | A row `message_type` `follow_check`, `lane` `fast`, `channel` null |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B10` `GET /<her id>?fields=name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user` |
| 5 | Read the row and her contact | Row ends `sent` · `following`; `app.contacts.is_following_account` true, `follow_checked_at` set |
| 6 | Read her rows and the call list again | No `follow_request` row; the next step's row is saved right away and goes out |

**Pass when:** one profile read, "following" saved, no follow ask. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-fast-lane.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`, `automation/automation-run/automation-run.service.ts`

### S-STEP-20 · Follow ask

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with the follow step on, and a person who does not follow
- **When** she comments `guide` and taps the hello
- **Then** Instagram gets a button template with the profile link and an "I'm following" tap button, and her run waits for `follow`

**Why it matters:** a wrong profile link or payload means she cannot follow or confirm, and the run stops.

**Before you start:** shared setup. As S-STEP-19, but she does not follow. Follow version `{text:'Follow us first', profile_button_title:'Open profile', following_button_title:"I'm following"}`. `<account username>` is the connected account's username (the shared account is `fake.test.shop`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>`, then read the `follow_check` row | `B10` answers not following; the row ends `sent` · `not_following` |
| 4 | Look at the next `B11` | `{recipient:{id}, message:{attachment:{type:'template', payload:{template_type:'button', text:'Follow us first', buttons:[{type:'web_url', title:'Open profile', url:'https://www.instagram.com/<account username>'}, {type:'postback', title:"I'm following", payload:'<aut_…>::<run_…>::<igm_…>'}]}}}}` |
| 5 | Compare `igm_…` with her rows | It is the `public_id` of the `follow_request` row |
| 6 | Read her run in `app.automation_runs` | `waiting` · `follow`; `version_numbers.follow_asks` 1 |
| 7 | In the S-STEP-05 run (base set), look at the profile button | `url` is still the plain `https://www.instagram.com/<account username>` link |

**Pass when:** the follow ask has the right profile link and payload, and the run waits for `follow`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** (1) Going live on one specific post needs that post saved first, else 409 `target_post_not_found`. (2) `{name}` is filled in every button title; these titles have no `{name}`, so they must stay `Open profile` and `I'm following`.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `automation/automation-run/automation-run.service.ts`

### S-STEP-22 · Profile read errors

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (`down`) | ⬜ not run |

**In short**
- **Given** a comment automation with the follow step on, and Instagram's profile read is down
- **When** she taps the hello and the follow check runs
- **Then** we try once more after 2–5 s, then go on as `assumed_following`, with no follow ask and nothing saved on her contact

**Why it matters:** an Instagram hiccup must not stop her flow or mark her as a follower.

**Before you start:** shared setup. As S-STEP-19, but she does not follow. The switch is turned on after the hello and after the app's new-contact profile read (step 3).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200; the hello `B11` is 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>`; note her contact's `is_following_account` and `follow_checked_at` | A `B10` 200 (the new-contact profile read) is there |
| 3 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B10","user_id":"<her id>","times":2}` | 200 |
| 4 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` | 200 |
| 5 | `GET {MOCKGRAM}/test/calls?user=<her id>` | Two new `B10` calls, both 500, 2–5 s apart |
| 6 | Read the `follow_check` row | Ends `sent` · `assumed_following` |
| 7 | Read her contact again | `is_following_account` and `follow_checked_at` are the same as in step 2 (the new-contact read may set them before the switch) |
| 8 | Read her rows and the call list | No follow ask; the next step's row is saved and sent |

**Pass when:** one retry, then `assumed_following`, and the flow goes on. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-fast-lane.service.ts`

### S-STEP-23 · Email question

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with the email step on and one wording
- **When** she comments `guide` and taps the hello
- **Then** Instagram gets the question as plain text with no quick replies, and her run waits for `email`

**Why it matters:** if the question is not sent as plain text, Meta may refuse it and we never get her email.

**Before you start:** shared setup. Plan feature `email_ask` on. New person, new post saved in the app (as S-STEP-01). Comment automation with hello and `steps.email {on:true, wordings:['What is your email?']}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` | 200 |
| 3 | Read her rows in `app.instagram_outgoing_messages` | A row `message_type` `email_question`, `channel` `direct` |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `{recipient:{id}, message:{text:'What is your email?'}}`, with no `quick_replies` key |
| 5 | Read her run in `app.automation_runs` | `waiting` · `email`; `version_numbers.email` 1, `email_asks` 1 |

**Pass when:** one plain-text question and the run waits for `email`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `automation/automation-run/automation-run.service.ts`

### S-STEP-24 · Phone question

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a comment automation with the phone step on and one wording
- **When** she comments `guide` and taps the hello
- **Then** Instagram gets the question as plain text with no quick replies, and her run waits for `phone`

**Why it matters:** the owner pays for leads. A broken question loses them.

**Before you start:** shared setup. Plan feature `phone_ask` on. New person, new post saved in the app (as S-STEP-01). Comment automation with hello and `steps.phone {on:true, wordings:['Your phone number?']}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` | 200 |
| 3 | Read her rows in `app.instagram_outgoing_messages` | A row `message_type` `phone_question`, `channel` `direct` |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `{recipient:{id}, message:{text:'Your phone number?'}}`, no `quick_replies` |
| 5 | Read her run in `app.automation_runs` | `waiting` · `phone`; `version_numbers.phone_asks` 1 |

**Pass when:** one plain-text question and the run waits for `phone`. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `automation/automation-run/automation-run.service.ts`

### S-STEP-29 · Text message

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message is plain text of exactly 1000 bytes
- **When** she DMs `guide`
- **Then** Instagram gets `{text}` only, whole, not cut

**Why it matters:** Meta refuses longer text. A cut or padded text changes the owner's words.

**Before you start:** shared setup. New person. Live `dm_keyword` automation (keyword `guide`), hello off, one message `{kind:'text', text:<exactly 1000 bytes>, wait_minutes:0}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `{recipient:{id}, message:{text:…}}` with no `attachment` |
| 3 | Compare the text with the saved one | Exactly the 1000-byte text, not cut |

**Pass when:** one `B11` with the whole 1000-byte text. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`

### S-STEP-30 · Text with buttons

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message is text plus one link button
- **When** she DMs `guide`
- **Then** Instagram gets a button template with a `web_url` button (a tracked link when the base URL is set)

**Why it matters:** wrong buttons make the message refused, or send her to a dead link.

**Before you start:** shared setup. New person. `dm_keyword` automation with message `{kind:'text', text:'Our shop', buttons:[{title:'Shop', url:'https://shop.example.com/a'}]}`. The normal run has `LINK_REDIRECT_BASE_URL` unset; the "base set" half runs inside S-STEP-05 (restart mode `link-redirect-base`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `attachment.type` `template`, `payload.template_type` `button`, `payload.text` `Our shop`, `buttons:[{type:'web_url', title:'Shop', url:…}]` |
| 3 | Base unset: look at the `url` and `app.tracked_links` | `url` is `https://shop.example.com/a`; no tracked link row |
| 4 | Base set (the S-STEP-05 run): look at the `url` and `app.tracked_links` | `url` is `https://localhost:3100/l/<code>`; a row with `slot` `button_1` and `target_url` `https://shop.example.com/a` |

**Pass when:** a button template with the right `web_url` button in both modes. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** `{name}` is filled in every button title. `Shop` has no `{name}`, so the title must still be `Shop`.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `instagram-sending/instagram-send-compose.service.ts`

### S-STEP-31 · Text with image

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (B21) | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message is text plus an image
- **When** she DMs `guide`
- **Then** Instagram gets two sends: the image first, then the text

**Why it matters:** Instagram cannot send text and image in one DM. The wrong order shows the text before its picture.

**Before you start:** shared setup. New person. Upload an image: `POST {API}/api/v1/uploads {"purpose":"message-media","for":"organization","organization_id":"<org id>","content_type":"image/png","file_name":"a.png","file_size":<bytes>}` → `<upl id>` and `upload_url`; PUT the file to `upload_url`; `POST {API}/api/v1/uploads/<upl id>/confirm` → 200. Note `last_call_id` from `GET {MOCKGRAM}/test/state` → `<since>`. Then a live `dm_keyword` automation with message `{kind:'text', text:'Look', image_upload_id:'<upl id>'}` (go-live may upload the image ahead: that `B21` counts).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | Read her rows for message 1 in `app.instagram_outgoing_messages` | An `image` row saved first, then the text row; both `channel` `direct` |
| 3 | `GET {MOCKGRAM}/test/calls?since=<since>` | In order: `B21` `POST /<account ig id>/message_attachments`, `B11` `{message:{attachment:{type:'image', payload:{attachment_id}}}}`, then `B11` `{message:{text:'Look'}}` |

**Pass when:** the image goes first, then the text, as two DMs. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`

### S-STEP-32 · Image / audio / file

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready (B21) | ⬜ not run |

**In short**
- **Given** a DM-keyword automation with an image, an audio and a file message
- **When** she DMs `guide`, then a second person does the same
- **Then** each file is uploaded once and sent by its `attachment_id`; the second person gets the same ids with no new upload

**Why it matters:** wrong ids send nothing. Uploading again each time wastes Meta calls.

**Before you start:** shared setup. Two new people. Three uploads (an image, an audio and a PDF file) as in S-STEP-31. Note `<since>` from `GET {MOCKGRAM}/test/state`. Then a live `dm_keyword` automation with messages `{kind:'image', upload_id}`, `{kind:'audio', upload_id}`, `{kind:'file', upload_id}` (go-live may upload the files ahead: those `B21` calls count).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?since=<since>` | Per upload one `B21` with body `{platform:'instagram', message:{attachment:{type:<image, audio or file>, payload:{url:'<signed upload link>', is_reusable:true}}}}`; Mockgram answers `attachment_id` |
| 3 | Look at her `B11` calls | `{recipient:{id}, message:{attachment:{type:<same>, payload:{attachment_id:'<that id>'}}}}` |
| 4 | Read `app.instagram_attachments` | One row per upload |
| 5 | The second person DMs `guide`; read the calls again | No new `B21`; the same `attachment_id` values are sent |

**Pass when:** one upload per file, and every send names the stored id. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `instagram-sending/instagram-attachment/instagram-attachment.service.ts`

### S-STEP-33 · Cards

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message is two cards
- **When** she DMs `guide`
- **Then** Instagram gets a generic template; a card with no button title gets `Visit Link`; card pictures are refused at go-live

**Why it matters:** a card with an empty button or a dead picture link is refused by Meta.

**Before you start:** shared setup. New person. `dm_keyword` automation with message `{kind:'cards', cards:[{title:'Lamp', subtitle:'Brass', url:'https://shop.example.com/lamp'}, {title:'Bowl', url:'https://shop.example.com/bowl', button_title:'Buy'}]}`. Base URL unset; the "base set" half runs inside S-STEP-05.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `attachment.type` `template`, `payload.template_type` `generic`, `elements` = `[{title:'Lamp', subtitle:'Brass', buttons:[{type:'web_url', title:'Visit Link', url}]}, {title:'Bowl', buttons:[{type:'web_url', title:'Buy', url}]}]` |
| 3 | Base set (the S-STEP-05 run): look at the urls | Tracked links with `slot` `card_1` and `card_2` |
| 4 | Add `image_upload_id` to card 1 (`upl_` + 21 letters or digits), then go-live | 409, reason `feature_not_offered` (`card_images`). On a live automation the save itself is refused the same way: 409 `automation_not_ready` with `errors[0]` = `features.card_images` / `feature_not_offered`. (When it is offered later: `image_url` is the upload's signed link; a deleted or unconfirmed upload gives no `image_url`.) |
| 5 | Set card 1's `button_title` to `''`, go live, and a new person DMs `guide` | The `B11` button `title` of card 1 is `Visit Link` |

**Pass when:** a generic template with the right cards and button titles, and card pictures refused. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** `{name}` is filled in every button title, card buttons too. These titles have no `{name}`, so they must stay `Visit Link` and `Buy`.

**Check:** step 5: it is not sure whether an empty `button_title` is refused at save or go-live, or sent as `Visit Link`. The code saves `''` and the send fills a blank title with the default; confirm go-live does not refuse it.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`, `instagram-sending/instagram-send-compose.service.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-STEP-34 · Quick replies

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message has quick replies `Red` and `Blue`
- **When** she DMs `guide`, then taps `Red`
- **Then** Instagram gets text + `quick_replies` with `content_type: text` and payload `<aut>::<run>::<igm>`, and her tap brings the same payload back

**Why it matters:** if the format or the payload is wrong, Instagram refuses it, or we can't read her choice.

**Before you start:** shared setup. New person. `dm_keyword` automation with message `{kind:'quick_replies', text:'Pick one', replies:['Red', 'Blue']}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `{recipient:{id}, message:{text:'Pick one', quick_replies:[{content_type:'text', title:'Red', payload:'<aut_…>::<run_…>::<igm_…>'}, {content_type:'text', title:'Blue', payload:<same>}]}}`; Mockgram's format checks pass |
| 3 | Compare the payload parts in `magnozy_ti` | `igm_…` is this row's `public_id`; `aut_…` and `run_…` are the automation and the run |
| 4 | `POST {MOCKGRAM}/test/act {"type":"quick_reply","user_id":"<her id>","text":"Red"}` | 200; the webhook carries `quick_reply.payload` = that same string |

**Pass when:** the quick replies are in Instagram's format and her tap carries our payload back. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** A quick-reply tap counts as a button tap: her text `Red` is kept, and our payload is never read as her answer. `{name}` is also filled in quick-reply titles (these have none). After step 4, look that her run goes on.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`

### S-STEP-35 · Post

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message shares post `<P>`
- **When** she DMs `guide`
- **Then** Instagram gets a `MEDIA_SHARE` attachment with that post id

**Why it matters:** a wrong id shares the wrong post, or nothing.

**Before you start:** shared setup. New person. A Mockgram post: `POST {MOCKGRAM}/test/posts {"count":1}` → `<P>`. `dm_keyword` automation with message `{kind:'post', media_id:'<P>'}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` `{recipient:{id}, message:{attachment:{type:'MEDIA_SHARE', payload:{id:'<P>'}}}}` |
| 3 | Read her row in `app.instagram_outgoing_messages` | Ends `sent` |

**Pass when:** the post share names `<P>` and ends `sent`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`

### S-STEP-36 · Post "newest"

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a DM-keyword automation whose message shares the `newest` post
- **When** she DMs `guide`, first with stored posts, then with none
- **Then** the newest stored post is shared; with no stored post, the message is skipped and Instagram gets nothing

**Why it matters:** sharing an old or missing post sends people to the wrong content.

**Before you start:** shared setup. `dm_keyword` automation with message `{kind:'post', media_id:'newest'}`. Part 1: two new posts, P1 then P2 (`POST {MOCKGRAM}/test/posts {"count":1}` twice, 1 s apart); another person comments on P1, then on P2, so the app stores both in `app.instagram_media`. Part 2: the account has no stored post: save this account's `app.instagram_media` rows to a file, delete them, and put them back right after (also if the test stops early). Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Part 1: the other person comments on P1, then on P2 (`POST {MOCKGRAM}/test/act {"type":"comment",…}`) | 200 each; `app.instagram_media` has P2 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` | `B11` attachment `{type:'MEDIA_SHARE', payload:{id}}` with the id of the stored post with the latest `published_at` |
| 4 | Part 2: delete the account's `app.instagram_media` rows (row change) | No stored post for the account |
| 5 | A new person DMs `guide` | 200 |
| 6 | Read her `message` row and her calls | Ends `skipped` · `cancelled_by_owner`; no `B11` for it |
| 7 | Put the saved rows back | Same ids are back |

**Pass when:** part 1 shares the newest stored post, part 2 sends nothing. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-compose.service.ts`, `instagram-account/instagram-media/instagram-media.repository.ts`

### S-STEP-42 · Long text with buttons

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** a person with a 60-letter name, and messages near Instagram's text limits that end in `{name}`
- **When** she DMs `guide`
- **Then** her name is cut so each text stays within Instagram's limits, and the owner's own text stays whole

**Why it matters:** Meta refuses text over its limits, so the whole message would be lost.

**Before you start:** shared setup. New person with a 60-letter name: `POST {MOCKGRAM}/test/users {"username":"longname","name":"<60 letters>"}` → `<her id>`. `dm_keyword` automation: message 1 plain text of 990 bytes ending in `{name}`; message 2 text of 630 characters ending in `{name}` with one link button.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` (so her name is saved first) | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>`, message 1 | `B11` `message.text` is at most 1000 bytes; her name is cut, the owner's text is whole |
| 4 | Message 2 | `B11` `attachment.payload.text` is at most 640 characters and at most 1000 bytes |
| 5 | Repeat with Gujarati text (3 bytes a letter) and a new person | The byte limit cuts first |

**Pass when:** every text is within its limit and only her name is cut. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** `{name}` is filled in button titles too, by the same fill. Look that the button title is unchanged and the cut rules above still hold.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts`

### S-STEP-43 · Text with image as the first private reply

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a comment run whose first DM is text plus an image, and her window is closed
- **When** she comments `guide` and the text goes as the private reply
- **Then** only the text goes; no image is sent in the private reply

**Why it matters:** Instagram allows one private reply per comment. An image sent first would use it up, and the text would be refused.

**Before you start:** shared setup. New person who never sent a DM; she follows: `PATCH {MOCKGRAM}/test/users {"id":"<her id>","follows":true}`. New post saved in the app (as S-STEP-01). An image upload `<upl id>` (as S-STEP-31). Comment automation on the post: hello off, follow on, email and phone off; message 1 `{kind:'text', text:'Here you go', image_upload_id:'<upl id>'}`. After go-live, note `last_call_id` from `GET {MOCKGRAM}/test/state` → `<since>` (go-live may upload the image ahead; that `B21` is before `<since>`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?since=<since>` | `B10` says following |
| 3 | Read her rows in `app.instagram_outgoing_messages` | Message 1 goes as the private reply: one row, `channel` `private_reply`; no `image` row |
| 4 | `GET {MOCKGRAM}/test/calls?since=<since>` | One `B11` `{recipient:{comment_id}, message:{text:'Here you go'}}`; no `B21` and no `B11` with an `attachment` |

**Pass when:** only the text goes, as the one private reply. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live on one specific post needs that post saved first, else 409 `target_post_not_found` (save it as in S-STEP-01). Extra `B18` calls after go-live (the 7-day past-comments read) are normal.

**Code:** `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.ts`

### S-FILE-01 · First send of a file uploads it

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready (B21, `bad_param`) | ⬜ not run |

**In short**
- **Given** a DM step with an image, and no stored Instagram id for it on this account
- **When** a person triggers the automation
- **Then** we upload the file once to `message_attachments`, store the `attachment_id`, then send the DM with that id

**Why it matters:** without it, file messages would not reach people, or would upload the file every time.

**Before you start:** shared setup. New person. A `message-media` upload: `POST {API}/api/v1/uploads {"purpose":"message-media","for":"organization","organization_id":"<org id>","content_type":"image/png","file_name":"a.png","file_size":<bytes>}` → `<upl id>`; PUT the file to `upload_url`; `POST {API}/api/v1/uploads/<upl id>/confirm` → 200. So that no id is stored at go-live, first `POST {MOCKGRAM}/test/switches {"error":"bad_param","target":"B21","times":1}` (this replaces the old "delete the row" step: no row change). Then a live `dm_keyword` automation (keyword `guide`) whose message is `{"kind":"image","upload_id":"<upl id>","wait_minutes":0}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Wait for the go-live upload, then read `app.instagram_attachments` | One `B21` answered 400; no row for `<upl id>` |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` (the newest) | `B21` `POST /<account ig id>/message_attachments` with `{"platform":"instagram","message":{"attachment":{"type":"image","payload":{"url":"<presigned>","is_reusable":true}}}}` |
| 4 | Look at Mockgram's answer to that `B21` | `{"attachment_id":"…"}` |
| 5 | Read `app.instagram_attachments` | One row (account, `upload_public_id`, `attachment_id`) |
| 6 | `GET {MOCKGRAM}/test/calls?user=<her id>`, then her row in `app.instagram_outgoing_messages` | The `B11` names that `attachment_id`; the row is `sent` |

**Pass when:** one upload, the id is stored, and the DM names it. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-attachment/instagram-attachment.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-FILE-02 · Stored attachment id is reused

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** the file of S-FILE-01 already has a stored `attachment_id`
- **When** a second person triggers the same automation
- **Then** there is no upload call; the DM names the stored id

**Why it matters:** without it, every send would upload again and waste Meta calls and time.

**Before you start:** shared setup. S-FILE-01 done (the row is stored). A second new person `<second id>`. Note `last_call_id` from `GET {MOCKGRAM}/test/state` → `<since>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<second id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?since=<since>` | No `B21` (`message_attachments`); the `B11` names the stored `attachment_id` |

**Pass when:** no upload, and the stored id is sent. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-attachment/instagram-attachment.service.ts`

### S-FILE-03 · Another account uploads again

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (B21, `bad_param`) | ⬜ not run |

**In short**
- **Given** the same file is used by automations on two accounts of one team, and account 1 already sent it
- **When** a person triggers account 2's automation
- **Then** account 2 uploads the file again and stores its own id

**Why it matters:** without it, account 2 would send an id Meta gave to account 1, and Meta would refuse it.

**Before you start:** shared setup. Two accounts connected to the same team (needs a plan with 2 accounts: plan change, ask first). The same upload in a live automation on each. On account 2's Mockgram, `POST {MOCKGRAM}/test/switches {"error":"bad_param","target":"B21","times":1}` before its go-live, so it stores no id ahead. Runs alone.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Account 1 sends the file (as S-FILE-01) | Its row is in `app.instagram_attachments` |
| 2 | A person DMs `guide` to account 2 (`POST {MOCKGRAM}/test/act {"type":"dm",…}` on account 2's Mockgram) | 200 |
| 3 | Account 2's `GET {MOCKGRAM}/test/calls` | A new `B21` `POST /<account 2 ig id>/message_attachments` |
| 4 | Read `app.instagram_attachments` | A second row with account 2's `channel_account_id` |

**Pass when:** account 2 makes its own upload and stores its own id. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-attachment/instagram-attachment.service.ts`

### S-FILE-05 · Attachment type by content type

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (B21) | ⬜ not run |

**In short**
- **Given** one upload per file type: png, jpeg, aac, mp4 audio, m4a, wav, mp4 video, pdf
- **When** each is sent
- **Then** the upload names `image`, `audio` or `file` as Instagram expects

**Why it matters:** a wrong type makes Meta refuse the file or show it wrong.

**Before you start:** shared setup. One confirmed `message-media` upload per type (as S-FILE-01): `image/png`, `image/jpeg`, `audio/aac`, `audio/mp4`, `audio/x-m4a`, `audio/wav`, `video/mp4`, `application/pdf`; each in a live DM step. No stored rows: `POST {MOCKGRAM}/test/switches {"error":"bad_param","target":"B21","times":8}` before go-live.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Trigger a send of each file (`POST {MOCKGRAM}/test/act {"type":"dm",…}`) | 200 each |
| 2 | `GET {MOCKGRAM}/test/calls`: the `message_attachments` (`B21`) body `message.attachment.type` | `image` for png and jpeg; `audio` for aac, mp4, m4a, wav and `video/mp4`; `file` for pdf |

**Pass when:** every type maps as above. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-FILE-07 · Upload refused by Graph

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready (`bad_param`) | ⬜ not run |

**In short**
- **Given** a file with no stored id, and Instagram refuses the upload 3 times
- **When** a person triggers the automation
- **Then** each refusal uses one try; after the 3rd the message ends `failed` · `attachment_failed` and is not counted

**Why it matters:** without it, a file Meta will not take would be tried forever, or counted as sent.

**Before you start:** shared setup. As S-FILE-01 (no stored row). Note this account's month count in `app.message_month_counts`. Then `POST {MOCKGRAM}/test/switches {"error":"bad_param","target":"B21","times":3}` (400 code 100).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | After the 1st and 2nd refusal, read her row and `app.instagram_send_attempts` | Back to `waiting`, `tries` 1, then 2; `result_group` `attachment` |
| 3 | After the 3rd refusal | `status` `failed`, `reason` `attachment_failed` |
| 4 | Read `app.message_month_counts` again | Not changed |

**Pass when:** 3 tries, then `failed` · `attachment_failed`, not counted. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-FILE-08 · Upload error that stops sending

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (`token_expired`) | ⬜ not run |

**In short**
- **Given** a file with no stored id, and the upload answers code 190 (token refused)
- **When** a person triggers the automation
- **Then** it is read as a login stop, not a file error: the message waits with no used try

**Why it matters:** without it, a dead token would look like a bad file, and messages would end instead of waiting for the reconnect.

**Before you start:** shared setup. As S-FILE-01 (no stored row). Then `POST {MOCKGRAM}/test/switches {"error":"token_expired","target":"B21","times":1}`. Own account. Connect the account again at the end.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls` | `B21` answered 400 code 190 |
| 3 | Read `app.instagram_send_attempts` | `result_group` `login_expired` (not `attachment`) |
| 4 | Read her row and the account | Back to `waiting`, `tries` unchanged; the account's login stop starts (no more sends until it is fixed) |

**Pass when:** the 190 is read as a login stop and the message waits. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-FILE-09 · Upload answer without an id

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** a file with no stored id, and the upload answers 200 with no `attachment_id` (or one of 1,025 characters)
- **When** a person triggers the automation
- **Then** it is handled as a file error: tries are used, then `failed` · `attachment_failed`, and no id is stored

**Why it matters:** without it, a broken Meta answer would make the save fail, or store an id that can never work.

**Before you start:** shared setup. As S-FILE-01 (no stored row). Run A: `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B21","times":3,"custom":{"status":200,"body":"{}"}}`. Run B (new person): the same, with `body` = `{"attachment_id":"<1,025 characters>"}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Run A: `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | Read her row and `app.instagram_send_attempts` | Back to `waiting` with `tries` + 1 (`result_group` `attachment`); after 3 such answers it ends `failed` · `attachment_failed` |
| 3 | Read `app.instagram_attachments` | No row saved |
| 4 | Run B with a new person, then steps 2–3 again | The same results |

**Pass when:** both runs end `failed` · `attachment_failed` with no stored id. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-graph.client.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-FILE-12 · Stored attachment id no longer accepted

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** a stored `attachment_id`, and Instagram refuses a DM with it (400 code 100: it forgot the file)
- **When** a person triggers the automation
- **Then** the stored id is dropped, and the next send uploads the file again

**Why it matters:** without it, once Meta forgets a file, every later send of that step keeps using a dead id.

**Before you start:** shared setup. As S-FILE-02: a stored `attachment_id` (from the go-live upload; no refuse switch). A new person `<her id>`. `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","user_id":"<her id>","times":1,"custom":{"status":400,"code":100,"type":"OAuthException","message":"(#100) The attachment_id is not valid"}}`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"guide"}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | Her `B11` answered 400 code 100 |
| 3 | Read `app.instagram_send_attempts` for that attempt | `result_group` `attachment` |
| 4 | Read `app.instagram_attachments` for the file | No row holds the old `attachment_id` any more (a new row for the same file may already be there: the retry uploads again at once) |
| 5 | A second new person DMs `guide`; read the call log | A new `B21` comes after the refused `B11` and before the next `B11` with the file |

**Pass when:** the old id is dropped and the file is uploaded again. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** Meta has not named its real code for a forgotten file. The app reads any plain code 100 on a stored id as "file forgotten"; confirm it once on a real account.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-attachment/instagram-attachment.service.ts`

### S-CMOD-01 · Reply to a comment from the comment inbox

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** a person commented on a post
- **When** the team replies to that comment through the API
- **Then** Instagram gets one public reply under her comment, and a repeat with the same key sends nothing new

**Why it matters:** a public reply is seen by everyone under the post. A wrong call shows nothing; a double call posts it twice.

**Before you start:** shared setup. A fake person `<her id>`. A post: `POST {MOCKGRAM}/test/posts {"count":1}` → `<post id>`. No website page uses this route yet: call the API directly.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post id>","text":"how much?"}` | 200, `comment_id` → `<her comment id>` |
| 2 | `GET {API}/api/v1/app/social/instagram/accounts/<cha id>/comments?media_id=<post id>` | Her comment is there; its `id` (`igco_…`) → `<igco id>`; `reply_state` `none` |
| 3 | `POST {API}/api/v1/app/social/instagram/accounts/<cha id>/comments/<igco id>/replies {"text":"DM us for the price"}` + `X-Idempotency-Key: cmod-01-a` | 200, `reply_state` `team` |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B12` `POST /<her comment id>/replies` with body `{message:'DM us for the price'}`, answered 200 with an `id` |
| 5 | Repeat step 3 with the same key | Same answer; still one `B12` |

**Pass when:** exactly one `B12` with the right text, and the comment is `team`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-account/instagram-comment/instagram-comment.routes.ts`, `instagram-account/instagram-comment/instagram-comment.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CMOD-02 · Hide a comment, then unhide it

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** a person commented on a post
- **When** the team hides the comment, then shows it again
- **Then** Instagram gets `hide=true`, then `hide=false`, once each; a repeat of the same action makes no call

**Why it matters:** if the call is wrong, the comment stays visible (or hidden) on Instagram while our inbox says the opposite.

**Before you start:** shared setup. A fake person `<her id>`, a post `<post id>`, and her comment in our inbox `<igco id>` (steps 1–2 of S-CMOD-01). No website page uses this route yet: call the API directly.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {API}/api/v1/app/social/instagram/accounts/<cha id>/comments/<igco id>/hide` (no body) | 200, `is_hidden` true |
| 2 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B20` `POST /<her comment id>` with `hide=true`, answered `{success:true}` |
| 3 | Repeat step 1 | 200, still hidden; no new `B20` |
| 4 | `POST {API}/api/v1/app/social/instagram/accounts/<cha id>/comments/<igco id>/unhide` (no body) | 200, `is_hidden` false |
| 5 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One new `B20` with `hide=false`, answered `{success:true}` |
| 6 | Repeat step 4 | 200, still shown; no new `B20` |

**Pass when:** one `B20` per real change, with the right `hide` value. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-account/instagram-comment/instagram-comment.routes.ts`, `instagram-account/instagram-comment/instagram-comment.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CMOD-03 · Delete a comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Low | Needs change: answer `DELETE /{comment}` with `{success:true}`, mark the comment deleted, and log the call with its own short name | ⬜ not run |

**In short**
- **Given** a person commented on a post
- **When** the team deletes the comment through the API
- **Then** Instagram gets one `DELETE /{comment id}`, the app answers 204, and the comment leaves our inbox

**Why it matters:** if the delete call is wrong, the comment stays on Instagram while our inbox hides it.

**Before you start:** shared setup. A fake person `<her id>`, a post `<post id>`, and her comment in our inbox `<igco id>` (steps 1–2 of S-CMOD-01). Note `last_call_id` from `GET {MOCKGRAM}/test/state` → `<since>`. No website page uses this route yet: call the API directly.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `DELETE {API}/api/v1/app/social/instagram/accounts/<cha id>/comments/<igco id>` | 204 |
| 2 | `GET {MOCKGRAM}/test/calls?since=<since>` | One `DELETE /<her comment id>`, answered 200 `{success:true}` |
| 3 | `GET {API}/api/v1/app/social/instagram/accounts/<cha id>/comments?media_id=<post id>` | Her comment is not listed |
| 4 | Repeat step 1 | 404 `instagram_comment_not_found`; no new Graph call |

**Pass when:** one real delete call, 204, and the comment is gone. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** today Mockgram logs this call as `??` and answers 400 code 100 subcode 33 "Unsupported delete request". The app reads 100/33 as "already gone" and still answers 204, so steps 1 and 3 pass by luck. Step 2 is the real check, and it fails until Mockgram changes.

**Code:** `instagram-account/instagram-comment/instagram-comment.routes.ts`, `instagram-account/instagram-comment/instagram-comment.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-ICE-01 · Starter automation goes live

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready (B15) | ⬜ not run |

**In short**
- **Given** an account with no live starter-question automation
- **When** the team puts a `starter_question` automation live with the question `What are your prices?`
- **Then** Instagram gets one `messenger_profile` POST with that question and payload `starter:<aut id>`

**Why it matters:** starter questions are what people see when they open a new chat. A wrong body means Instagram shows none, or a tap names no automation.

**Before you start:** shared setup. A fake person `<her id>`. The team's plan has `starter_questions`. No other live starter automation on this account (the list holds every live one, oldest first, at most 4). Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {API}/api/v1/app/automations {"channel_account_id":"<cha id>","name":"TI starter","trigger_type":"starter_question","starter_questions":["What are your prices?"],"steps":{"messages":[{"kind":"text","wait_minutes":0,"text":"Here are our prices"}]}}` | 200 or 201 → `<aut id>` |
| 2 | `GET {MOCKGRAM}/test/state` | Note `last_call_id` → `<since>`; `account.ice_breakers` is `null` |
| 3 | `POST {API}/api/v1/app/automations/<aut id>/go-live` | 200 |
| 4 | Wait up to 30 s, then `GET {MOCKGRAM}/test/calls?since=<since>` | One `B15` `POST /<account ig id>/messenger_profile` with body `{platform:'instagram', ice_breakers:[{locale:'default', call_to_actions:[{question:'What are your prices?', payload:'starter:<aut id>'}]}]}`, answered 200 `{result:'success'}` |
| 5 | `GET {MOCKGRAM}/test/state` | `account.ice_breakers` holds the question with payload `starter:<aut id>` |
| 6 | `POST {MOCKGRAM}/test/act {"type":"starter_tap","user_id":"<her id>","question":"What are your prices?"}` | 200; `GET {MOCKGRAM}/test/calls?user=<her id>`: one `B11` with text `Here are our prices` |

**Pass when:** one `B15` POST with the right body, Mockgram holds the question, and a tap starts the automation. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** step 1: the exact answer status of the create call, and that the demo team's plan still has `starter_questions` (go-live refuses it otherwise).

**Code:** `instagram-account/workers/instagram-account-tasks.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`, `automation/automation.service.ts`

### S-ICE-02 · Last starter automation off

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready (B15) | ⬜ not run |

**In short**
- **Given** one live starter-question automation, and Instagram holds its question
- **When** the team pauses it, and later deletes it
- **Then** each time Instagram gets one `messenger_profile` DELETE for `ice_breakers`, and the questions are gone

**Why it matters:** if we don't remove them, people still see questions that start nothing.

**Before you start:** shared setup. S-ICE-01 done: `<aut id>` is live and `account.ice_breakers` is set. It is the only live starter automation on this account. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Wait 11 s after go-live (a change within 10 s answers 409 `automation_recently_changed`). `GET {MOCKGRAM}/test/state` | Note `last_call_id` → `<since>` |
| 2 | `POST {API}/api/v1/app/automations/<aut id>/pause {"mode":"keep"}` | 200 |
| 3 | Wait up to 30 s, then `GET {MOCKGRAM}/test/calls?since=<since>` | One `B15` `DELETE /<account ig id>/messenger_profile?platform=instagram` with body `{fields:['ice_breakers']}`, answered 200 `{result:'success'}` |
| 4 | `GET {MOCKGRAM}/test/state` | `account.ice_breakers` is `null` |
| 5 | Wait 11 s. `POST {API}/api/v1/app/automations/<aut id>/go-live` | 200; one new `B15` POST (as S-ICE-01 step 4) |
| 6 | Wait 11 s. Note `<since>` again. `DELETE {API}/api/v1/app/automations/<aut id>` | 2xx |
| 7 | Wait up to 30 s, then `GET {MOCKGRAM}/test/calls?since=<since>` and `GET {MOCKGRAM}/test/state` | One `B15` DELETE as in step 3; `account.ice_breakers` is `null` |

**Pass when:** pause and delete each send one `B15` DELETE, and Mockgram holds no question. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-account/workers/instagram-account-tasks.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`, `automation/automation.service.ts`

### S-INBOX-01 · Team text reply from the inbox

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready | ⬜ not run |

**In short**
- **Given** a person sent the DM `hi`
- **When** the team replies `Thanks, we got it` from the inbox
- **Then** Instagram gets it once, in the right format, and the chat shows it once

**Why it matters:** the inbox is how the team talks to customers. A wrong format means Instagram refuses it and she gets nothing. A double send is spam.

**Before you start:** shared setup done. A fake person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat is there → `<conv id>` |
| 3 | `POST {API}/api/v1/app/social/instagram/conversations/<conv id>/messages {"text":"Thanks, we got it"}` + `X-Idempotency-Key: inbox-01-a` | 200, `sent`, has an Instagram id |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | 1 `B11` with `{recipient:{id}, message:{text}}`, all checks ok |
| 5 | Wait 2 s, then `GET …/conversations/<conv id>/messages` | The reply shows once |
| 6 | Repeat step 3 with the same key | Same answer, still 1 `B11` |

**Pass when:** all 6 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`

### S-INBOX-02 · Team file reply: upload, then send

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | High | Ready (B21) | ⬜ not run |

**In short**
- **Given** a person sent the DM `hi`
- **When** the team replies from the inbox with an image and the text `Here is the photo`
- **Then** Instagram gets one upload, then the image by its `attachment_id`, then the text, each once

**Why it matters:** Instagram takes a file only by an uploaded id, and one DM holds a file or a text, not both. A wrong order or format means she gets nothing.

**Before you start:** shared setup. A fake person `<her id>`. An image upload: `POST {API}/api/v1/uploads {"purpose":"message-media","for":"organization","organization_id":"<org id>","content_type":"image/png","file_name":"a.png","file_size":<bytes>}` → `<upl id>`; PUT the file to `upload_url`; `POST {API}/api/v1/uploads/<upl id>/confirm` → 200.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat is there → `<conv id>` |
| 3 | `GET {MOCKGRAM}/test/state` | Note `last_call_id` → `<since>` |
| 4 | `POST {API}/api/v1/app/social/instagram/conversations/<conv id>/messages {"upload_id":"<upl id>","text":"Here is the photo"}` + `X-Idempotency-Key: inbox-02-a` | 200, `sent`, has an Instagram id |
| 5 | `GET {MOCKGRAM}/test/calls?since=<since>` | In order: 1 `B21` `{platform:'instagram', message:{attachment:{type:'image', payload:{url, is_reusable:true}}}}` answered `{attachment_id}`; 1 `B11` `{recipient:{id:'<her id>'}, message:{attachment:{type:'image', payload:{attachment_id:'<that id>'}}}}`; 1 `B11` `{recipient:{id:'<her id>'}, message:{text:'Here is the photo'}}`; all checks ok |
| 6 | Repeat step 4 with the same key | Same answer; no new `B21` or `B11` |
| 7 | Send the same upload again, no text, key `inbox-02-b` | 200; one new `B11` with the same `attachment_id`; no new `B21` |

**Pass when:** one upload, the file first, then the text, and no double send. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`, `instagram-sending/instagram-attachment/instagram-attachment.service.ts`

### S-INBOX-06 · React to her message, then take it back

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a person sent the DM `hi`
- **When** the team hearts her message, then takes the heart back
- **Then** Instagram gets one `react` with `love`, then one `unreact`, both naming her message

**Why it matters:** a reaction with a wrong message id or shape is refused, and she sees nothing.

**Before you start:** shared setup. A fake person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200, `message_id` → `<her mid>` |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations`, then `GET …/conversations/<conv id>/messages` | Her chat → `<conv id>`; her message `hi` → its `id` `<msg id>` |
| 3 | `POST {API}/api/v1/app/social/instagram/conversations/<conv id>/messages/<msg id>/reactions {"emoji":"love"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B11` `{recipient:{id:'<her id>'}, sender_action:'react', payload:{message_id:'<her mid>', reaction:'love'}}`, no `message` key, answered 200 |
| 5 | `POST …/messages/<msg id>/reactions {"action":"unreact"}` | 200 |
| 6 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One new `B11` `{recipient:{id:'<her id>'}, sender_action:'unreact', payload:{message_id:'<her mid>'}}`, answered 200 |

**Pass when:** one `react` and one `unreact`, both with her message id. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-INBOX-07 · Mark as seen only when the setting is on

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 2. We send to Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a person sent the DM `hi`
- **When** the team opens her chat, first with "mark as seen when opened" off, then on
- **Then** Instagram gets no `mark_seen` while it is off, and one `mark_seen` when it is on

**Why it matters:** a seen mark the owner did not want tells her someone read her message. A wrong shape is refused.

**Before you start:** shared setup. A fake person `<her id>`. Turn the setting back off at the end.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` | Her chat → `<conv id>` |
| 3 | `PATCH {API}/api/v1/app/social/instagram/accounts/<cha id>/settings {"is_mark_seen_on_open_enabled":false}` | 200 |
| 4 | `POST {API}/api/v1/app/social/instagram/conversations/<conv id>/read {}` | 200 |
| 5 | `GET {MOCKGRAM}/test/calls?user=<her id>` | No `B11` with `sender_action:'mark_seen'` |
| 6 | `PATCH …/accounts/<cha id>/settings {"is_mark_seen_on_open_enabled":true}` | 200 (not 422 `feature_not_offered`, not 403 `plan_lacks_feature`) |
| 7 | `POST …/conversations/<conv id>/read {}` | 200 |
| 8 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B11` `{recipient:{id:'<her id>'}, sender_action:'mark_seen'}`, no `message` key, answered 200 |
| 9 | `PATCH …/accounts/<cha id>/settings {"is_mark_seen_on_open_enabled":false}` | 200 |

**Pass when:** no `mark_seen` while off, exactly one when on. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** step 6: `mark_seen` needs the plan feature `mark_seen` and the `instagram_manage_messages` permission; confirm the demo team's plan has it.

**Code:** `instagram-conversation/instagram-conversation.routes.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`, `instagram-account/instagram-account-settings/instagram-account-settings.routes.ts`

---

## 3. Instagram answers us (75)

Instagram's errors, limits, 24-hour window, usage headers.

### S-META-01 · Token expired (190 / 463)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`token_expired`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and the account sends fine
- **When** Instagram answers her DM with code 190 / 463 (token expired)
- **Then** all sending stops, the account shows `error`, and her DM waits (no try used) until the owner reconnects

**Why it matters:** without this, the app keeps calling Meta with a dead token. Every DM is lost, and the owner is never told to reconnect.

**Before you start:** shared setup. `TI DM price` live. No lane stop on the account. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"token_expired","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}`. Wait 5 s | Mockgram answered her `B11` with 400 `{"error":{"code":190,"error_subcode":463,"type":"OAuthException","message":"Error validating access token: Session has expired."}}` |
| 3 | In `magnozy_ti`: her row in `app.instagram_outgoing_messages` and her `app.instagram_send_attempts` row | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `login_expired`, `error_code` `190`, `error_subcode` `463` |
| 4 | Read `app.channel_connections` and `app.channel_accounts` | Connection `status` `error`, `last_check_error` `auth (code 190, subcode 463, HTTP 400)`. Account `connection_status` `error` |
| 5 | Read `app.instagram_send_lanes`. `GET {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/sending-status` | All 4 lanes (`slow`, `reply`, `fast`, `broadcast`): `stop_reason` `login_expired`, `stop_until` null. The route shows the same stop on every lane |
| 6 | Wait 2 min. `GET {MOCKGRAM}/test/calls` | No new `B11` (nothing is sent while the token is dead) |
| 7 | Reconnect the account: `node mockgram/setup.js` | The `login_expired` stops end |
| 8 | Wait up to 7 min. `GET {MOCKGRAM}/test/calls?user=<her id>` | A new `B11` with 200 for her (held DMs go out spread over 5 min). Her DM `status` `sent` |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`, `instagram-sending/instagram-send-core.service.ts`

### S-META-02 · Token dead (190, no subcode)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`token_dead`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and the account sends fine
- **When** Instagram answers her DM with code 190 and no subcode (token killed)
- **Then** sending stops the same way as for an expired token, until the owner reconnects

**Why it matters:** a token Meta killed (password change, app removed) must stop all sending the same way as an expired one. Else DMs are lost silently.

**Before you start:** shared setup. `TI DM price` live. No lane stop on the account. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"token_dead","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | Mockgram answered her `B11` with 400 `{"error":{"code":190,"type":"OAuthException","message":"Invalid OAuth access token - Cannot parse access token"}}` (no `error_subcode`) |
| 3 | In `magnozy_ti`: her DM and its attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `login_expired`, `error_code` `190`, `error_subcode` null |
| 4 | Read `app.channel_connections` and `app.channel_accounts` | Connection `status` `error`, `last_check_error` `auth (code 190, HTTP 400)`. Account `connection_status` `error` |
| 5 | Read `app.instagram_send_lanes` | All 4 lanes: `stop_reason` `login_expired`, `stop_until` null |
| 6 | Reconnect the account: `node mockgram/setup.js`. Wait up to 7 min | A new `B11` with 200 for her. Her DM `status` `sent` |

**Pass when:** all 6 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-META-03 · Token dead on a read (190 on B16 and B10)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`token_dead` on `B16` and `B10`) | ⬜ not run |

**In short**
- **Given** the account is connected
- **When** Instagram answers a read (the message-access check, or the follow check) with code 190
- **Then** the app treats it as a dead token: the connection breaks; it is never read as "access off" or "not following"

**Why it matters:** if a dead token were read as "access off" or "not following", the owner would get the wrong fix and the person the wrong next step.

**Before you start:** shared setup. No message-access check in the last 60 s (inside 60 s the route answers the stored value and does not call Instagram). `TI comment guide` live with its hello and follow steps on. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"token_dead","target":"B16","times":1}` | 200 |
| 2 | `POST {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/message-access-checks` (team Bearer token, no body) | Mockgram answered `B16` (`GET /{ig_id}/conversations`) with 400 `{"error":{"code":190,"type":"OAuthException","message":"Invalid OAuth access token - Cannot parse access token"}}`. The route answers `409`, reason `instagram_not_connected` (not `200` with `off`) |
| 3 | In `magnozy_ti`: `app.instagram_accounts` and `app.channel_connections` | `message_access` did not change to `off`. Connection `status` `error`, `last_check_error` `auth (code 190, HTTP 400)` |
| 4 | Reconnect the account: `node mockgram/setup.js` | Connected again, no lane stop |
| 5 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<GUIDE post id>","text":"guide"}` | Her hello (private reply, `B11`) is sent with 200 |
| 6 | `POST {MOCKGRAM}/test/switches {"error":"token_dead","target":"B10","times":1,"user":"<her id>"}`, then `POST {MOCKGRAM}/test/act {"type":"tap","user_id":"<her id>"}` | The follow check (`B10`) gets 400 code 190 |
| 7 | In `magnozy_ti`: her follow check message (`message_type` `follow_check`) and its attempt | Message `status` `waiting`. Attempt `result_group` `login_expired`, `error_code` `190`. Connection `status` `error` |
| 8 | Wait 5 s. Read her messages | No `follow_request` message: her run does not move on as "not following" |
| 9 | Clean-up: reconnect (`node mockgram/setup.js`) | Connected again |

**Pass when:** all 9 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-graph.client.ts`, `instagram-account/instagram-account-message-access.service.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-04 · Permission removed (code 10 or 200)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`permission_missing`, `perm_200`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers DMs with a permission error (code 10 with no listed subcode, or 200–299) for 3 different people in a row
- **Then** each DM fails `wrong_permission`, and after the 3rd person every lane stops until the owner reconnects

**Why it matters:** a removed permission makes every send to everyone break. Without the 3-people stop, the app would burn through the whole queue.

**Before you start:** shared setup. `TI DM price` live. No lane stop. 6 new people (persons 1–6). One good DM first, so earlier errors don't count. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"B11","times":1,"user":"<person 1>"}`. Person 1 DMs `price` (`POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1>","text":"price"}`) | Mockgram answered `B11` with 400 `{"error":{"code":10,"type":"OAuthException","message":"Application does not have permission for this action"}}` |
| 2 | In `magnozy_ti`: person 1's DM and attempt | DM `status` `failed`, `reason` `wrong_permission`. Attempt `result_group` `wrong_permission`. No lane stop yet. `app.channel_connections.status` stays `connected` |
| 3 | Same switch and DM for person 2, then person 3 (wait 5 s each) | Both DMs `failed` / `wrong_permission`. After person 2 there is still no stop |
| 4 | After person 3: read `app.instagram_send_lanes` and `app.instagram_send_stops` | All 4 lanes: `stop_reason` `wrong_permission`, `stop_until` null. A new `app.instagram_send_stops` row with `reason` `wrong_permission` |
| 5 | Reconnect (`node mockgram/setup.js`), then one good DM | The `wrong_permission` stops end |
| 6 | Steps 1–4 again for persons 4–6 with `{"error":"perm_200","target":"B11","times":1,"user":"<person N>"}` | Mockgram answers `B11` with 400 `{"error":{"code":200,"type":"OAuthException","message":"(#200) Permissions error"}}`. Same results as steps 2–4 |
| 7 | Contrast: one person DMs `price` 3 times with the switch on each time | No stop (it needs 3 different people in a row) |
| 8 | Clean-up: reconnect (`node mockgram/setup.js`) | Connected, no lane stop |

**Pass when:** all 8 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** step 7 needs `TI DM price` to start again for the same person each time; if it does not, fewer than 3 DMs go out and the contrast proves nothing.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-send-core.service.ts`

### S-META-05 · 24-hour window closed (10 / 2534022)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`outside_window`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers her DM with 10 / 2534022 (the 24-hour window is closed)
- **Then** her DM is skipped `window_closed`, never retried, no stop starts, and the account stays `connected`

**Why it matters:** a message past the window can never go. Retrying wastes calls, and reading code 10 as "permission removed" would stop the whole account.

**Before you start:** shared setup. `TI DM price` live. A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"outside_window","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | Mockgram answered `B11` with 400 `{"error":{"code":10,"error_subcode":2534022,"type":"OAuthException","message":"This message is sent outside of allowed window."}}` |
| 3 | In `magnozy_ti`: her DM, its attempt, and her row in `app.automation_runs` | DM `status` `skipped`, `reason` `window_closed`. Attempt `result_group` `window_closed`. Run `status` `cancelled`, `cancel_reason` `window_closed` |
| 4 | Wait 2 min. `GET {MOCKGRAM}/test/calls?user=<her id>` | Only one `B11` for her (no retry) |
| 5 | Read `app.instagram_send_lanes` and `app.channel_connections` | No lane stop. Connection `status` `connected` (code 10 here is not a token break) |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-META-06 · 24-hour window closed, Messenger code (10 / 2018278)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`window_closed_2018278`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers her DM with 10 / 2018278 (Messenger's "outside the window" code)
- **Then** it is read the same as 10 / 2534022: skipped `window_closed`, no retry, no stop

**Why it matters:** Meta uses this Messenger code for the same closed window. Without its row it would count as `wrong_permission` and could stop all lanes.

**Before you start:** shared setup. `TI DM price` live. A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"window_closed_2018278","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | Mockgram answered `B11` with 400 `{"error":{"code":10,"error_subcode":2018278,"type":"OAuthException","message":"Message sent outside of allowed window."}}` |
| 3 | In `magnozy_ti`: her DM, its attempt, her run | DM `status` `skipped`, `reason` `window_closed`. Attempt `result_group` `window_closed`. Run `status` `cancelled`, `cancel_reason` `window_closed` |
| 4 | Wait 2 min. `GET {MOCKGRAM}/test/calls?user=<her id>` | Only one `B11` for her |
| 5 | Read `app.instagram_send_lanes` and `app.channel_connections` | No lane stop. Connection `status` `connected` |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-META-07 · 500 on a private reply (fence off)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`down`, `custom`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and `SEND_FENCE_ENABLED` is off
- **When** Instagram answers her private reply with HTTP 500 four times
- **Then** the app tries again after 1, 5 and 15 min, then ends the message `failed` · `tries_used_up`

**Why it matters:** a private reply is her only first DM. One Meta hiccup must not lose it, but endless retries must not happen either.

**Before you start:** shared setup. `TI comment guide` live. `SEND_FENCE_ENABLED` off (the default). A new person `<her id>` who never DMed the account. Don't run it beside other 500 / 502 / timeout tests. Note: 3 `try_later` in a row also start an `instagram_down` stop (5 min, all lanes, see S-META-50), so a gap can be longer than 1 / 5 / 15 min. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":4,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<GUIDE post id>","text":"guide"}` | Mockgram answered her private reply (`B11` with `recipient.comment_id`) with 500 `{"error":{"code":2,"type":"OAuthException","message":"An unexpected error has occurred. Please retry your request later."}}` |
| 3 | In `magnozy_ti`: her message (`channel` `private_reply`) and its attempt | `status` `waiting`, `tries` `1`, `not_before` ≈ the attempt + 1 min. Attempt `result_group` `try_later`, `http_status` `500` |
| 4 | Wait for try 2 | 2nd `B11`, again 500. `tries` `2`, `not_before` ≈ + 5 min |
| 5 | Wait for try 3 | 3rd `B11`, again 500. `tries` `3`, `not_before` ≈ + 15 min |
| 6 | Wait for try 4. `GET {MOCKGRAM}/test/calls?user=<her id>` | 4th `B11`: message `status` `failed`, `reason` `tries_used_up`. 4 `B11` calls for her in all. Her run `status` `failed`. No public reply (`B12`) |
| 7 | Optional, 500 with no Meta code: steps 1–6 with a new person and `{"error":"custom","target":"B11","times":4,"user":"<new person>","custom":{"status":500,"body":{"error":{"message":"Internal error"}}}}` | Same results as steps 3–6 |

**Pass when:** all checks of steps 1–6 hold (and step 7, if run). **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Fast DMs go first. While a fast DM is due on the account, the slow lane (private replies) waits, up to 2 min, so a retry can come later than 1 / 5 / 15 min. Judge the gaps by the stored `not_before`, and keep other DMs off this account during the test.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-META-08 · 500 on a private reply, fence on

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`down`) | ⬜ not run |

**In short**
- **Given** the app runs with `SEND_FENCE_ENABLED=true` and `TI comment guide` is live
- **When** Instagram answers her private reply with HTTP 500
- **Then** the message becomes `unknown` and is never sent again

**Why it matters:** a 5xx may still have delivered the DM. With the fence on, a resend could send her the same first DM twice.

**Before you start:** shared setup. `TI comment guide` live. A new person `<her id>`. Don't run it beside other 500 / 502 / timeout tests. Restart mode: send-fence (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<GUIDE post id>","text":"guide"}` | Mockgram answered her private reply (`B11`) with 500 `{"error":{"code":2,"type":"OAuthException","message":"An unexpected error has occurred. Please retry your request later."}}` |
| 3 | In `magnozy_ti`: her message (`channel` `private_reply`) and its attempt | `status` `unknown`. Attempt `result_group` `try_later`, `http_status` `500` |
| 4 | Wait 2 min (past the 1-min retry of the fence-off case). `GET {MOCKGRAM}/test/calls?user=<her id>` | Still one `B11` for her. The message stays `unknown` (Mockgram sends no echo for a call it refused) |
| 5 | Same call log | No public reply (`B12`) for this comment |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-09 · 500 on a direct DM

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`down`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers her direct DM with HTTP 500
- **Then** the DM becomes `unknown` (one try used) and is never sent again

**Why it matters:** a direct DM that got a 5xx may have arrived. Resending risks a double DM to a real person.

**Before you start:** shared setup. `TI DM price` live. A new person `<her id>`. One good DM first (3 `try_later` / `no_answer` in a row start `instagram_down`, see S-META-50). Don't run it beside other 500 / 502 / timeout tests.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | Mockgram answered `B11` with 500 `{"error":{"code":2,"type":"OAuthException","message":"An unexpected error has occurred. Please retry your request later."}}` |
| 3 | In `magnozy_ti`: her DM (`channel` `direct`) and its attempt | `status` `unknown`, `tries` `1`. Attempt `result_group` `try_later`, `http_status` `500` |
| 4 | Wait 2 min. `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B11` for her. Her DM stays `unknown` |
| 5 | Read `app.instagram_send_lanes` | No lane stop after this single error |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-10 · 502 with a plain-text body

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`bad_gateway`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live
- **When** Instagram (a gateway) answers with HTTP 502 and plain text, no JSON
- **Then** it is read like a 500 (`try_later`): a direct DM becomes `unknown`, a private reply is tried again after 1 min

**Why it matters:** gateways answer 502 with plain text. It must read like a 500, not crash the reader or count as a bad message.

**Before you start:** shared setup. `TI DM price` and `TI comment guide` live. Two new people (person 1, person 2; person 2 never DMed). One good DM first (avoid 3 errors in a row). Don't run it beside other 500 / 502 / timeout tests.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"bad_gateway","target":"B11","times":1,"user":"<person 1>"}`. Person 1 DMs `price` | Mockgram answered `B11` with 502, `Content-Type: text/plain`, body `Bad Gateway` |
| 2 | In `magnozy_ti`: person 1's DM and attempt | DM `status` `unknown`. Attempt `result_group` `try_later`, `http_status` `502`, `error_code` null |
| 3 | Same switch for person 2. `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 2>","post_id":"<GUIDE post id>","text":"guide"}` | Her private reply (`B11`) gets the same 502 |
| 4 | In `magnozy_ti`: person 2's message (`channel` `private_reply`) | `status` `waiting`, `tries` `1`, `not_before` ≈ the attempt + 1 min |
| 5 | Wait about 1 min (up to 4 min) | Mockgram answers normally. Person 2's private reply `status` `sent` |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-META-11 · No answer in 10 s (timeout)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`slow`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live
- **When** Instagram takes 11 s to answer a send (the app stops waiting at 10 s)
- **Then** the message becomes `unknown` and is never sent again, for a DM and for a private reply

**Why it matters:** a timed-out call often went through. A resend would give her a double DM.

**Before you start:** shared setup. `TI DM price` and `TI comment guide` live. Two new people (person 1, person 2; person 2 never DMed). One good DM first (avoid 3 errors in a row). Don't run it beside other 500 / 502 / timeout tests.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"slow","target":"B11","times":1,"user":"<person 1>"}` | 200 |
| 2 | Person 1 DMs `price` | The app stops waiting at 10 s (`META_GRAPH_HTTP_TIMEOUT_MS`); Mockgram answers after 11 s |
| 3 | In `magnozy_ti`: person 1's DM and attempt | DM `status` `unknown`, `tries` `1`. Attempt `result_group` `no_answer`, `http_status` null |
| 4 | Open person 1's chat on Mockgram (`{MOCKGRAM}`) | The DM did arrive (after 11 s) |
| 5 | Same switch for person 2. Person 2 comments `guide` on the GUIDE post | Her private reply `status` `unknown` too. Attempt `result_group` `no_answer` |
| 6 | Wait 2 min. `GET {MOCKGRAM}/test/calls?user=<person 1>` and `?user=<person 2>` | One `B11` for person 1, one private-reply `B11` for person 2 (never sent again). Person 1's DM stays `unknown` |

**Pass when:** all 6 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-META-12 · 200 answer that is not JSON

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`bad_json`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers a send with HTTP 200 but an HTML body
- **Then** the app does not crash; the DM becomes `unknown` (`no_answer`) and the next DM sends fine

**Why it matters:** a 200 that is not JSON means "we don't know if it went". A crash here would stop all sending.

**Before you start:** shared setup. `TI DM price` live. Two new people. One good DM first (avoid 3 errors in a row). Don't run it beside other 500 / 502 / timeout tests.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"bad_json","target":"B11","times":1,"user":"<person 1>"}`. Person 1 DMs `price` | Mockgram answered `B11` with 200, `Content-Type: text/html`, body `<html><body>Sorry, something went wrong.</body></html>` |
| 2 | In `magnozy_ti`: person 1's DM and attempt | DM `status` `unknown`. Attempt `result_group` `no_answer` |
| 3 | Look at the `start-app.js` output | The worker kept running: no crash, no restart |
| 4 | Person 2 DMs `price` (no switch) | Person 2's DM `sent` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-META-13 · Error answer that is not JSON

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`bad_gateway`, `custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers an error with no JSON (a 5xx text, or a 4xx HTML page)
- **Then** the app decides by the HTTP status: 5xx is `try_later`, 4xx is `bad_text`, and nothing crashes

**Why it matters:** proxies and Meta outages answer HTML. The app must still decide by the status code.

**Before you start:** shared setup. `TI DM price` live. 3 new people. A good DM between the error steps. Keep under 5 `bad_text` in a row on one automation (5 in a row pause it). Don't run it beside other 500 / 502 / timeout tests.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"bad_gateway","target":"B11","times":1,"user":"<person 1>"}`. Person 1 DMs `price` | `B11` 502 text/plain `Bad Gateway`. Attempt `result_group` `try_later`, `http_status` `502`. DM `unknown` |
| 2 | Person 2 DMs `price` (no switch) | Person 2's DM `sent` |
| 3 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person 3>","custom":{"status":400,"headers":{"Content-Type":"text/html"},"body":"<html><body>Bad request</body></html>"}}`. Person 3 DMs `price` | Mockgram answered `B11` with 400, `Content-Type: text/html`, body `<html><body>Bad request</body></html>` |
| 4 | In `magnozy_ti`: person 3's DM and attempt | DM `status` `failed`, `reason` `bad_text`. Attempt `result_group` `bad_text`, `http_status` `400`, `error_code` null |
| 5 | Read `app.instagram_send_lanes`. Look at the worker output | No lane stop. No crash |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-META-14 · 429 with no code (`Retry-After` 120)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with HTTP 429, no Meta code, `Retry-After: 120`
- **Then** the DM waits (no try used), and the `fast` and `broadcast` lanes pause for the longer of 15 min and `Retry-After`

**Why it matters:** a 429 means Meta wants a pause. Sending on would deepen the limit and can get the account flagged.

**Before you start:** shared setup. `TI DM price` live. No lane stop. Two new people (person 1, person 2).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person 1>","custom":{"status":429,"retry_after":120,"body":{"error":{"message":"Too many calls"}}}}` | 200 |
| 2 | Person 1 DMs `price` | Mockgram answered `B11` with 429, header `Retry-After: 120`, body `{"error":{"message":"Too many calls"}}` |
| 3 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `too_fast`, `http_status` `429`, `error_code` null |
| 4 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_count` `1`, `stop_until` ≈ now + 15 min (15 min is longer than 120 s). `slow` and `reply`: no stop |
| 5 | Wait for the stop to end. Same switch with `"retry_after":1800` for person 2; person 2 DMs `price` | Attempt `too_fast`, `http_status` `429`. The stop is still 15 min, `stop_count` `1`: `Retry-After` is cut to 15 min, so it can never beat the first ladder step |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-META-15 · `Retry-After` limits (0, 3600, missing)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`too_many`, `custom`) | ⬜ not run |

**In short**
- **Given** the account is connected
- **When** Instagram throttles a read with `Retry-After` 0, 3600, or none
- **Then** the app uses 1 s, 15 min (cap), or 60 s, and tells its caller that wait

**Why it matters:** a zero or huge `Retry-After` from Meta must not make the app hammer Meta or freeze for an hour.

**Before you start:** shared setup. No message-access check stored in the last 60 s.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"too_many","target":"B16","times":1}`, then `POST {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/message-access-checks` | Mockgram answered `B16` with 429, `Retry-After: 2`, `{"error":{"code":4,"type":"OAuthException","message":"Application request limit reached"}}`. The route answers `503`, reason `instagram_unavailable`, header `Retry-After: 2` |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B16","times":1,"custom":{"status":429,"retry_after":0,"body":{"error":{"message":"Too many calls"}}}}`, then the route again | `503` with `Retry-After: 1` |
| 3 | Same with `"retry_after":3600` | `503` with `Retry-After: 900` (15-min cap) |
| 4 | Same with no `retry_after` (no header) | `503` with `Retry-After: 60` |
| 5 | `GET {MOCKGRAM}/test/calls` | One `B16` (429) per route call: nothing is stored on a 503, so each call reaches Mockgram |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-graph-error.util.ts`, `instagram-account/instagram-account-message-access.service.ts`

### S-META-16 · Rate limit again and again (15 → 360 min)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`rate_17`, `percent` mode) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** each test turn after a stop meets code 17 again
- **Then** the stop grows 15 → 30 → 60 → 120 → 240 → 360 min, and one good test resets it

**Why it matters:** without a growing pause, the app would knock on Meta every 15 min forever. Without the reset, a short limit next week would wait 6 hours.

**Before you start:** shared setup. `TI DM price` live. No lane stop. Two new people (A, B). With real waits this test runs about 14 hours; the Mockgram case reaches each test turn by setting `stop_until` to now − 1 s on the `too_fast` lanes in `magnozy_ti`. Row change (ask first). Time jump (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_17","target":"B11","percent":100,"user":"<A id>"}` (stays on) | 200 |
| 2 | A DMs `price` | `B11` 400 `{"error":{"code":17,"type":"OAuthException","message":"(#17) User request limit reached"}}`. `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_count` `1`, `stop_until` ≈ + 15 min. A's DM `waiting`, `tries` `0` |
| 3 | When `stop_until` passes (wait, or move it to now) | The test turn sends A's DM again (a new `B11` in `GET {MOCKGRAM}/test/calls?user=<A id>`) and meets 17: `stop_count` `2`, `stop_until` ≈ + 30 min |
| 4 | Keep going, one test turn at a time | + 60, + 120, + 240, + 360 min, then + 360 again (`stop_count` 6, 7). A's DM stays `waiting`, `tries` `0` |
| 5 | `DELETE {MOCKGRAM}/test/switches`. Wait for (or move to) the next test turn | A's DM `sent`. Lanes: `stop_reason` null, `stop_count` `0`, `half_speed_until` ≈ + 1 h. `app.instagram_send_stops` row: `ended_by` `test` |
| 6 | `POST {MOCKGRAM}/test/switches {"error":"rate_17","target":"B11","times":1,"user":"<B id>"}`. B DMs `price` | The new stop is 15 min (`stop_count` `1`) |

**Pass when:** all 6 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-send-lane.repository.ts`

### S-META-17 · Rate limit on the fast or slow lane (613)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`rate_613`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live
- **When** Instagram answers 613 on a DM (fast lane), a public reply (reply lane) or a private reply (slow lane)
- **Then** that lane stops; a fast or slow stop also holds the `broadcast` lane for the same time

**Why it matters:** broadcasts share the same Meta limit. If the broadcast lane kept going, it would keep hitting it.

**Before you start:** shared setup. `TI DM price` and `TI comment guide` live. No lane stop. 3 new people (person 2 and person 3 never DMed).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_613","target":"B11","times":1,"user":"<person 1>"}`. Person 1 DMs `price` (fast lane) | `B11` 400 `{"error":{"code":613,"type":"OAuthException","message":"(#613) Calls to this api have exceeded the rate limit."}}` |
| 2 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, same `stop_until` (≈ + 15 min). `slow` and `reply`: no stop |
| 3 | Contrast: `{"error":"rate_613","target":"B12","times":1,"user":"<person 3>"}`. Person 3 comments `guide` on the GUIDE post | The public reply (`B12`) gets 613. `reply` stops `too_fast`. `slow` stays free. `broadcast` keeps the fast stop (same `stop_until`, `stop_count` `1`) |
| 4 | Wait until all stops end. `{"error":"rate_613","target":"B11","times":1,"user":"<person 2>"}`. Person 2 comments `guide` (private reply, slow lane) | Her private reply (`B11`) gets 613. Her message `waiting`, `tries` `0`. Attempt `too_fast` |
| 5 | Read `app.instagram_send_lanes` | `slow` and `broadcast`: `too_fast`, same `stop_until` (≈ + 15 min). `fast` and `reply`: no stop |

**Pass when:** all 5 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-18 · Code 613 (any subcode but 2018338)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`rate_613`, `custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with 613 (no subcode, or subcode 1996)
- **Then** it is a plain rate limit: `too_fast`, a 15-min pause, the DM waits

**Why it matters:** 613 is Meta's plain rate limit. Reading it as anything harder would stop the account for a day.

**Before you start:** shared setup. `TI DM price` live. No lane stop. Two new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_613","target":"B11","times":1,"user":"<person 1>"}`. Person 1 DMs `price` | `B11` 400 `{"error":{"code":613,"type":"OAuthException","message":"(#613) Calls to this api have exceeded the rate limit."}}` |
| 2 | In `magnozy_ti`: her DM, attempt, lanes | DM `waiting`, `tries` `0`. Attempt `result_group` `too_fast`, `error_code` `613`. `fast` and `broadcast` stopped `too_fast` ≈ + 15 min |
| 3 | After the stop ends: `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person 2>","custom":{"status":400,"body":{"error":{"code":613,"error_subcode":1996,"message":"Rate limit"}}}}`. Person 2 DMs `price` | Same: attempt `too_fast`, `error_code` `613`, `error_subcode` `1996`. `fast` and `broadcast` `too_fast` ≈ + 15 min |
| 4 | Compare with S-META-30 | 613 / `2018338` gives `blocked`, not `too_fast` |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-19 · Code 17

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`rate_17`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with code 17 (user request limit)
- **Then** `too_fast`: the DM waits, `fast` and `broadcast` pause 15 min

**Why it matters:** code 17 is a per-user rate limit. It needs a pause, not a lost DM.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_17","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":17,"type":"OAuthException","message":"(#17) User request limit reached"}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `too_fast`, `error_code` `17` |
| 3 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_until` ≈ + 15 min (no `Retry-After` means 60 s, shorter than the ladder) |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-20 · Code 32

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`rate_32`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with code 32 (page request limit)
- **Then** `too_fast`: the DM waits, `fast` and `broadcast` pause 15 min

**Why it matters:** code 32 is the page call limit. Going on would only make it worse.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_32","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":32,"type":"OAuthException","message":"(#32) Page request limit reached"}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `too_fast`, `error_code` `32` |
| 3 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_until` ≈ + 15 min |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-21 · Code 80002

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`rate_80002`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with code 80002 (too many calls to this Instagram account)
- **Then** `too_fast`: the DM waits, `fast` and `broadcast` pause 15 min

**Why it matters:** 80002 is the Instagram account's own call limit. Ignoring it can get the account restricted.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_80002","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":80002,"type":"OAuthException","message":"(#80002) There have been too many calls to this Instagram account."}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `too_fast`, `error_code` `80002` |
| 3 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_until` ≈ + 15 min |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-22 · Code 80006

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`rate_80006`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with code 80006 (messaging rate limit)
- **Then** `too_fast`: the DM waits, `fast` and `broadcast` pause 15 min

**Why it matters:** 80006 is the messaging rate limit. Without its row it would be `try_later`, and the DM would go `unknown` instead of waiting.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_80006","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":80006,"type":"OAuthException","message":"(#80006) There have been too many messaging requests to this account. Wait a while before trying again."}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `too_fast`, `error_code` `80006` |
| 3 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_until` ≈ + 15 min. (80006 is not a throttle code in `meta-graph-error.util.ts`, so a `Retry-After` header is not read; the ladder decides) |

**Pass when:** all 3 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `channel-connection/channel-connection-meta/meta-graph-error.util.ts`

### S-META-23 · App limit: code 4, no subcode

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`app_limit`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live
- **When** Instagram answers her DM with code 4 and no subcode (the whole app's limit)
- **Then** one account alone: `fast` + `broadcast` pause 15 min. A 2nd account within 5 min: all accounts stop. With `FAIR_SENDING_ENABLED`: every lane of the organization stops

**Why it matters:** code 4 is the whole app's hourly limit. One account going on keeps the limit hit for every customer.

**Before you start:** shared setup. `TI DM price` live. No lane stop. New people. Steps 1–4: one connected account, `FAIR_SENDING_ENABLED` off. Step 5: a 2nd connected Mockgram account with `TI DM price` live (ask first). Runs alone. Restart mode: fair-sending (ask first), for step 6.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"app_limit","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":4,"type":"OAuthException","message":"(#4) Application request limit reached"}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `app_limit`, `error_code` `4`, `error_subcode` null |
| 3 | Read `app.sending_states` | `app_limit_channel_account_id` = this account, `app_limit_seen_at` ≈ now, `all_stop_reason` not set |
| 4 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `stop_reason` `too_fast`, `stop_until` ≈ + 15 min (then 30, 60, 120, 240, 360) |
| 5 | Within 5 min, on the 2nd account (`?account=<2nd username>` on the Mockgram calls): same switch, a new person there DMs `price` | `app.sending_states.all_stop_reason` `app_limit`, `all_stop_until` ≈ + 15 min (then 30, 60 by `all_stop_count`) |
| 6 | Restart the test copy with `FAIR_SENDING_ENABLED=true` (ask first). Steps 1–2 again | Every lane of every account of the organization stops `too_fast`, 15 min (then 30, 60) |

**Pass when:** all 6 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/sending-state.service.ts`

### S-META-24 · Account flagged: code 4 with a subcode

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`account_flagged`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with 4 / 2207051 ("this action was blocked")
- **Then** `account_flagged`: only that lane (`fast`) rests 24 h, then 48 h, then 72 h

**Why it matters:** a flag on one kind of send should not stop the others. But that kind must rest long enough for Meta to lift it.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"account_flagged","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":4,"error_subcode":2207051,"type":"OAuthException","message":"(#4) This action was blocked. Please try again later."}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `account_flagged` |
| 3 | Read `app.instagram_send_lanes` | Only `fast`: `stop_reason` `account_flagged`, `stop_until` ≈ + 24 h. `slow`, `reply` and `broadcast`: no stop |
| 4 | Later test turns (no clock control in the app: check the `stop_until` values, or come back after 24 h) | After 24 h; if flagged again + 48 h, then + 72 h |
| 5 | Clean-up (not a check): end the stop as the Mockgram case does: `token_dead` on `B16`, the message-access check, then reconnect (`node mockgram/setup.js`) | No lane stop |

**Pass when:** all checks of steps 1–4 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-25 · App limit: code 341

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`app_limit_341`) | ⬜ not run |

**In short**
- **Given** one connected account, `FAIR_SENDING_ENABLED` off, `TI DM price` live
- **When** Instagram answers her DM with code 341 (application limit)
- **Then** it is read as `app_limit`, the same stop as code 4 with no subcode

**Why it matters:** 341 is another app-wide limit. Treating it as a bad message would lose DMs.

**Before you start:** shared setup. One connected account. `FAIR_SENDING_ENABLED` off. `TI DM price` live. No lane stop. A new person `<her id>`. Runs alone.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"app_limit_341","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":341,"type":"OAuthException","message":"(#341) Application limit reached"}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `app_limit`, `error_code` `341` |
| 3 | Read `app.sending_states` | `app_limit_seen_at` ≈ now, `app_limit_channel_account_id` = this account, `all_stop_reason` not set |
| 4 | Read `app.instagram_send_lanes` | `fast` and `broadcast`: `too_fast`, `stop_until` ≈ + 15 min (same path as S-META-23) |

**Pass when:** all 4 checks hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/sending-state.service.ts`

### S-META-26 · Blocked for spam (368) on a DM

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`blocked_368`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with code 368 ("deemed abusive")
- **Then** `blocked`: all 4 lanes stop, tested after 24 h, then 48 h, then 72 h

**Why it matters:** 368 means Meta thinks the account spams. Sending on can get it banned.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"blocked_368","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":368,"type":"OAuthException","message":"The action attempted has been deemed abusive or is otherwise disallowed"}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `blocked` |
| 3 | Read `app.instagram_send_lanes`. `GET {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/sending-status` | All 4 lanes: `stop_reason` `blocked`, `stop_count` `1`, `stop_until` ≈ + 24 h. The route shows the stop on every lane |
| 4 | After 24 h a test turn sends one waiting DM (no clock control: check the values, or wait) | Good answer: stops end (`ended_by` `test`), `half_speed_until` ≈ + 24 h. 368 again: `stop_until` ≈ + 48 h, next + 72 h |
| 5 | Clean-up (not a check): `token_dead` on `B16`, the message-access check, then reconnect (`node mockgram/setup.js`) | No lane stop |

**Pass when:** all checks of steps 1–4 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-27 · 368 on a public reply

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`blocked_368` on `B12`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live with its public reply on
- **When** Instagram answers the public reply (under her comment) with code 368
- **Then** only the `reply` lane stops for 24 h; DMs still go

**Why it matters:** a block on public comments should not stop DMs, which still work.

**Before you start:** shared setup. `TI comment guide` live (public reply on). `TI DM price` live. No lane stop. Two new people (`<her id>` never DMed; one more for step 4). Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"blocked_368","target":"B12","times":1,"user":"<her id>"}`. `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<GUIDE post id>","text":"guide"}` | The private reply (`B11`) is sent (200). The public reply (`B12`) gets 400 `{"error":{"code":368,"type":"OAuthException","message":"The action attempted has been deemed abusive or is otherwise disallowed"}}` |
| 2 | In `magnozy_ti`: the public reply message (`channel` `comment_reply`) and its attempt | `status` `waiting`, `tries` `0`. Attempt `result_group` `blocked` |
| 3 | Read `app.instagram_send_lanes` | Only `reply`: `stop_reason` `blocked`, `stop_until` ≈ + 24 h. `slow`, `fast` and `broadcast`: no stop |
| 4 | Another new person DMs `price` | That DM is `sent` |
| 5 | Clean-up (not a check): `token_dead` on `B16`, the message-access check, then reconnect (`node mockgram/setup.js`) | No lane stop |

**Pass when:** all checks of steps 1–4 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-28 · Blocked (10 / 1893063)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`blocked_1893063`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with 10 / 1893063 (sending is blocked)
- **Then** `blocked`: all 4 lanes stop 24 h; the connection stays `connected`

**Why it matters:** without its row, code 10 would read as `wrong_permission`. The DM would be lost while the account keeps spamming.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"blocked_1893063","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":10,"error_subcode":1893063,"type":"OAuthException","message":"(#10) This account is restricted from sending messages right now."}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `blocked` |
| 3 | Read `app.instagram_send_lanes` | All 4 lanes: `stop_reason` `blocked`, `stop_until` ≈ + 24 h |
| 4 | Read `app.channel_connections` | `status` stays `connected` (code 10 here is not a token break) |
| 5 | Clean-up (not a check): `token_dead` on `B16`, the message-access check, then reconnect (`node mockgram/setup.js`) | No lane stop |

**Pass when:** all checks of steps 1–4 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-29 · Blocked (100 / 2534029)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`blocked_2534029`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with 100 / 2534029 (action blocked)
- **Then** `blocked`: all 4 lanes stop 24 h; the DM waits

**Why it matters:** without its row, code 100 would read as `bad_text`. The DM would be dropped, and the next ones would keep hitting the block.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"blocked_2534029","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":100,"error_subcode":2534029,"type":"IGApiException","message":"This action is restricted for this account right now."}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `blocked` |
| 3 | Read `app.instagram_send_lanes` | All 4 lanes: `stop_reason` `blocked`, `stop_until` ≈ + 24 h |
| 4 | Clean-up (not a check): `token_dead` on `B16`, the message-access check, then reconnect (`node mockgram/setup.js`) | No lane stop |

**Pass when:** all checks of steps 1–3 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-30 · Blocked, rate code (613 / 2018338)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`blocked_613`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped
- **When** Instagram answers her DM with 613 / 2018338 (a rate code that means "blocked")
- **Then** `blocked` (not `too_fast`): all 4 lanes stop 24 h, not 15 min

**Why it matters:** a 15-minute pause on a real block would let the account hit the block again and again.

**Before you start:** shared setup. `TI DM price` live. No lane stop. A new person `<her id>`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"blocked_613","target":"B11","times":1,"user":"<her id>"}`. She DMs `price` | `B11` 400 `{"error":{"code":613,"error_subcode":2018338,"type":"OAuthException","message":"(#613) Calls to this api have exceeded the rate limit. Sending is blocked for a while."}}` |
| 2 | In `magnozy_ti`: her DM and attempt | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `blocked` (not `too_fast`) |
| 3 | Read `app.instagram_send_lanes` | All 4 lanes: `stop_reason` `blocked`, `stop_until` ≈ + 24 h (not + 15 min) |
| 4 | Clean-up (not a check): `token_dead` on `B16`, the message-access check, then reconnect (`node mockgram/setup.js`) | No lane stop |

**Pass when:** all checks of steps 1–3 hold. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-31 · 200 / 2534041

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`access_off_200`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `200`, subcode `2534041` (the owner turned off "Allow access to messages").
- **Then** her DM waits with no try used, all 4 lanes stop `access_off` for 60 min, and message access is saved `off`. A message-access check that finds access on again ends the stop, and her DM goes.

**Why it matters:** When the owner turns off message access, every DM breaks. The app must pause and show why, not drop DMs.

**Before you start:** shared setup. One new person.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"access_off_200","target":"B11","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400`, code `200`, subcode `2534041` |
| 4 | Read her DM row in `app.instagram_outgoing_messages` and its newest attempt in `app.instagram_send_attempts` | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `access_off` |
| 5 | Read the account's 4 rows in `app.instagram_send_lanes` | Each: `stop_reason` `access_off`, `stop_until` ≈ now + 60 min |
| 6 | Read the account in `app.instagram_accounts` | `message_access` `off`, `message_access_checked_at` ≈ now |
| 7 | Wait 60 s. Then `POST {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/message-access-checks` | 200. `GET {MOCKGRAM}/test/calls` shows a B16 that Mockgram answered normally |
| 8 | Read `app.instagram_accounts`, `app.instagram_send_stops` and her DM row | `message_access` `on`. The stops end with `ended_by` `owner`. Her DM `status` `sent` |

**Pass when:** the DM waits (no try used), all lanes stop `access_off` for 60 min, and the check in step 7 ends the stop. (Without step 7, the test turn after 60 min does the same.) **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-core.service.ts`, `instagram-account/instagram-account-message-access.service.ts`

### S-META-32 · 10 / 2534077

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`access_off`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `10`, subcode `2534077` (message access is off).
- **Then** her DM waits with no try used, all 4 lanes stop `access_off` for 60 min, and the connection stays `connected`.

**Why it matters:** Read as plain code 10, this would be `wrong_permission`, and the DMs would be lost instead of waiting.

**Before you start:** shared setup. One new person.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"access_off","target":"B11","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400` `{"error":{"code":10,"error_subcode":2534077,"type":"OAuthException","message":"Messaging access is turned off for this account."}}` |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `access_off` |
| 5 | Read the account's 4 rows in `app.instagram_send_lanes` | Each: `stop_reason` `access_off`, `stop_until` ≈ now + 60 min |
| 6 | Read `app.instagram_accounts` | `message_access` `off` |
| 7 | Read `app.channel_connections.status` | Stays `connected` (no token break on this code 10) |

**Pass when:** the result is `access_off` on all lanes and the connection stays `connected`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-33 · 200 / 2018028

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`app_not_approved`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `200`, subcode `2018028` (the app is not approved for this).
- **Then** her DM waits with no try used, all 4 lanes stop `app_not_approved` for 60 min, and message access is not set to `off`.

**Why it matters:** If Meta pulls the app's approval, every send breaks. The app should pause and test every hour, not drop DMs.

**Before you start:** shared setup. One new person. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Read `app.instagram_accounts.message_access` for the account | Note the value |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"app_not_approved","target":"B11","times":1}` | 200 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400`, code `200`, subcode `2018028` |
| 5 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `waiting`, `tries` `0`. Attempt `result_group` `app_not_approved` |
| 6 | Read the account's 4 rows in `app.instagram_send_lanes` | Each: `stop_reason` `app_not_approved`, `stop_until` ≈ now + 60 min |
| 7 | Read `app.instagram_accounts.message_access` again | Not changed to `off` |

**Pass when:** all lanes stop `app_not_approved` for 60 min and message access is not changed. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-34 · 10 / 2018300

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`other_app`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers person 1's DM with code `10`, subcode `2018300` (another app handles her chat).
- **Then** only her DM is skipped `person_error`. No lane stops, and person 2 still gets her DM.

**Why it matters:** This is about one person's chat, not the account. A wider stop would block everyone else.

**Before you start:** shared setup. Two new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"other_app","target":"B11","times":1,"user":"<person 1 id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400`, code `10`, subcode `2018300` |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `person_error`. Attempt `result_group` `other_app` |
| 5 | Read her run in `app.automation_runs`, the lanes in `app.instagram_send_lanes` and `app.channel_connections.status` | Run `status` `failed`. No lane stop. Connection `connected` |
| 6 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Person 2's DM `status` `sent` |

**Pass when:** only person 1's DM is skipped `person_error` and person 2's DM is sent. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-35 · 100 / 2534037

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`owned_elsewhere`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `100`, subcode `2534037` (another tool handles the inbox routing).
- **Then** her DM is skipped `conversation_owned_elsewhere`, the routing fact is saved on the account, and no lane stops.

**Why it matters:** The owner must learn that another tool owns the inbox routing. Otherwise DMs vanish with no reason shown.

**Before you start:** shared setup. One new person.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Read `app.instagram_accounts.routing_owned_elsewhere_at` for the account | Note it (null or an old time) |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"owned_elsewhere","target":"B11","times":1}` | 200 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400`, code `100`, subcode `2534037` |
| 5 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `conversation_owned_elsewhere`. Attempt `result_group` `conversation_owned_elsewhere` |
| 6 | Read `app.instagram_accounts.routing_owned_elsewhere_at`, her run in `app.automation_runs` and `app.instagram_send_lanes` | `routing_owned_elsewhere_at` ≈ now. Run `status` `failed`. No lane stop |

**Pass when:** the DM is skipped `conversation_owned_elsewhere` and the routing time is saved. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-send-core.service.ts`

### S-META-36 · User not found 551

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`user_blocked_551`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers person 1's DM with code `551` (this person isn't available).
- **Then** only her DM is skipped `person_error` and only her run ends `failed`. Person 2 still gets her DM.

**Why it matters:** One person blocking the account must not stop DMs to everyone else.

**Before you start:** shared setup. Two new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"user_blocked_551","target":"B11","times":1,"user":"<person 1 id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400` `{"error":{"code":551,"type":"OAuthException","message":"This person isn't available right now."}}` |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `person_error`. Attempt `result_group` `person` |
| 5 | Read her run in `app.automation_runs` | `status` `failed` |
| 6 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Person 2's DM `sent`, her run goes on |
| 7 | Read `app.instagram_send_lanes` | No lane stop on the account |

**Pass when:** only person 1's DM is skipped and person 2's DM is sent. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-37 · Code 1545041

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`person_1545041`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `1545041` (no subcode).
- **Then** her DM is skipped `person_error` and no lane stops.

**Why it matters:** Without this row, the unknown code would be `try_later` and the DM would go `unknown`, hiding that the person can't be reached.

**Before you start:** shared setup. One new person. Use `person_1545041`, not `user_unavailable_1545041` (that one sends code `551` with subcode `1545041`, so it hits the 551 row).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"person_1545041","target":"B11","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400`, code `1545041`, no subcode |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `person_error`. Attempt `result_group` `person`, `error_code` `1545041` |
| 5 | Read her run in `app.automation_runs` and `app.instagram_send_lanes` | Run `status` `failed`. No lane stop |

**Pass when:** the DM is skipped `person_error`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-38 · 10 / 2018108

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`person_2018108`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `10`, subcode `2018108` (this person can't get messages from us).
- **Then** her DM is skipped `person_error`, no lane stops, and the connection stays `connected`.

**Why it matters:** Read as plain code 10, it would be `wrong_permission`, and 3 such people would stop the whole account.

**Before you start:** shared setup. One new person.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"person_2018108","target":"B11","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400`, code `10`, subcode `2018108` |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `person_error`. Attempt `result_group` `person` |
| 5 | Read `app.instagram_send_lanes` and `app.channel_connections.status` | No lane stop. Connection stays `connected` |

**Pass when:** the DM is skipped `person_error` and nothing stops. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-39 · 100 / 2534014

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`no_user`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers person 1's DM with code `100`, subcode `2534014` (no matching user).
- **Then** only her DM is skipped `person_error`. The account does not stop, and person 2 gets her DM.

**Why it matters:** A deleted or unknown person is only her problem. It must not stop the account.

**Before you start:** shared setup. Two new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"no_user","target":"B11","times":1,"user":"<person 1 id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400` `{"error":{"code":100,"error_subcode":2534014,"type":"IGApiException","message":"No matching user found"}}` |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `person_error`. Attempt `result_group` `person` |
| 5 | Read `app.instagram_send_lanes` | No stop on any lane |
| 6 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Person 2's DM `sent` |

**Pass when:** only this message is skipped `person_error` and the account does not stop. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-40 · 100 / 2018001

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`user_gone_2018001`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers our DM with code `100`, subcode `2018001` (no matching user).
- **Then** her DM is skipped `person_error`, her run ends `failed`, and no lane stops.

**Why it matters:** Without this row, code 100 would read as `bad_text` and count toward pausing the automation.

**Before you start:** shared setup. One new person.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"user_gone_2018001","target":"B11","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 got HTTP `400` `{"error":{"code":100,"error_subcode":2018001,"type":"OAuthException","message":"No matching user found"}}` |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `person_error`. Attempt `result_group` `person` |
| 5 | Read her run in `app.automation_runs` and `app.instagram_send_lanes` | Run `status` `failed`. No lane stop |

**Pass when:** the DM is skipped `person_error`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`

### S-META-41 · 100 / 33, comment gone

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`comment_gone`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and no lane is stopped.
- **When** Instagram answers the private reply with code `100`, subcode `33`, and the comment read right after says the comment is gone too.
- **Then** her DM is skipped `deleted_comment` and her run ends `failed`.

**Why it matters:** When she deletes her comment, the DM can't go. It should be marked as a deleted comment, not as a bad message.

**Before you start:** shared setup. One new person.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"comment_gone","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"comment_gone","target":"B19","times":1,"user":"<her id>"}` | 200 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post of TI comment guide>","text":"guide"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | Her private reply (B11) got HTTP `400` `{"error":{"code":100,"error_subcode":33,"type":"GraphMethodException","message":"Unsupported post request. Object with ID does not exist, cannot be loaded due to missing permissions, or does not support this operation."}}` |
| 5 | Same call log | Right after the B11 there is a comment read (B19, `GET /{comment_id}?fields=id,hidden`). Mockgram answered it with the same 100 / 33 (gone) |
| 6 | Read her DM row (`app.instagram_outgoing_messages`, `channel` `private_reply`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `deleted_comment`. Attempt `result_group` `comment_gone` |
| 7 | Read her run (`app.automation_runs`) and `app.automation_comment_logs` | Run `status` `failed`. `opening_dm_status` `skipped` |
| 8 | Same call log | No public reply (B12) for her |

**Pass when:** the comment is read again once and the DM ends `deleted_comment`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-compose.service.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-42 · 100 / 33, comment there

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`comment_gone`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and no lane is stopped.
- **When** Instagram answers the private reply with code `100`, subcode `33`, but the comment read right after still finds the comment.
- **Then** her DM ends `failed` · `bad_text`.

**Why it matters:** If the comment still exists, Meta refused the message itself. Calling it "deleted comment" would hide a real problem.

**Before you start:** shared setup. One new person. The switch is only on the send; the comment read (B19) answers normally.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"comment_gone","target":"B11","times":1,"user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<post of TI comment guide>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her private reply (B11) got HTTP `400` `{"error":{"code":100,"error_subcode":33,"type":"GraphMethodException","message":"Unsupported post request. Object with ID does not exist, cannot be loaded due to missing permissions, or does not support this operation."}}` |
| 4 | Same call log | A B19 follows. Mockgram answered it with the comment (`id`, `hidden` `false`) |
| 5 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `failed`, `reason` `bad_text`. Attempt `result_group` `bad_text` |
| 6 | Read her run (`app.automation_runs`) and `app.instagram_send_lanes` | Run `status` `failed`. No lane stop |

**Pass when:** the DM ends `bad_text`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-compose.service.ts`

### S-META-43 · 100 / 2534025

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`comment_gone_2534025`, `comment_gone`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and no lane is stopped.
- **When** Instagram answers the private reply with code `100`, subcode `2534025` (the comment is no longer there).
- **Then** the comment is read once. If the read says gone, her DM is skipped `deleted_comment`. If the read finds the comment, the DM ends `failed` · `bad_text`.

**Why it matters:** Meta uses this second subcode for a gone comment. Without it, the app would mislabel the DM as a bad text.

**Before you start:** shared setup. Two new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"comment_gone_2534025","target":"B11","times":1,"user":"<person 1 id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"comment_gone","target":"B19","times":1,"user":"<person 1 id>"}` | 200 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 1 id>","post_id":"<post of TI comment guide>","text":"guide"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | Her private reply (B11) got HTTP `400`, code `100`, subcode `2534025`. A B19 comment read follows, answered 100 / 33 (gone) |
| 5 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `skipped`, `reason` `deleted_comment`. Attempt `result_group` `comment_gone` |
| 6 | Read her run in `app.automation_runs` | `status` `failed` |
| 7 | Repeat steps 1 and 3 for person 2, without the B19 switch | The B19 read finds the comment. Person 2's DM `status` `failed`, `reason` `bad_text` |

**Pass when:** the gone path ends `deleted_comment` and the still-there path ends `bad_text`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-compose.service.ts`

### S-META-44 · Code 1

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live.
- **When** Instagram answers with HTTP 400, code `1` ("unknown error").
- **Then** it is read as `try_later`: a direct DM ends `unknown`, and a private reply waits 1 min for its next try.

**Why it matters:** Code 1 is Meta's "unknown error, try again". Dropping the DM as bad would lose a first DM.

**Before you start:** shared setup. Three new people. Send a good DM between the error steps, so there are never 3 errors in a row. Use `custom`, not `unknown_1` (that one is HTTP 500, so it tests the 5xx path).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"custom":{"status":400,"code":1,"type":"OAuthException","message":"An unknown error occurred"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | Her B11 got HTTP `400`, code `1` |
| 3 | Read her DM row (`app.instagram_outgoing_messages`, `channel` `direct`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `unknown`. Attempt `result_group` `try_later`, `error_code` `1` |
| 4 | Good DM: `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Person 2's DM `sent` |
| 5 | Same switch as step 1 again. Then `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 3 id>","post_id":"<post of TI comment guide>","text":"guide"}` | Her private reply (B11) got the same HTTP 400 code 1 |
| 6 | Read that DM row (`channel` `private_reply`) | `status` `waiting`, `tries` `1`, `not_before` ≈ now + 1 min |

**Pass when:** both sends are read as `try_later`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-45 · Code 2

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`down`, `custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live.
- **When** Instagram answers code `2` ("service down"), first as HTTP 500, then as HTTP 400.
- **Then** both are read as `try_later`. The HTTP 400 one proves the table row works, not only the 500 rule.

**Why it matters:** Code 2 means "service down, try again". As a 4xx it would otherwise be read as a bad text and lost.

**Before you start:** shared setup. Three new people. Send a good DM between the error steps. Don't run at the same time as other tests that make Mockgram answer 500 (they share the app's `meta` circuit).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | Her B11 got HTTP `500` `{"error":{"code":2,"type":"OAuthException","message":"An unexpected error has occurred. Please retry your request later."}}` |
| 3 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `unknown`. Attempt `result_group` `try_later` |
| 4 | Good DM: `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Person 2's DM `sent` |
| 5 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"custom":{"status":400,"code":2,"type":"OAuthException","message":"Service temporarily unavailable"}}` | 200 |
| 6 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 3 id>","post_id":"<post of TI comment guide>","text":"guide"}` | Her private reply (B11) got HTTP `400`, code `2` |
| 7 | Read that DM row and its newest attempt | DM `status` `waiting`, `tries` `1`, `not_before` ≈ now + 1 min. Attempt `result_group` `try_later`, `http_status` `400`, `error_code` `2` |

**Pass when:** both answers are read as `try_later`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-error.util.ts`

### S-META-46 · Code 100, other subcode

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`custom`, `bad_param`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers code `100` with a subcode the app does not list, or with no subcode.
- **Then** the DM ends `failed` · `bad_text`, with no lane stop and no comment read.

**Why it matters:** Code 100 means the message itself is wrong. Sending it again would only fail again.

**Before you start:** shared setup. Two new people. Keep under 5 `bad_text` in a row on one automation (5 pause it).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"custom":{"status":400,"code":100,"subcode":9999999,"type":"IGApiException","message":"Invalid parameter"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | Her B11 got HTTP `400`, code `100`, subcode `9999999` |
| 3 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `failed`, `reason` `bad_text`. Attempt `result_group` `bad_text`, `error_code` `100` |
| 4 | Read `app.instagram_send_lanes`. `GET {MOCKGRAM}/test/calls` | No lane stop. No B19 comment read (only subcodes `33` and `2534025` start one) |
| 5 | `POST {MOCKGRAM}/test/switches {"error":"bad_param","target":"B11","times":1}`. Then person 2 DMs `price` | Her B11 got HTTP `400`, code `100`, no subcode. Her DM `failed` · `bad_text` |

**Pass when:** both end `bad_text`. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-send-compose.service.ts`

### S-META-47 · Unknown code

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live.
- **When** Instagram answers with a code the app does not know (`9999`).
- **Then** it is read as `try_later`: a direct DM ends `unknown`, a private reply waits 1 min. No lane stops.

**Why it matters:** Meta adds new codes. An unknown one should be treated as passing trouble, not as a hard stop or a bad text.

**Before you start:** shared setup. Three new people. Send a good DM between the error steps.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"custom":{"status":400,"code":9999,"type":"OAuthException","message":"Something new"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | Her B11 got HTTP `400`, code `9999` |
| 3 | Read her DM row (`app.instagram_outgoing_messages`, `channel` `direct`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `unknown`. Attempt `result_group` `try_later`, `error_code` `9999` |
| 4 | Good DM: person 2 DMs `price` | Person 2's DM `sent` |
| 5 | Same switch as step 1 again. Then `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 3 id>","post_id":"<post of TI comment guide>","text":"guide"}` | Her private reply (B11) got HTTP 400 code 9999 |
| 6 | Read that DM row | `status` `waiting`, `tries` `1`, `not_before` ≈ now + 1 min |
| 7 | Read `app.instagram_send_lanes` and `app.channel_connections.status` | No lane stop. Connection `connected` |

**Pass when:** both sends are read as `try_later` and nothing stops. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-48 · 4xx no code

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and no lane is stopped.
- **When** Instagram answers HTTP 400 with no error code.
- **Then** the DM ends `failed` · `bad_text`, nothing stops, and the worker does not crash.

**Why it matters:** A 400 without a code still means "this request is wrong". Retrying it only wastes calls.

**Before you start:** shared setup. One new person. Keep under 5 `bad_text` in a row on one automation.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"custom":{"status":400,"body":"{\"error\":{\"message\":\"Bad request\"}}"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | Her B11 got HTTP `400` `{"error":{"message":"Bad request"}}` (no code) |
| 3 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `failed`, `reason` `bad_text`. Attempt `result_group` `bad_text`, `http_status` `400`, `error_code` null |
| 4 | Read `app.instagram_send_lanes`. Look at the worker output | No lane stop. No crash |

**Pass when:** the DM ends `bad_text` and the worker keeps running. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-49 · Never connected

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (restart mode `closed-graph`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and the app's Graph calls go to a closed port (ECONNREFUSED).
- **When** a person DMs `price`.
- **Then** no call reaches Mockgram. Her DM goes back to waiting with no try used, and retries after 5 s, 15 s, 60 s, 60 s. With FAIR sending on, the wait is a random backoff (5 s to 10 min) capped by her window.

**Why it matters:** A call that never left the server surely did not send. It must retry soon without using a try, or a short network blip would lose DMs.

**Before you start:** shared setup. Two new people. Mockgram still sends webhooks to the app. Only the closed port (ECONNREFUSED) has a restart mode; ENOTFOUND and EAI_AGAIN take the same code path. Runs alone. Restart mode: `closed-graph` (ask first). Restart mode: `fair-sending-closed-graph` (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Restart the test copy: `node mockgram/start-app.js --mode closed-graph` (ask first) | It starts with `MOCKGRAM_URL` = `http://127.0.0.1:4999` (a closed port) |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | No B11 for her |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | DM `status` `waiting`, `tries` `0`, `connection_failures` `1`, `not_before` ≈ +5 s. Attempt `result_group` `never_connected` |
| 5 | Watch her DM row for about 3 min | `connection_failures` `2` with `not_before` ≈ +15 s, then `3` with ≈ +60 s, then +60 s again. `tries` stays `0`. (After 5 errors the `meta` circuit opens; those attempts are `never_connected` too.) |
| 6 | Restart the test copy normally: `node mockgram/start-app.js` (ask first) | Her DM `sent`. Mockgram logs her B11 with 200 |
| 7 | Restart with `node mockgram/start-app.js --mode fair-sending-closed-graph` (ask first). Person 2 DMs `price` | No B11 for her. Her DM `waiting`, `tries` `0` |
| 8 | Watch her DM row | Each `not_before` is random between now and 5 s × 2^(`connection_failures` − 1), capped at 10 min, and never after the retry deadline (24-hour window end less 15 min for a direct DM; 7 days less 30 min for a private reply) |
| 9 | Restart normally (ask first) | Person 2's DM `sent` |

**Pass when:** no try is used while the port is closed, and the waits match. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-send-core.service.ts`

### S-META-50 · Down in a row

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`down`) | ⬜ not run |

**In short**
- **Given** one connected account, `TI DM price` live, no lane stopped.
- **When** Instagram answers 3 DMs in a row with HTTP 500.
- **Then** all 4 lanes stop `instagram_down` for 5 min (then 10, 20, 40). The test is a read-only profile read (B13) first, then one waiting DM.

**Why it matters:** When Meta is down, every send is a wasted try or a double-send risk. The app must pause all lanes and probe without using a real person.

**Before you start:** shared setup. 4 new people (more for the ladder). Own account. Don't run at the same time as other tests that make Mockgram answer 500.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":3}` | 200 |
| 2 | People 1, 2, 3 DM `price`, one at a time (wait 5 s each): `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person N id>","text":"price"}` | Each B11 got HTTP `500` `{"error":{"code":2,"type":"OAuthException","message":"An unexpected error has occurred. Please retry your request later."}}`. Each DM `unknown`, attempt `result_group` `try_later` |
| 3 | Read `app.instagram_send_lanes` and `app.instagram_send_stops` | All 4 lanes `stop_reason` `instagram_down`, `stop_count` `1`, `stop_until` ≈ +5 min. A new stop row. (The outage watch, every 10 s, may also set `app.sending_states.all_stop_reason` `instagram_down`.) |
| 4 | Person 4 DMs `price` during the stop | Her DM stays `waiting` |
| 5 | Wait 5 min. `GET {MOCKGRAM}/test/calls` | A read of the account profile (B13) comes before any B11. B13 is answered normally, so person 4's DM goes as the test: `sent` |
| 6 | Read the lanes and stop rows | Stops end with `ended_by` `test`. `half_speed_until` ≈ +1 h |
| 7 | Ladder: `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","percent":100}`, then repeat steps 2–4 | At each test turn B13 is answered and the test DM gets 500 again. `stop_count` climbs (2, 3, 4). The stop rows show 10, 20, 40 min |
| 8 | `DELETE {MOCKGRAM}/test/switches`. Then `POST {MOCKGRAM}/test/switches {"error":"down","target":"any","percent":100}` and wait for a test turn | B13 also gets 500. No B11 is sent at the test turn. The stop is pushed by the same 5 min |
| 9 | `DELETE {MOCKGRAM}/test/switches` | 200 |

**Pass when:** all lanes stop `instagram_down` on the 5/10/20/40 ladder, and the test starts with a read-only B13. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-sending.constants.ts`, `instagram-sending/instagram-sending-watch.service.ts`

### S-META-55 · `appsecret_proof`

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (call checks) | ⬜ not run |

**In short**
- **Given** the account is connected and `TI DM price` is live.
- **When** the app calls the Graph API (a send and a read).
- **Then** every call has `appsecret_proof` = HMAC-SHA256(token, app secret) in the query, and the token only in the `Authorization` header.

**Why it matters:** Meta refuses server calls without a valid proof, and a token in the URL ends up in proxy logs.

**Before you start:** shared setup. One new person. No error switches on (a switch answers before Mockgram checks the token).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"price"}` | Her DM `sent` |
| 2 | `GET {MOCKGRAM}/test/calls`, open her B11 entry | Its checks are all ok: "The token is not in the URL (only in the Authorization header)", "Authorization: Bearer token is sent", "appsecret_proof is HMAC-SHA256 of the token, keyed by META_APP_SECRET" |
| 3 | Same B11 entry | The URL has `appsecret_proof` in the query and no `access_token` |
| 4 | Wait 60 s (a repeat within 60 s answers the stored result, with no B16). `POST {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/message-access-checks` | 200 |
| 5 | `GET {MOCKGRAM}/test/calls`, open the new B16 entry | The same three checks are ok |

**Pass when:** all three checks are ok on both calls. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-META-56 · Usage on error

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Low | Ready (`/test/usage` `fixed`, `down`) | ⬜ not run |

**In short**
- **Given** Mockgram adds usage headers at 50 % to every answer.
- **When** Instagram answers our DM with an error (HTTP 500) that carries those headers.
- **Then** the app still records the usage from the error answer.

**Why it matters:** Usage often climbs exactly when errors happen. Ignoring it on errors would let the app run into the hard limit.

**Before you start:** shared setup. Two new people. `BILLING_PERIOD_COUNTERS_ENABLED` off (the usage write is direct). Don't run at the same time as other tests that make Mockgram answer 500. Runs alone.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Good DM first: person 1 DMs `price` | Her DM `sent` |
| 2 | Read `app.channel_connection_usages` (`usage_percent`, `read_at`) for the account and `app.sending_states` (`app_usage_percent`, `app_usage_read_at`) | Note the values |
| 3 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":50}` | 200 |
| 4 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":1}` | 200 |
| 5 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Her B11 got HTTP `500` `{"error":{"code":2,"type":"OAuthException","message":"An unexpected error has occurred. Please retry your request later."}}` with headers `x-app-usage` and `x-business-use-case-usage` at 50 % |
| 6 | Read `app.channel_connection_usages` | `usage_percent` `50`, `read_at` ≈ the time of the error call |
| 7 | Read `app.sending_states` | `app_usage_percent` `50`, `app_usage_read_at` ≈ the same time |
| 8 | `POST {MOCKGRAM}/test/usage {"mode":"off"}` | 200 |

**Pass when:** usage from the error answer is saved. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-graph.client.ts`, `channel-connection/channel-connection-meta/meta-graph-usage.util.ts`

### S-META-57 · Account test probe

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`down`, `token_dead`, `user_gone_2534014`) | ⬜ not run |

**In short**
- **Given** the account has an `instagram_down` stop and a DM waits as the test message.
- **When** the read-only profile probe (B13) gets an auth error, a refusal, or HTTP 500.
- **Then** an auth error or a refusal counts as "answered" (Meta is up), so the test DM goes. A 500 is unclear: no DM goes and the stop is pushed.

**Why it matters:** Any real answer from Meta proves it is up. Only a no-answer should keep the pause, without using a person.

**Before you start:** shared setup. New people for each round. Own account. Don't run at the same time as other tests that make Mockgram answer 500.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Build the stop: `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":3}`, then people 1, 2, 3 DM `price` one at a time | All 4 lanes `stop_reason` `instagram_down` |
| 2 | Person 4 DMs `price` during the stop | Her DM stays `waiting` (it is the test message) |
| 3 | Before the stop ends: `POST {MOCKGRAM}/test/switches {"error":"token_dead","target":"B13","times":1}` | 200 |
| 4 | Wait for the test turn. `GET {MOCKGRAM}/test/calls` | B13 got HTTP `400` `{"error":{"code":190,"type":"OAuthException","message":"Invalid OAuth access token - Cannot parse access token"}}` (`auth` = answered). Then a B11 for person 4: her DM `sent`. The stops end |
| 5 | Read `app.channel_connections.status` | Stays `connected` (the probe does not break the connection) |
| 6 | Build the stop again (steps 1–2, new people). `POST {MOCKGRAM}/test/switches {"error":"user_gone_2534014","target":"B13","times":1}` | At the test turn B13 got HTTP `400` `{"error":{"code":100,"error_subcode":2534014,"type":"IGApiException","message":"No matching user found"}}` (`refused` = answered). The test DM goes out |
| 7 | Build the stop again. `POST {MOCKGRAM}/test/switches {"error":"down","target":"B13","times":1}` | At the test turn B13 got HTTP 500 code `2` (unclear). No B11 at this turn. `stop_until` is pushed by the same step (5 min). The 4th person's DM stays `waiting` |

**Pass when:** auth and refused answers let the test DM go, and a 500 keeps the stop. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-sending-watch.service.ts`

### S-META-58 · Hide comment error

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Low | Ready (`permission_missing`, `down`, `slow`, `comment_gone`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live with "hide comment after DM" on.
- **When** Instagram refuses the hide call (B20) with code 10, or answers HTTP 500.
- **Then** the hide ends `hide_failed` (`failed` · `bad_text`), the DM is still sent, and nothing stops.

**Why it matters:** A hide that Meta refuses is minor. It must not stop the account or count as a bad DM text.

**Before you start:** shared setup. New people for each round. Don't run at the same time as other tests that make Mockgram answer 500. Turn the hide off again after the test.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `PATCH {API}/api/v1/app/automations/<TI comment guide id> {"is_hide_comment_after_direct_message_enabled":true}` | 200 |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"B20","times":1}` | 200 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 1 id>","post_id":"<post of TI comment guide>","text":"guide"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | The private reply (B11) got 200. Then the hide (B20, `POST /{comment_id}?hide=true`) got HTTP `400` `{"error":{"code":10,"type":"OAuthException","message":"Application does not have permission for this action"}}` |
| 5 | Read the hide message (`app.instagram_outgoing_messages`, `channel` `comment_hide`) and its newest attempt (`app.instagram_send_attempts`) | `status` `failed`, `reason` `bad_text`. Attempt `result_group` `hide_failed`, `count_group` `none` |
| 6 | Read `app.automation_comment_logs` and `app.instagram_send_lanes` | `hide_status` `failed`. No lane stop. The run goes on |
| 7 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B20","times":1}`. Person 2 comments `guide` | B20 got HTTP 500 code `2`. Also `hide_failed`. No `instagram_down` count (no lane stop) |
| 8 | Contrast: `POST {MOCKGRAM}/test/switches {"error":"slow","target":"B20","times":1}`. Person 3 comments `guide` | The hide is `no_answer`, its message `unknown` |
| 9 | Contrast: `comment_gone` on B20 and on B19 for person 4 (`"user":"<person 4 id>"`). Person 4 comments `guide` | The hide message `skipped` · `deleted_comment` |
| 10 | `PATCH {API}/api/v1/app/automations/<TI comment guide id> {"is_hide_comment_after_direct_message_enabled":false}` | 200 |

**Pass when:** a refused or failed hide ends `hide_failed` and nothing stops. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-error.util.ts`

### S-META-60 · Second private reply to one comment (2534023)

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`reply_sent`, `custom`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and no lane is stopped.
- **When** Instagram answers a private reply with "a private reply was already sent to this comment" (10 / 2534023 or 100 / 2534023).
- **Then** the DM is skipped `duplicate`, or `sent` with no Instagram id when our earlier try was unclear. No `wrong_permission`, no `bad_text`, no stop.

**Why it matters:** If a repeated comment event makes a second private reply, Meta's "one per comment" answer must not stop the whole account after 3 people.

**Before you start:** shared setup. 5 new people. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"reply_sent","target":"B11","times":3}` | 200 |
| 2 | People 1, 2, 3 comment `guide`, one at a time: `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person N id>","post_id":"<post of TI comment guide>","text":"guide"}` | 200 each |
| 3 | `GET {MOCKGRAM}/test/calls` | Each private reply (B11) went with no comment read (B19) before it. Each got HTTP `400`, code `10`, subcode `2534023` |
| 4 | Read their DM rows (`app.instagram_outgoing_messages`) and newest attempts (`app.instagram_send_attempts`) | Each DM `status` `skipped`, `reason` `duplicate`. Attempt `result_group` `already_sent_first` |
| 5 | Read `app.instagram_send_lanes` and `app.channel_connections.status` | No stop on any lane after 3 people. Connection `connected` |
| 6 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"custom":{"status":400,"code":100,"subcode":2534023}}`. Person 4 comments `guide` | Her B11 got HTTP `400`, code `100`, subcode `2534023`. Her DM `skipped` · `duplicate`, attempt `already_sent_first` (not `bad_text`) |
| 7 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person 5 id>","custom":{"status":400,"code":2,"type":"OAuthException","message":"Service temporarily unavailable"}}`, then `POST {MOCKGRAM}/test/switches {"error":"reply_sent","target":"B11","times":1,"user":"<person 5 id>"}` | 200 each |
| 8 | Person 5 comments `guide` | Her first B11 got HTTP 400 code `2`. Her DM `waiting`, `tries` `1`, `not_before` ≈ +1 min (an unclear try) |
| 9 | Wait about 1 min | Her second B11 got 10 / 2534023. Her DM `sent`, `instagram_message_id` null (the first try may have delivered it) |
| 10 | Read `app.instagram_send_lanes` | Still no stop |

**Pass when:** all "already sent" answers end `duplicate` (or `sent` with no id after an unclear try) and nothing stops. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Person 5's first try is an HTTP 400 code 2 answer, not `slow`. With `slow`, Mockgram still delivers after 11 s and sends an echo, so the DM can turn `sent` with that id and the "already sent" answer is never reached.
**Real Instagram check needed:** The app's own code says these codes came from our QA fake and a third-party help page, not from Meta. Check once what Meta really answers to a second private reply on one comment.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-META-61 · "Already sent" answers: code 10900 and the end of an outage stop

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`custom`, `down`) | ⬜ not run |

**In short**
- **Given** `TI DM price` and `TI comment guide` are live and no lane is stopped.
- **When** Instagram answers code `10900` ("already sent") to a private reply, to a direct DM, after an unclear try, and to the test DM of an `instagram_down` stop.
- **Then** 10900 is read as "already sent" (`already_sent_first`): the DM is skipped `duplicate`, or `sent` with no Instagram id after an unclear try. No stop starts. As a stop's test answer, it ends the `instagram_down` stop.

**Why it matters:** S-META-60 covers 10 / 2534023 and 100 / 2534023. Code 10900 comes only from a third-party help page. If Meta uses it and we read it wrong, a repeated comment event could lose DMs or keep the account stopped.

**Before you start:** shared setup. 7 new people. Don't run at the same time as other tests that make Mockgram answer 500. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person 1 id>","custom":{"status":400,"code":10900}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 1 id>","post_id":"<post of TI comment guide>","text":"guide"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her private reply (B11 with `recipient.comment_id`) got HTTP 400, code `10900`. No B19 before or after it |
| 4 | Read her DM row (`app.instagram_outgoing_messages`) and its newest attempt (`app.instagram_send_attempts`) | `channel` `private_reply`, `status` `skipped`, `reason` `duplicate`. Attempt `result_group` `already_sent_first`, `error_code` `10900` |
| 5 | Same switch for person 2. `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Her B11 got HTTP 400, code `10900` |
| 6 | Read her DM row and attempt | `channel` `direct`, `status` `skipped`, `reason` `duplicate`. Attempt `result_group` `already_sent_first` |
| 7 | For person 3: `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person 3 id>","custom":{"status":400,"code":2,"type":"OAuthException","message":"Service temporarily unavailable"}}`, then the 10900 switch for her | 200 each |
| 8 | Person 3 comments `guide` | Her first B11 got HTTP 400 code `2`. Her DM `waiting`, `tries` `1`, `not_before` ≈ +1 min |
| 9 | Wait about 1 min | Her second B11 got code `10900`. Her DM `sent`, `instagram_message_id` null |
| 10 | Read `app.instagram_send_lanes` and `app.channel_connections.status` | No stop on any lane. Connection `connected` |
| 11 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B11","times":3}`. People 4, 5, 6 DM `price`, one at a time (5 s apart) | Each B11 got HTTP 500 code `2`. All 4 lanes `stop_reason` `instagram_down`, `stop_until` ≈ +5 min |
| 12 | Person 7 DMs `price` during the stop | Her DM stays `waiting` |
| 13 | The 10900 switch for person 7 (as step 1) | 200 |
| 14 | Wait for the test turn (about 5 min). `GET {MOCKGRAM}/test/calls` | The account read (B13) comes first and is answered. Then person 7's B11 got code `10900` |
| 15 | Read her DM row, `app.instagram_send_lanes` and `app.instagram_send_stops` | Her DM `skipped` · `duplicate`. The `instagram_down` stops end with `ended_by` `test`. `half_speed_until` ≈ +1 h |
| 16 | `DELETE {MOCKGRAM}/test/switches` | 200 |

**Pass when:** every 10900 answer is read as "already sent", nothing new stops, and the 10900 test answer ends the `instagram_down` stop. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** if the outage watch also set `app.sending_states.all_stop_reason` `instagram_down`, the code reads "already sent" in that all-accounts test as outcome `none` (not good, not bad), so it may not end that stop. Write down what you see. Also note: "already sent" ends only an `instagram_down` stop; under other stops (too fast, blocked, access off) it does not.

**Real Instagram check needed:** Code 10900 comes from a third-party tool's help page (Agorapulse), not from Meta. Check once what Meta really answers to a second private reply on one comment.

**Code:** `instagram-sending/instagram-send-error.util.ts`, `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-SEND-04 · Live opening, window closed

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Low | Ready (`/test/live`, `live_comment`) | ⬜ not run |

**In short**
- **Given** a Live is on and a `live_comment` automation is live. Person E has never DMed (no open window).
- **When** E comments the keyword on the Live.
- **Then** the opening DM goes as a private reply in the fast lane, within seconds, and Instagram takes it (200).

**Why it matters:** A Live viewer would wait in the slow queue and get the reply after the Live is over.

**Before you start:** shared setup. A `live_comment` automation (`target_scope` `any_live`) with one opening DM, live. One new person (E).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/live {"on":true}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"live_comment","user_id":"<E id>","text":"<keyword>"}` | 200 |
| 3 | Read her row in `app.instagram_outgoing_messages` | `lane` `fast`, `channel` `private_reply` |
| 4 | `GET {MOCKGRAM}/test/calls` | Within seconds (under 15 s, no slow box) a B11 with `recipient.comment_id`, answered 200 |
| 5 | Read her row again | `status` `sent` |
| 6 | `POST {MOCKGRAM}/test/live {"on":false}` | 200 |

**Pass when:** the DM goes as a fast private reply within seconds. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-fast-lane.service.ts`

### S-SEND-05 · Direct DM, window closed

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`/test/old-webhook`) | ⬜ not run |

**In short**
- **Given** a DM-keyword automation with 2 messages (message 2 waits 6 min), and F's DM is 1420 min old (her window closes in 5 min).
- **When** message 2 becomes due after her window closed.
- **Then** message 2 is skipped `window_closed` with no Graph call, and her run ends `cancelled` · `window_closed`.

**Why it matters:** We would call Instagram outside the window, get refused, and her run would hang.

**Before you start:** shared setup. A DM-keyword automation (`dm_keyword`) with 2 messages, live: message 1 `wait_minutes` `0`, message 2 `wait_minutes` `6`. One new person (F).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/old-webhook {"type":"dm","user_id":"<F id>","text":"<keyword>","minutes":1420}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls` | Message 1 goes at once (B11 200) |
| 3 | Read her rows in `app.instagram_outgoing_messages` | Message 2: `lane` `fast`, `channel` `direct`, `not_before` ≈ now + 6 min |
| 4 | Wait 7 min. Read message 2 | `status` `skipped`, `reason` `window_closed` |
| 5 | `GET {MOCKGRAM}/test/calls` | No second B11 for F |
| 6 | Read her run in `app.automation_runs` | `status` `cancelled`, `cancel_reason` `window_closed` |

**Pass when:** message 2 is skipped with no Graph call. The repair `repair-closed-windows` may set the same `skipped` · `window_closed` a few seconds before the lane check; neither calls Graph. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-fast-lane.service.ts`, `instagram-sending/instagram-sending-repair.service.ts`

### S-SEND-06 · Live reply too old

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`/test/old-webhook`, `/test/live`) | ⬜ not run |

**In short**
- **Given** a Live is on and a `live_comment` automation is live.
- **When** a Live comment arrives that is 245 min old.
- **Then** its private reply expires `live_ended` (limit 240 min), with no Graph call.

**Why it matters:** People would get a private reply about a Live that ended hours ago.

**Before you start:** shared setup. A `live_comment` automation (`target_scope` `any_live`) with one opening DM, live. One new person (G).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/live {"on":true}` | 200 |
| 2 | `POST {MOCKGRAM}/test/old-webhook {"type":"live_comment","user_id":"<G id>","text":"<keyword>","minutes":245}` | 200 |
| 3 | Read her row in `app.instagram_outgoing_messages` | `lane` `fast`, `channel` `private_reply`, `trigger_occurred_at` ≈ now − 245 min |
| 4 | Within seconds, read it again | `status` `expired`, `reason` `live_ended` (`liveReplyMaximumAgeMinutes` `240`) |
| 5 | `GET {MOCKGRAM}/test/calls` | No B11 for G |
| 6 | `POST {MOCKGRAM}/test/live {"on":false}` | 200 |

**Pass when:** the reply expires with no Graph call. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-fast-lane.service.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-SEND-08 · Window length

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`/test/old-webhook`) | ⬜ not run |

**In short**
- **Given** `TI DM price` (one message) is live.
- **When** I1's DM is 23 h 44 m old and I2's DM is 23 h 46 m old.
- **Then** I1's answer is sent. I2's answer is skipped `window_closed` with no Graph call (window = last DM + 24 h − 15 min).

**Why it matters:** A few minutes off and we either drop good answers or send ones Instagram refuses.

**Before you start:** shared setup. Two new people (I1, I2).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/old-webhook {"type":"dm","user_id":"<I1 id>","text":"price","minutes":1424}` | 200 (23 h 44 m ago) |
| 2 | `POST {MOCKGRAM}/test/old-webhook {"type":"dm","user_id":"<I2 id>","text":"price","minutes":1426}` | 200 (23 h 46 m ago) |
| 3 | Read I1's row in `app.instagram_outgoing_messages`. `GET {MOCKGRAM}/test/calls` | `lane` `fast`, `channel` `direct`. B11 200. `status` `sent` |
| 4 | Read I2's row. Same call log | `status` `skipped`, `reason` `window_closed` (`CONTACT_CHAT_WINDOW_MS`). No B11 for I2 |

**Pass when:** the first is sent and the second is skipped. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `contact/contact.constants.ts`, `contact/contact-chat-window.util.ts`, `instagram-sending/instagram-fast-lane.service.ts`

### S-SEND-09 · Ad window

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`/test/ads`, `ad_dm`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live and a chat was started from an ad.
- **When** she DMs `price` 5 days after the ad chat started (and, in a second round, 7 days after).
- **Then** at 5 days the answer is sent (the ad window is 7 d − 15 min and the later window wins). At 7 days it is skipped `window_closed` with no Graph call.

**Why it matters:** Ad chats would lose their 7-day window, and paid leads would get no answer.

**Before you start:** shared setup. Two new people (J and K).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/ads {"post_id":"<a post id>","name":"TI ad"}` | 200. Note the ad id |
| 2 | `POST {MOCKGRAM}/test/old-webhook {"type":"ad_dm","user_id":"<J id>","text":"price","days":5,"ad_id":"<ad id>"}` | 200 |
| 3 | Read her row in `app.contact_activities` | `ad_conversation_started_at` and `last_direct_message_received_at` are 5 days back |
| 4 | Read her row in `app.instagram_outgoing_messages`. `GET {MOCKGRAM}/test/calls` | `lane` `fast`, `channel` `direct`. B11 answers 200 (Mockgram allows 7 d after `ad_dm`). `status` `sent` |
| 5 | Same as step 2 for K with `"days":7` | K's answer `skipped` · `window_closed` (past 7 d − 15 min). No B11 for K |

**Pass when:** the 5-day answer is sent and the 7-day one is skipped. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `contact/contact.constants.ts`, `contact/contact-chat-window.util.ts`

### S-SEND-11 · Private reply limit

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`rate_17`, `/test/old-webhook`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and the slow lane is stopped.
- **When** a private reply is still waiting when the comment turns 7 d − 30 min old.
- **Then** it expires `expired`, with no Graph call (by the repair duty, or by the slow lane's own check).

**Why it matters:** We would send private replies after Instagram's 7-day limit and get refused.

**Before you start:** shared setup. Three new people (one to stop the lane, L, and one more).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"rate_17","target":"B11","times":1}`. Then another person comments `guide` (`/test/act` `comment` on the `TI comment guide` post) | Her B11 got HTTP 400 code `17`. The slow lane is `stopped`, `stop_reason` `too_fast` (15 min) |
| 2 | `POST {MOCKGRAM}/test/old-webhook {"type":"comment","user_id":"<L id>","post_id":"<post of TI comment guide>","text":"guide","minutes":10045}` | 200 (7 d − 35 min ago: 5 min left for a private reply) |
| 3 | Read her row in `app.instagram_outgoing_messages` | `lane` `slow`, `channel` `private_reply`, waiting, `trigger_occurred_at` ≈ now − 10045 min |
| 4 | Wait 6–7 min. Read her row. `GET {MOCKGRAM}/test/calls` | The repair `repair-expiry` (each minute) set `status` `expired`, `reason` `expired`. No B11 for L |
| 5 | Lane check, after the slow-lane stop ended: the third person's comment with `"minutes":10052` (same body as step 2) | The slow lane's pick (or the repair, if it runs first) sets `expired` · `expired`. No B11 |

**Pass when:** both late private replies expire with no Graph call. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-slow-lane.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.ts`, `instagram-sending/instagram-sending-repair.service.ts`

### S-SEND-27 · Resend proved by echo

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** the send fence is on, a private reply waits after an unclear try, and Instagram's echo of the same message is already held.
- **When** the app's retry claims the message.
- **Then** it is saved `sent` with the echo's id, and no second Graph call is made.

**Why it matters:** After a lost answer, we would send a DM again that Instagram already delivered.

**Before you start:** shared setup. One new person. Mockgram can't lose an answer and reopen the message, so the held echo is written in `magnozy_ti` by hand. Row change (ask first). Restart mode: `send-fence` (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Restart the test copy: `node mockgram/start-app.js --mode send-fence` (ask first) | It runs with `SEND_FENCE_ENABLED=true` |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<her id>","custom":{"status":400,"code":2,"type":"OAuthException","message":"Service temporarily unavailable"}}` | 200 |
| 3 | She comments `guide` on the `TI comment guide` post (`/test/act` `comment`) | Her private reply (B11) got HTTP 400 code 2. Her row `waiting`, `tries` `1` |
| 4 | Read her newest row in `app.instagram_send_attempts` | `call_started_at` in the last 15 min, `provider_message_id` null, a `payload_fingerprint` |
| 5 | Before her `not_before`: in one transaction, `SELECT set_config('app.current_organization_public_id', '<org public id>', true)`, then `INSERT INTO app.instagram_unmatched_echoes (organization_id, channel_account_id, contact_id, provider_message_id, payload_fingerprint, received_at) VALUES (<attempt organization_id>, <attempt channel_account_id>, <attempt contact_id>, '<new Meta id>', '<attempt payload_fingerprint>', clock_timestamp())` (ask first) | 1 row |
| 6 | Wait for her retry (about 1 min). Read her row | `status` `sent`, `instagram_message_id` = the echo's id |
| 7 | `GET {MOCKGRAM}/test/calls` | No new B11 for her |
| 8 | Read the echo row and her attempt. Read the worker's `GET /metrics` | The echo row is gone. The attempt holds the echo's id (`provider_message_id`). `duplicate_delivery_total{net="resend"}` went up by 1 |
| 9 | Restart the test copy normally (ask first) | It runs |

**Pass when:** the message is saved `sent` from the echo, with no second Graph call. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.ts`

### S-SEND-28 · Echo before save

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`/test/delivery` `echo` `early`) | ⬜ not run |

**In short**
- **Given** the send fence is on and Mockgram sends our echo before it answers the send.
- **When** person U DMs `price`.
- **Then** one message is saved `sent` with Instagram's id, the echo is matched, and counts go up by 1 only.

**Why it matters:** An early echo would be saved as a second message and double our counts.

**Before you start:** shared setup. One new person (U). Restart mode: `send-fence` (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Restart the test copy: `node mockgram/start-app.js --mode send-fence` (ask first) | It runs with `SEND_FENCE_ENABLED=true` |
| 2 | `POST {MOCKGRAM}/test/delivery {"echo":"early"}` | 200 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<U id>","text":"price"}` | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | Mockgram sent the echo (`is_echo`, `mid` = the coming `message_id`), then answered B11 200 with the same `message_id` |
| 5 | Read her row in `app.instagram_outgoing_messages` and `app.instagram_unmatched_echoes` | One row, `status` `sent`, `instagram_message_id` = that id. No echo left for her |
| 6 | Read `app.instagram_send_minute_counts` and the day count. Open her conversation | Both went up by 1 only. Her conversation shows one outgoing message |
| 7 | `POST {MOCKGRAM}/test/delivery {"echo":"normal"}`. Restart the test copy normally (ask first) | 200 |

**Pass when:** one message is saved and counted once. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.ts`

### S-SEND-29 · 200 without id

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`ok_no_message_id`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live.
- **When** Instagram answers our DM with HTTP 200 but no `message_id`.
- **Then** the DM is saved `sent` with a null id, with no retry.

**Why it matters:** A good send would be read as an error and sent again.

**Before you start:** shared setup. One new person (V).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"ok_no_message_id","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<V id>","text":"price"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | Her B11 answered 200 with no `message_id` |
| 4 | Read her row in `app.instagram_outgoing_messages` | `status` `sent`, `instagram_message_id` null |
| 5 | Watch 60 s. Same call log | No retry and no second B11 |

**Pass when:** the DM is saved `sent` with a null id, once. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-compose.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-SEND-31 · Usage 80 %

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`/test/usage` `fixed`) | ⬜ not run |

**In short**
- **Given** Instagram's usage headers say 80 % for the account.
- **When** people comment and the app sends private and public replies.
- **Then** the slow pace starts: private replies about one per 12 s (box doubled), public replies at least 40 s apart. Back to 6 s / 20 s at 10 %.

**Why it matters:** Close to Meta's limit, we would keep full speed and hit the hard limit.

**Before you start:** shared setup. A comment automation with a public reply, "Reply like a person" on (`is_reply_like_person_enabled` `true`), `public_reply_hour_limit` `0`, live. `PATCH {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/settings {"opening_hour_limit":600}` (put back after). 17 new people. Nothing else sends on the account. If the slow or reply lane still has a `half_speed_until` ahead (left by an earlier stop), set it to now − 1 s in `app.instagram_send_lanes` and put it back after. Runs alone. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":80}` | 200 |
| 2 | One person DMs `price` | Her B11 answer carries 80 %. `app.channel_connection_usages` holds the account's entry with `usage_percent` `80` |
| 3 | 10 people comment the keyword on the post (`/test/act` `comment`) | 200 each |
| 4 | `GET {MOCKGRAM}/test/calls` | Private replies (B11) come about one per 12 s. Public replies (B12) are at least 40 s apart. ("Reply like a person" skips about 20 % of public replies at random.) |
| 5 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":10}`. One more person DMs `price` | Stored usage is 10 % |
| 6 | 5 more people comment | The pace is back to 6 s boxes and a 20 s gap |
| 7 | `POST {MOCKGRAM}/test/usage {"mode":"off"}` | 200 |

**Pass when:** the pace doubles at 80 % and is normal again at 10 %. The slow pace starts when the account's `x-business-use-case-usage` entry reaches 80. `x-app-usage` at 80 slows only organizations with 20 % or more of the calls, and only with `BILLING_PERIOD_COUNTERS_ENABLED` on. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** The fast lane goes first; other lanes wait up to 2 min. Make sure no fast-lane message is waiting while you measure, or a gap can look too long. Going live also starts a 7-day past-comments read (extra `B18` calls); they are not part of this test.

**Code:** `channel-connection/channel-connection-meta/meta-graph-usage.util.ts`, `instagram-sending/instagram-send-pace.util.ts`

### S-SEND-32 · Usage 95 %

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`/test/usage` `fixed`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live.
- **When** Instagram's business usage entry for the account says 95 %.
- **Then** the slow lane waits 15 min (`wait_reason` `box`) with no B11, then sends again.

**Why it matters:** We would keep calling at 95 % and push the account into a hard block.

**Before you start:** shared setup. Three new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":95}` | 200 (business entry at 95, no regain time) |
| 2 | Person 1 comments `guide` | Her B11 goes, and its answer brings the 95 |
| 3 | Read `app.channel_connection_usages` | `usage_percent` `95`, `wait_until` = `read_at` + 15 min |
| 4 | Persons 2 and 3 comment `guide`. Read the slow row in `app.instagram_send_lanes` | `next_run_at` = `wait_until`, `wait_reason` `box` |
| 5 | `GET {MOCKGRAM}/test/calls` up to `wait_until` | No B11 for 15 min |
| 6 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":10}` | After `wait_until`, sends start again (slow pace first, as the stored 95 holds until a new answer) |
| 7 | `POST {MOCKGRAM}/test/usage {"mode":"off"}` | 200 |

**Pass when:** a business entry at 95 or more makes the lane wait 15 min, then send. `x-app-usage` at 95 gives only the slow pace, never a wait. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** The fast lane goes first; other lanes wait up to 2 min. After `wait_until`, the first slow-lane send can come up to 2 min later if a fast-lane message is waiting. Look at that time.

**Code:** `channel-connection/channel-connection-meta/meta-graph-usage.util.ts`, `instagram-sending/instagram-send-core.service.ts`

### S-SEND-33 · Regain time below 95 %

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`/test/usage` `regain_min`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live.
- **When** Instagram's usage entry is 50 % but says `estimated_time_to_regain_access` 10.
- **Then** the slow lane waits 10 min anyway, then sends at normal pace.

**Why it matters:** Meta told us to wait. Sending anyway keeps the account blocked longer.

**Before you start:** shared setup. Three new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":50,"regain_min":10}` | 200 |
| 2 | Person 1 comments `guide` | Her B11 answer carries `estimated_time_to_regain_access` `10` at 50 % |
| 3 | Read `app.channel_connection_usages` | `wait_until` = `read_at` + 10 min |
| 4 | Persons 2 and 3 comment `guide`. Read the slow row in `app.instagram_send_lanes`. `GET {MOCKGRAM}/test/calls` | The slow lane waits until `wait_until` (`wait_reason` `box`). No B11 for 10 min |
| 5 | Before the 10 min end: `POST {MOCKGRAM}/test/usage {"regain_min":0}` | After `wait_until`, sends go at normal pace (50 % is under 80) |
| 6 | `POST {MOCKGRAM}/test/usage {"mode":"off"}` | 200 |

**Pass when:** the lane waits 10 min, then sends at normal pace. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** The fast lane goes first; other lanes wait up to 2 min. The "normal pace after `wait_until`" check can be off by up to 2 min if a fast-lane message is waiting.

**Code:** `channel-connection/channel-connection-meta/meta-graph-usage.util.ts`

### S-SEND-34 · No usage header

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Low | Ready (`custom`) | ⬜ not run |

**In short**
- **Given** `TI comment guide` is live and the account has no stored high usage.
- **When** Instagram answers our sends with neither usage header.
- **Then** nothing is written to the usage table, and the pace stays normal (one B11 per 6 s, no wait).

**Why it matters:** A missing header could be read as 0 % or as an error, and freeze or rush sending.

**Before you start:** shared setup. `PATCH {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/settings {"opening_hour_limit":600}` (put back after). The account is not at half speed and has no stored usage of 80 % or more. 5 new people.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {MOCKGRAM}/test/usage` | Mode `off`. Its headers have no `x-business-use-case-usage` |
| 2 | Read `app.channel_connection_usages` for the account | Note the rows |
| 3 | For each of the 5 people: `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B11","times":1,"user":"<person id>","custom":{"status":200,"body":"{\"recipient_id\":\"<person id>\",\"message_id\":\"m_ti_<unique>\"}","headers":{"x-app-usage":""}}}` | 200 each |
| 4 | The 5 people comment `guide` | 200 each |
| 5 | `GET {MOCKGRAM}/test/calls` | B11 calls go one per 6 s box (5 sends within 31 s), no wait |
| 6 | Read `app.channel_connection_usages` again | Unchanged: no business entry is written for the account |

**Pass when:** the pace is unchanged and nothing is written. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** The fast lane goes first; other lanes wait up to 2 min, so keep fast-lane work away while you measure. Use `custom` with an empty `x-app-usage` header to get an answer with neither usage header.

**Code:** `channel-connection/channel-connection-meta/meta-graph-usage.util.ts`

### S-SEND-39 · App limit, 2 accounts

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`app_limit`) | ⬜ not run |

**In short**
- **Given** two connected accounts A and B, each with a live `price` automation, and FAIR sending off.
- **When** Instagram answers code `4` with no subcode on A, then on B within 5 min.
- **Then** all accounts stop `app_limit` for 15 min, then 30 and 60 min on the next ones.

**Why it matters:** An app-wide limit hits every account. Going on would get the whole app blocked.

**Before you start:** shared setup. `FAIR_SENDING_ENABLED` off. A second connected account B with its own live `price` automation (ask first). Two new people. Runs alone. Row change (ask first). Time jump (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"app_limit","target":"B11","times":1}` and the same on B: `POST {MOCKGRAM}/test/switches?account=<B username> {"error":"app_limit","target":"B11","times":1}` | 200 each |
| 2 | Person 1 DMs account A `price` (`POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 1 id>","text":"price"}`) | Her B11 got HTTP 400, code `4`, no subcode |
| 3 | Read A's lanes in `app.instagram_send_lanes` and `app.sending_states` | A's fast and broadcast lanes `stopped`, `too_fast`. `app_limit_channel_account_id` = A, `app_limit_seen_at` ≈ now |
| 4 | Within 5 min, person 2 DMs account B: `POST {MOCKGRAM}/test/act?account=<B username> {"type":"dm","user_id":"<person 2 id>","text":"price"}` | Her B11 got code 4 again |
| 5 | Read `app.sending_states`. `GET {API}/api/v1/app/social/instagram/accounts/<id>/sending-status` for A and for B | `all_stop_reason` `app_limit`, `all_stop_until` ≈ now + 15 min. Both show `all_accounts_stop.reason` `app_limit` |
| 6 | Repeat after each stop (move the stop times to now in `magnozy_ti`, ask first) | The next all stop is 30 min, then 60 min (`all_stop_count`) |

**Pass when:** both accounts stop `app_limit` on the 15/30/60 ladder. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/sending-state.service.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-SEND-42 · Permission refused, 3 people

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`permission_missing`) | ⬜ not run |

**In short**
- **Given** `TI DM price` is live.
- **When** Instagram refuses DMs to 3 different people in a row with code `10` (no subcode).
- **Then** all lanes stop `wrong_permission` with no end time, until the account is reconnected.

**Why it matters:** A lost permission would make us send refused calls for every person.

**Before you start:** shared setup. Four new people (AA, AB, AC, AD). Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"B11","times":3}` | 200 |
| 2 | AA, AB, AC DM `price` one after the other, with no other send in between | Each B11 got HTTP 400 code `10` |
| 3 | Read `app.instagram_send_lanes` and `app.instagram_send_stops` | Every lane `state` `stopped`, `stop_reason` `wrong_permission`, `stop_until` null. The stop rows have no end (`ended_at` and `stop_until` null) |
| 4 | AD DMs `price` during the stop | Her DM waits |
| 5 | Wait 20 min. Read the lanes. `GET {MOCKGRAM}/test/calls` | Still stopped. No test send (no B11) |
| 6 | Reconnect the account (Meta login through Mockgram again, as in the shared setup) | The stops end. AD's waiting DM goes (B11 200) |

**Pass when:** all lanes stop with no end and only a reconnect ends it. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`, `instagram-sending/instagram-sending.constants.ts`

### S-SEND-43 · Permission refused, 1 person

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`permission_missing`) | ⬜ not run |

**In short**
- **Given** three DM-keyword automations are live.
- **When** Instagram refuses 3 DMs to the same person (AD) with code `10`.
- **Then** the account does not stop: the rule needs 3 different people in a row.

**Why it matters:** One person's odd refusal would stop the whole account for everyone.

**Before you start:** shared setup. Three DM-keyword automations live (for example `TI DM price` plus two with the words `info` and `link`). Two new people (AD and one more). Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"B11","times":3,"user":"<AD id>"}` | 200 |
| 2 | AD DMs the three words one after the other | Each B11 got HTTP 400 code `10` |
| 3 | Read `app.instagram_send_lanes` and `app.instagram_send_stops` | No `stop_reason` `wrong_permission`. No new stop row |
| 4 | Another person DMs `price` | Her B11 answered 200 |

**Pass when:** nothing stops. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-sending/instagram-send-core.service.ts`

### S-CMOD-04 · Reply to a deleted comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Low | Ready (`comment_delete`, `comment_gone`) | ⬜ not run |

**In short**
- **Given** a person's comment is in the app's comment inbox, and she then deletes it on Instagram (no webhook comes).
- **When** the team replies to that comment from the app.
- **Then** Instagram refuses the reply (code `100`, subcode `33`). One comment read (B19) confirms it is gone, and the app answers `404` `instagram_comment_not_found` and stops listing the comment. If the read still finds the comment, the app answers `503` `instagram_unavailable` and changes nothing.

**Why it matters:** The team must get a clear "comment not found", not a vague error. And a comment that still exists must never be marked deleted because of one refusal.

**Before you start:** shared setup. Two new people. Comment texts that no automation answers. These routes have no website page yet; call them directly.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<person 1 id>","post_id":"<a post id>","text":"nice post"}` | 200. Note `comment_id` |
| 2 | `GET {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/comments` | Her comment is listed. Note its `id` (`igco_…`). `reply_state` `none` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"comment_delete","user_id":"<person 1 id>","comment_id":"<comment_id>","silent":true}` | 200, `sent` `false` (deleted in Mockgram only; no webhook) |
| 4 | `POST {API}/api/v1/app/social/instagram/accounts/<channel_account_id>/comments/<igco id>/replies` with header `X-Idempotency-Key: <new key>` and body `{"text":"Thanks!"}` | `404`, `error.reason` `instagram_comment_not_found` |
| 5 | `GET {MOCKGRAM}/test/calls` | One B12 (`POST /{comment_id}/replies`) got HTTP 400, code `100`, subcode `33`. Then one B19 (`GET /{comment_id}?fields=id,hidden`) got the same. No second B12 |
| 6 | Step 2 again | Her comment is not listed any more (deleted comments are not listed) |
| 7 | Person 2 comments as in step 1. Step 2 again | Her comment is listed. Note its `id` |
| 8 | `POST {MOCKGRAM}/test/switches {"error":"comment_gone","target":"B12","times":1,"user":"<person 2 id>"}` | 200 |
| 9 | Reply to person 2's comment as in step 4 (new key) | `503`, `error.reason` `instagram_unavailable` |
| 10 | `GET {MOCKGRAM}/test/calls` | Her B12 got HTTP 400, code `100`, subcode `33`. Then a B19 answered 200 with the comment |
| 11 | Step 2 again | Person 2's comment is still listed, `reply_state` `none` |

**Pass when:** a gone comment gives `404` `instagram_comment_not_found`, and a comment still there gives `503` with nothing changed. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** the comment routes are for team organizations only (a personal one answers `422`). Make sure the test organization is a team organization.

**Code:** `instagram-account/instagram-comment/instagram-comment.service.ts`, `instagram-account/instagram-comment/instagram-comment.routes.ts`, `instagram-sending/instagram-send-compose.service.ts`

### S-ICE-03 · Setting starter questions fails

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | Medium | Ready (`down` on B15) | ⬜ not run |

**In short**
- **Given** no starter-question automation is live yet, so `starter_questions_set_at` is empty.
- **When** a starter-question automation goes live and Instagram answers the ice-breaker call (B15) with HTTP 500.
- **Then** the app tries again on its ladder (after 1 min, then 5 min, …). `starter_questions_set_at` stays empty until Instagram takes the list, then it is set. The account is not broken.

**Why it matters:** If a failed set is silent, the questions never show in Instagram and the owner never knows. The empty `starter_questions_set_at` is the sign the app shows.

**Before you start:** shared setup. No live `starter_question` automation on the account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-accounts/<channel_account_id>` | `instagram.starter_questions_set_at` `null` |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B15","times":2}` | 200 |
| 3 | Make a starter-question automation: `POST {API}/api/v1/app/automations` with `"trigger_type":"starter_question"`, `"starter_questions":["TI question one"]` and one text message in `steps`. Then `POST {API}/api/v1/app/automations/<id>/go-live` | 200 each |
| 4 | `GET {MOCKGRAM}/test/calls` | A B15 (`POST /<ig id>/messenger_profile`) got HTTP 500 code `2`. Its body has `platform` `instagram` and `ice_breakers` with your question; the payload starts with `starter:` |
| 5 | Step 1 again. Look at the worker output | Still `null`. The worker logs `app.instagram_account.task.try_failed` |
| 6 | Wait about 1 min. `GET {MOCKGRAM}/test/calls` | A second B15, about 1 min after the first. Also HTTP 500 |
| 7 | Wait about 5 min. Same call log | A third B15, about 5 min after the second. Answered 200 `{"result":"success"}` |
| 8 | Step 1 again | `starter_questions_set_at` ≈ the time of the 200 |
| 9 | Read `app.channel_connections.status` | Stays `connected` (a 500 does not break the account) |
| 10 | Delete the automation | 200 |

**Pass when:** the failed set is retried on the 1 / 5 min ladder, and the stamp is set only after Instagram takes it. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** the exact `steps` body for a starter-question automation (Mockgram builds one with `automationBody` in `mockgram/lib/cases/_flow.js`). Note: code `190`, or code `10` / `200`–`299`, on B15 breaks the account instead of retrying; that is not tested here.

**Code:** `instagram-account/workers/instagram-account-tasks.processor.ts`, `automation/automation.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-INBOX-03 · Team reply after 24 hours is refused clearly

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 3. Instagram answers us | High | Ready (`/test/old-webhook`, `outside_window`) | ⬜ not run |

**In short**
- **Given** her last DM is older than 24 hours (the app counts 24 h − 15 min).
- **When** the team replies to her from the inbox.
- **Then** the app refuses before calling Instagram: `409` `instagram_conversation_window_closed` with `window_ends_at`. And if Instagram itself refuses a reply with code `10`, subcode `2534022`, the reply is kept as `failed` with `failure_reason` `window_closed`.

**Why it matters:** Instagram refuses replies outside the 24-hour window. The team must see why, and we must not waste calls.

**Before you start:** shared setup. Two new people. No live automation answers `hi` (no default reply), so the only B11 for them is the team reply.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/old-webhook {"type":"dm","user_id":"<person 1 id>","text":"hi","minutes":1500}` | 200 |
| 2 | `GET {API}/api/v1/app/social/instagram/conversations` | Her conversation is listed. Note its id |
| 3 | `POST {API}/api/v1/app/social/instagram/conversations/<conv id>/messages` with header `X-Idempotency-Key: <new key>` and body `{"text":"Sorry for the late reply"}` | `409`, `error.reason` `instagram_conversation_window_closed`, `error.window_ends_at` ≈ now − 75 min (her DM time + 23 h 45 min) |
| 4 | `GET {MOCKGRAM}/test/calls` | No B11 for person 1 |
| 5 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<person 2 id>","text":"hi"}` | 200 |
| 6 | `POST {MOCKGRAM}/test/switches {"error":"outside_window","target":"B11","times":1,"user":"<person 2 id>"}` | 200 |
| 7 | Reply in person 2's conversation as in step 3 (new key) | `200`. The reply has `send_status` `failed`, `failure_reason` `window_closed` |
| 8 | `GET {MOCKGRAM}/test/calls` | One B11 for person 2, answered HTTP 400 `{"error":{"code":10,"error_subcode":2534022,"type":"OAuthException","message":"This message is sent outside of allowed window."}}` |

**Pass when:** both ways give the team a clear "window closed", and the first makes no Graph call. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.ts`, `contact/contact-chat-window.util.ts`

---

## 4. We read from Instagram (31)

Profiles, posts, stories, comments, mentions, insights.

### S-CONT-02 · New contact profile is read from Graph

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | High | Ready (`custom` on `B10`) | ⬜ not run |

**In short**
- **Given** a new person with no contact yet
- **When** she sends her first DM
- **Then** the app reads her profile from Instagram once and saves name, username, picture, followers and follow state

**Why it matters:** Without this read the contact list shows bare ids, and follow-gated flows don't know who follows.

**Before you start:** shared setup. A new test user (no contact yet).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B10","user":"<her id>","times":1,"custom":{"status":200,"body":"{\"id\":\"<her id>\",\"name\":\"Anya Test\",\"username\":\"anya.test\",\"profile_pic\":\"https://scontent.xx.fbcdn.net/anya.jpg\",\"follower_count\":120,\"is_user_follow_business\":true,\"is_business_follow_user\":false}"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 3 | Look at the `instagram-tasks` queue | One job `contact-profile-<con_…>` at priority 10 |
| 4 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B10` call `GET /<her id>?fields=name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user`, status 200 |
| 5 | DB `magnozy_ti`: her `app.contacts` row | `username`, `full_name`, `profile_picture_url`, `followers_count` set from the answer; `is_following_account` = true with `follow_checked_at` set; `is_followed_by_account` = false |

**Pass when:** one profile read, and all fields saved as Instagram answered. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-contact-profile-read.processor.ts`, `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CONT-03 · Profile read error keeps the contact

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | High | Ready (`user_gone_2534014`, `down` on `B10`) | ⬜ not run |

**In short**
- **Given** two new people; Instagram refuses the first one's profile read (400) and is down for the second (500)
- **When** each sends a first DM
- **Then** both contacts are kept with an empty profile, the error is logged, and the read is not tried again

**Why it matters:** A profile read error must not drop the person or loop on Meta calls.

**Before you start:** shared setup. Two new test users.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"user_gone_2534014","target":"B10","user":"<user 1 id>"}` and `POST {MOCKGRAM}/test/switches {"error":"down","target":"B10","user":"<user 2 id>"}` | 200 each (user 1: 400 code 100 / 2534014; user 2: 500) |
| 2 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<user 1 id>","text":"hi"}`, then the same for user 2 | 200 each |
| 3 | Read the app log | `app.instagram_webhook.contact_profile_read_failed` for each, `jobId` = `contact-profile-<con_…>` |
| 4 | DB: both `app.contacts` rows | Each row exists (`deleted_at` empty); `username`, `full_name`, `profile_picture_url`, `followers_count` empty |
| 5 | Wait 5 s. `GET {MOCKGRAM}/test/calls?user=<id>` for each | One `B10` call each (no retry) |

**Pass when:** both contacts stay, with no profile and no second read. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-contact-profile-read.processor.ts`

### S-CONT-05 · Missing profile fields are not blanked

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`custom` on `B10`) | ⬜ not run |

**In short**
- **Given** a new person whose first event is a comment with `from.username` = `anya.test`
- **When** Instagram's profile answer has a name, no username, and `is_user_follow_business` as the string `"true"`
- **Then** the username stays, the string follow flag is not saved, and the name is saved

**Why it matters:** A thin Meta answer must not blank good data or save a wrong follow state.

**Before you start:** shared setup. A new test user with username `anya.test` (`POST {MOCKGRAM}/test/users {"username":"anya.test"}`). A post P of the account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B10","user":"<her id>","times":1,"custom":{"status":200,"body":"{\"id\":\"<her id>\",\"name\":\"Anya Test\",\"is_user_follow_business\":\"true\"}"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<P>","text":"nice"}` | 200; her contact is made with username `anya.test`; a task `contact-profile-<con_…>` is added |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B10` call |
| 4 | DB: her `app.contacts` row | `username` still `anya.test`; `is_following_account` and `follow_checked_at` empty; `full_name` = `Anya Test` |

**Pass when:** stored values are kept and only the real field is saved. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-contact-profile-read.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CONT-12 · Comment sets the username; a DM does not blank it

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a new person `anya.test`
- **When** she comments (the webhook carries `from.username`), then sends a DM (no username)
- **Then** the username from the comment stays

**Why it matters:** Instagram's DM webhook has no username; without this every DM would wipe the name the team sees.

**Before you start:** shared setup. A new test user `anya.test` (`POST {MOCKGRAM}/test/users {"username":"anya.test"}`). A post P.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<P>","text":"hello"}` | 200 |
| 2 | DB: her `app.contacts` row | `username` = `anya.test` |
| 3 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 4 | DB: her `app.contacts` row | `username` still `anya.test` |

**Pass when:** the username survives the DM. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `contact/contact.repository.ts`

### S-CONT-13 · New username on a later comment

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready (`custom_item`) | ⬜ not run |

**In short**
- **Given** a contact saved as `anya.test` from her comment
- **When** the same Instagram id comments again with `from.username` = `anya.new`
- **Then** the username is updated and `updated_at` moves

**Why it matters:** People rename their Instagram account; we must show the new name.

**Before you start:** shared setup. Steps 1–2 of S-CONT-12 done (her contact has `username` `anya.test`). Write down her `app.contacts.updated_at`.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"custom_item","user_id":"<her id>","change":{"field":"comments","value":{"id":"<new comment id>","text":"again","from":{"id":"<her id>","username":"anya.new"},"media":{"id":"<P>","media_product_type":"FEED"},"timestamp":<now, Unix seconds>}}}` | 200 |
| 2 | DB: her `app.contacts` row | `username` = `anya.new`; `updated_at` later than before |

**Pass when:** the new username is saved. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `contact/contact.repository.ts`

### S-CONT-14 · Mention author becomes a contact

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`mention`) | ⬜ not run |

**In short**
- **Given** a new person with no contact
- **When** she @mentions the account in a comment (webhook field `mentions`)
- **Then** the app reads the mention from Instagram, makes her contact, and reads her profile

**Why it matters:** The mention webhook carries no author; only the read names her. Without it, people who mention the brand never reach the contact list.

**Before you start:** shared setup. A new test user.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"mention","user_id":"<her id>","where":"comment"}` | 200; keep `comment_id` and `media_id`. The webhook is `changes` field `mentions` with `value.comment_id` and `value.media_id` |
| 2 | `GET {MOCKGRAM}/test/calls` | `B25` call `GET /<account id>?fields=mentioned_comment.comment_id(<comment_id>){text,username,timestamp,from{id,username}}`; answer `from.id` = her id |
| 3 | DB: `app.contacts` and `app.contact_activities` | A new contact for her; `last_message_received_at` = the `mentioned_comment.timestamp` of that answer; `last_direct_message_received_at` empty |
| 4 | Queue + call log | A `contact-profile-<con_…>` job and one `B10` profile call |

**Pass when:** she becomes a contact with the mention time, and no DM window is opened. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** the shape of the mention read (`from{id,username}`) is not confirmed by Meta (the app's note: owner test EO1).

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-CONT-15 · Comment does not open the DM window

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready | ⬜ not run |

**In short**
- **Given** a new person whose first event is a comment
- **When** she later sends a DM, then a story reply
- **Then** the comment leaves `last_direct_message_received_at` empty; the DM and the story reply set it

**Why it matters:** Instagram's 24-hour window opens only on a DM. If a comment looked like one, our DMs would be refused by Meta.

**Before you start:** shared setup. A new test user. A post P.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<her id>","post_id":"<P>","text":"hello"}` | 200 |
| 2 | DB: her `app.contact_activities` row | `last_direct_message_received_at` empty; `comment_count` = 1 |
| 3 | `POST {MOCKGRAM}/test/act {"type":"dm","user_id":"<her id>","text":"hi"}` | 200 |
| 4 | DB: same row | `last_direct_message_received_at` = the DM time |
| 5 | `POST {MOCKGRAM}/test/stories {"name":"cont15"}`, then `POST {MOCKGRAM}/test/act {"type":"story_reply","user_id":"<her id>","story_id":"<story id>","text":"wow"}` | 200 each |
| 6 | DB: same row | `last_direct_message_received_at` = the story reply time |

**Pass when:** only the DM and the story reply move the DM time. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `contact/contact.service.ts`, `contact/contact.repository.ts`

### S-CONT-21 · Scoped id per account

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`/test/multi`) | ⬜ not run |

**In short**
- **Given** two Mockgram accounts connected to the same team
- **When** the same sender id DMs both accounts
- **Then** the app makes two contacts, one per account

**Why it matters:** Instagram ids are scoped per account. Mixing them would leak one account's contact data into another.

**Before you start:** shared setup. A second Mockgram account connected to the same team (a plan with 2 accounts). Runs alone. Row change (ask first): the plan change.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Give the second account a user with the same id as her. Mockgram makes a new id for every user, so add her id to the second account's `users` table in Mockgram | The same id exists in both accounts |
| 2 | `POST {MOCKGRAM}/test/multi {"accounts":["<account 1 username>","<account 2 username>"],"actions":[{"type":"dm","user_id":"<her id>","text":"hi"}]}` | 200 (the webhook post answered 200) |
| 3 | DB: `app.contacts` where `instagram_user_id` = her id | Two rows, one per `channel_account_id` |

**Pass when:** there are two contacts. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `contact/contact.repository.ts`

### S-INTAKE-12 · Late comment gets Meta's time

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`old-webhook`, `custom` on `B19`) | ⬜ not run |

**In short**
- **Given** a comment webhook that arrives over 60 min after its own time
- **When** the app takes it in
- **Then** it asks Instagram for the comment's real time (`?fields=timestamp`) and uses that time; a comment only 50 min late is not read

**Why it matters:** Late webhooks happen on real Instagram. With the wrong time, date rules and reply windows break.

**Before you start:** shared setup. Usage low: `POST {MOCKGRAM}/test/usage {"mode":"off"}`. A post P of the account. A new test user.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B19","user":"<her id>","custom":{"status":200,"body":"{\"timestamp\":\"<90 min ago, ISO, e.g. 2026-12-25T10:30:00.000Z>\"}"}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/old-webhook {"type":"comment","user_id":"<her id>","post_id":"<P>","text":"late 1","hours":2}` | 200; keep `comment_id`. The webhook says 2 h ago |
| 3 | `GET {MOCKGRAM}/test/calls?user=<her id>` | One `B19` call `GET /<comment_id>?fields=timestamp` |
| 4 | DB: `app.instagram_comments` and her `app.contact_activities` | `commented_at` and `last_message_received_at` = the 90-min-ago time; the event row's `occurred_at` keeps the webhook time |
| 5 | `POST {MOCKGRAM}/test/old-webhook {"type":"comment","user_id":"<her id>","post_id":"<P>","text":"late 2","minutes":50}` | 200; event `processed`; no new `?fields=timestamp` call |

**Pass when:** one time read for the 2-h-late comment, none for the 50-min one, and Meta's time is used. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `instagram-webhook/instagram-webhook.constants.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-INTAKE-13 · Late comment time read fails open

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready (`down` on `B19`, `/test/usage`) | ⬜ not run |

**In short**
- **Given** a comment 2 h late
- **When** the time read fails, or Meta usage is 96 %
- **Then** the comment is still taken in with the webhook's time

**Why it matters:** A Meta hiccup on a small time read must not block the comment and its automation.

**Before you start:** shared setup. As S-INTAKE-12. Runs alone.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B19","user":"<her id>"}` | 200 |
| 2 | `POST {MOCKGRAM}/test/old-webhook {"type":"comment","user_id":"<her id>","post_id":"<P>","text":"late 3","hours":2}` | 200 |
| 3 | App log + DB | Log `app.instagram_webhook.comment_time_read_failed`; event `processed`; her times = the webhook time |
| 4 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":96}`, then another old-webhook comment 2 h late | 200 each |
| 5 | `GET {MOCKGRAM}/test/calls?user=<her id>` + DB | No `?fields=timestamp` call for it; event `processed` with the webhook time |
| 6 | `POST {MOCKGRAM}/test/usage {"mode":"off"}` and `DELETE {MOCKGRAM}/test/switches` | 200 |

**Pass when:** both comments are processed with the webhook time. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`

### S-INTAKE-19 · Missed comment found and saved

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | High | Ready (`wrong_signature`) | ⬜ not run |

**In short**
- **Given** a watched post P with a live comment automation
- **When** a comment on P never reaches us as a webhook
- **Then** the missed-comment look reads P's comments (`B18`), saves the comment and the automation runs

**Why it matters:** Instagram sometimes never sends a comment webhook. Without the look those people get no reply.

**Before you start:** shared setup. Save P in the app first (open the post picker: `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/media`), else go-live answers 409 `target_post_not_found`. A live `comment` automation on P (one post). Wait until its `app.automation_backfills` row is `done`. One comment on P came by webhook and was taken in, so P is watched (`app.instagram_media.comments_next_check_at` set). Optional, faster: Restart mode: `scaled-sweeps` (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"wrong_signature","times":1}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<new user id>","post_id":"<P>","text":"<keyword>"}` | The app refuses this webhook (bad signature); the comment stays in Mockgram's list |
| 3 | Wait for P to be due and the look to run (`missed-comment-check` task on `instagram-tasks`): up to the next 30-min sweep plus its spread; about 1 min with `scaled-sweeps`. Faster: set P's `comments_next_check_at` to the past (with `scaled-sweeps` also `app.instagram_accounts.next_comment_check_at`): Row change (ask first) | — |
| 4 | `GET {MOCKGRAM}/test/calls` | `B18` `GET /<P>/comments` after step 2 |
| 5 | DB: `app.instagram_webhook_events` | A `comment:<comment id>` row, `request_id` starts with `missed-comments-round-` or `missed-comments-full_pass-` (not `automation-backfill-read-`); status `processed` |
| 6 | `GET {MOCKGRAM}/test/calls?user=<new user id>` | The automation ran for her (`B11` private reply) |

**Pass when:** the comment is found by the look and answered. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live with a comment automation starts a 7-day past-comments read (job `automation-backfill-read-<cha_…>-<uuid>`), which makes extra `B18` calls before the look. Going live on one post needs the post saved first, else 409 `target_post_not_found`. So: save P first, wait for the read to be `done`, and use `request_id` to tell the look's row from the read's.

**Code:** `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`, `instagram-webhook/workers/instagram-past-comment-read.processor.ts`

### S-INTAKE-21 · Missed-comment look drops own comments

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** a watched post P whose comment list holds a comment by the account itself
- **When** the missed-comment look reads P
- **Then** the account's own comment is not saved

**Why it matters:** Instagram lists the account's own comments too. Saving them could make the account answer itself and loop.

**Before you start:** shared setup. As S-INTAKE-19 (P watched, past-comments read `done`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Add an own comment to P in Mockgram, with no webhook: insert a row in Mockgram's `comments` table with `user_id` empty (Mockgram has no `/test` route for it) | Mockgram's `B18` lists it with `from.id` = the account's id |
| 2 | Make P due and let the look run (as S-INTAKE-19 step 3) | `B18` call for P |
| 3 | DB: `app.instagram_webhook_events` | No `comment:<own comment id>` row |

**Pass when:** the own comment is not saved. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live starts a 7-day past-comments read (extra `B18` calls). Wait for its `app.automation_backfills` row to be `done` before step 1, and count only calls after it.

**Code:** `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`

### S-INTAKE-22 · Missed-comment look read limits

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** 30 watched posts due; P has 2,500 newer comments
- **When** one look runs
- **Then** it reads newest first, stops at the cut-off, at most 40 pages a post, 25 posts a round, 1 call a second

**Why it matters:** One busy reel must not eat the account's whole Meta budget and slow real sends.

**Before you start:** shared setup. One live `comment` automation on any post (unique keyword); its past-comments read `done`. 30 watched posts (each got one matching comment by webhook): P (its comment 61 min old, via `POST {MOCKGRAM}/test/old-webhook … "minutes":61`), Q, R and 27 more. Row change (ask first). Time jump (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Add own comments in Mockgram's `comments` table (`user_id` empty, so none is saved): P 2,500 newer comments (over 40 pages of 50); Q 60 from the last 5 min and 60 from 20–30 min ago; R 60 from the last 7 days and 60 from 8 days ago | — |
| 2 | Row change: set R's `app.instagram_media.last_comment_at` to empty (put it back after) | — |
| 3 | Time jump: set the 30 posts' `comments_next_check_at` to now − 1 s; wait for the next 30-min sweep | One look runs |
| 4 | `GET {MOCKGRAM}/test/calls` (only this look's `B18` calls) | P: pages newest first, 40 calls, then log `app.instagram_webhook.missed_comment_page_cap_reached` for P |
| 5 | Same | Q: 2 calls (stops at the first top-level comment older than `last_comment_at` − 10 min) |
| 6 | Same | R: 2 calls (with `last_comment_at` empty the cut-off is now − 7 days) |
| 7 | Same + log `app.instagram_webhook.missed_comment_look_completed` | Only 25 posts read (the ones read longest ago first); calls at least 1 s apart |

**Pass when:** every limit holds. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live starts a 7-day past-comments read that reads `B18` for up to 50 recent posts. Wait for it to be `done` before step 1, and count only the look's calls.

**Real Instagram check needed:** whether Meta pages the comments list at all (`paging.next`) is not confirmed; the app's note says Meta's page shows no paging object.

**Code:** `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`, `instagram-webhook/instagram-webhook.constants.ts`

### S-INTAKE-23 · Missed-comment full pass

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready (`/test/usage`) | ⬜ not run |

**In short**
- **Given** watched posts last read over 60 min ago
- **When** the sweep runs
- **Then** it is a `full_pass` (priority 20, stops at 60 % usage); a normal round is priority 10 and stops at 80 %

**Why it matters:** Catching up after an outage must not crowd out sends or push the account into Meta's limit.

**Before you start:** shared setup. An account with watched posts (a live `comment` automation; its past-comments read `done`). Runs alone. Row change (ask first).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Row change: set the watched posts' `comments_checked_at` to 61 min ago and `comments_next_check_at` to the past | — |
| 2 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":65}`; wait for the sweep | Task job id `missed-comments-full_pass-<cha_…>-…` at priority 20 |
| 3 | App log + call log | The look stops before its first call: `app.instagram_webhook.missed_comment_look_paused` with `reason` `usage`; no `B18` |
| 4 | Row change: set `comments_checked_at` to 10 min ago (posts still due); wait for the sweep | Job `missed-comments-round-…` at priority 10 |
| 5 | Call log at 65 % | `B18` reads happen |
| 6 | `POST {MOCKGRAM}/test/usage {"mode":"fixed","percent":85}`; make the posts due again; wait | Paused the same way (`reason` `usage`) |
| 7 | `POST {MOCKGRAM}/test/usage {"mode":"off"}` | 200 |

**Pass when:** full pass and round each stop at their own usage level. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live starts a 7-day past-comments read (extra `B18` calls, its own job `automation-backfill-read-…`). Wait for it to be `done`; don't count its calls.

**Code:** `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`

### S-INTAKE-24 · Missed-comment look, post gone

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready | ⬜ not run |

**In short**
- **Given** two watched posts P and P2, both due
- **When** Instagram answers P's comment read with "not found" (400 code 100 / 33)
- **Then** P is marked gone, read again in 6 h, and the look goes on to P2

**Why it matters:** A deleted post must not take a place in every round and waste Meta calls.

**Before you start:** shared setup. A live `comment` automation on any post (unique keyword); its past-comments read `done`. P and P2 watched (each got one matching comment).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Remove P from Mockgram: delete P's row from Mockgram's `posts` table (put it back at the end) | `B18` for P will answer HTTP 400 `{"error":{"code":100,"error_subcode":33}}` |
| 2 | Wait for P to be due and the look to run | — |
| 3 | `GET {MOCKGRAM}/test/calls` | `B18` for P answered 400 |
| 4 | DB: P in `app.instagram_media` + app log | `unavailable_at` set; `comments_next_check_at` = look time + 6 h; log `app.instagram_webhook.missed_comment_post_unavailable` |
| 5 | Call log | P2 is read after P (`B18` status 200) |

**Pass when:** P is parked for 6 h and P2 is still read. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live starts a 7-day past-comments read. Wait for it to be `done` before step 1, or the read gets P's "not found" instead of the look.

**Code:** `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`, `instagram-webhook/instagram-webhook.constants.ts`

### S-INTAKE-25 · Missed-comment look, Graph errors

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready (`custom`, `down` on `B18`) | ⬜ not run |

**In short**
- **Given** two watched posts P1 and P2, both due
- **When** Instagram refuses P1's read (400 code 100), and in the next look is down (500)
- **Then** a refusal skips to the next post; any other error pauses the look

**Why it matters:** One bad post must not stop all others, and the look must stop calling while Meta is down.

**Before you start:** shared setup. A live `comment` automation on any post (unique keyword); its past-comments read `done`. P1 and P2 watched.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Just before the look: `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B18","times":1,"custom":{"status":400,"code":100,"type":"OAuthException","message":"(#100) Unsupported get request."}}`. P1 must be read first (read longest ago first; set `times` to P1's place in the look order) | 200 |
| 2 | Let the look run | Log `app.instagram_webhook.missed_comment_read_failed` for P1; P2 still read (`B18` 200) |
| 3 | Before the next look: `POST {MOCKGRAM}/test/switches {"error":"down","target":"B18","until_stopped":true}` (or `rate_4` / `rate_17` for throttling) | 200 |
| 4 | Let the look run | One `B18` call (500), then it stops: `app.instagram_webhook.missed_comment_look_completed` with `outcome` `paused` |
| 5 | DB: P2 in `app.instagram_media` | Not read; `comments_next_check_at` not moved (still due) |
| 6 | `DELETE {MOCKGRAM}/test/switches` | 200 |

**Pass when:** refused → next post; 500 → look paused. **Fail when:** any check is different. Write down the step number and what you saw.

**Note:** Going live starts a 7-day past-comments read. Turn the `B18` switches on only after its `app.automation_backfills` row is `done`, or the read uses them up.

**Code:** `instagram-webhook/workers/instagram-missed-comment-check.processor.ts`

### S-INBOX-10 · Her photo or file is copied and shown

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`attachment`, fake CDN) | ⬜ not run |

**In short**
- **Given** a person DMs the account
- **When** she sends a photo or file (Instagram gives only a link to its file)
- **Then** the app downloads it once from Meta's link, keeps its own copy, and the inbox shows our copy; a dead link or a non-Meta host is not copied

**Why it matters:** Meta's file links expire. Without a copy the team sees broken pictures later.

**Before you start:** shared setup. A new test user. A team organization (the inbox routes need one).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"attachment","user_id":"<her id>","kind":"image"}` | 200; keep `url` (host `scontent.xx.fbcdn.net`) |
| 2 | `GET {MOCKGRAM}/test/calls` | One `CDN` call: `GET` of that file, status 200, its check "Came through redirect.cjs from a Meta file host" OK |
| 3 | Read the app log | `app.instagram_conversation.files_copied` with `outcome` `copied` (task `inbound-file-copy-<igcm_…>` on `instagram-tasks`) |
| 4 | DB: her `app.instagram_conversation_messages` row | `attachments[0]`: `type` `image`, `upload_id` set, `meta_url` = Mockgram's link |
| 5 | `GET {API}/api/v1/app/social/instagram/conversations?q=<her username>`, then `GET {API}/api/v1/app/social/instagram/conversations/<conversation id>/messages` | Her message: `attachments[0].type` `image`, `url` = our copy's link (not the `fbcdn.net` link) |
| 6 | `POST {MOCKGRAM}/test/act {"type":"attachment","user_id":"<her id>","kind":"file","dead":true}` | 200 |
| 7 | Call log + app log + DB | One `CDN` call, status 404; log `app.instagram_conversation.copy_link_refused` with `status` 404; `upload_id` stays empty; the messages route shows Meta's link as `url` |
| 8 | `POST {MOCKGRAM}/test/act {"type":"attachment","user_id":"<her id>","kind":"image","host":"outside"}` | 200 |
| 9 | Call log + app log + DB | No `CDN` call for it; log `app.instagram_conversation.copy_refused` with `reason` `host`; the file's `copy_refused_at` set |

**Pass when:** the good file is copied once and shown; the dead link and the outside host are not copied. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** which hosts Meta's DM file links use, and how long they live, are not confirmed (the app's note: owner test I2).

**Code:** `instagram-conversation/instagram-conversation-message/workers/instagram-inbound-file-copy.processor.ts`, `instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.ts`, `instagram-conversation/instagram-conversation-message/instagram-inbound-file.util.ts`

### S-INS-01 · Hourly insights snapshot

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Needs change: answer `/{ig}/insights` and `/{media}/insights`; add `instagram_manage_insights` to the permission list | ⬜ not run |

**In short**
- **Given** an account connected with `instagram_manage_insights`
- **When** the hourly sweep runs at minute :17
- **Then** the app reads the account's numbers, audience and post numbers once for the day and saves them

**Why it matters:** If we ask Meta wrong, the insights screens stay empty or show wrong numbers.

**Before you start:** shared setup. A fresh account connected with `instagram_manage_insights` (no snapshot exists yet). A few posts in Mockgram (`POST {MOCKGRAM}/test/posts {"count":3}`). Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Wait for the sweep at minute :17 (`sweep-instagram-insight-snapshots`) | Task `instagram-insight-snapshot` for the account (priority 30) |
| 2 | `GET {MOCKGRAM}/test/calls` | Account call `GET /<ig>/insights?metric=reach,views,accounts_engaged,total_interactions&period=day&metric_type=total_value&since=…&until=…` |
| 3 | Same | 4 audience calls `metric=follower_demographics&period=lifetime&timeframe=last_30_days&metric_type=total_value&breakdown=age` (then `gender`, `country`, `city`) |
| 4 | Same | `B7` post list (`limit=60`); per listed post `GET /<media>/insights?metric=reach,views,likes,comments,shares,saved,total_interactions` |
| 5 | DB: `app.instagram_insight_snapshots` | One `account` row for the day (`snapshot_date`, `metrics`, `demographics`); one `media` row per post with `metrics` |
| 6 | App log | `app.instagram_insight.snapshot_completed` |
| 7 | `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/insights` and `…/insights/media` | 200; the numbers as Mockgram answered |
| 8 | Wait for the next hour's sweep | `snapshot_completed` with `outcome` `skipped`, `reason` `already_taken`; no new `/insights` call |

**Pass when:** one set of reads per day, saved as answered. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** the app asks the post list with `limit=60`, but Mockgram's `B7` allows `limit` 1–50 and marks it failed; real Meta's limit for this read is not known.
**Check:** a new account may also catch up missed days (up to 7, `INSTAGRAM_INSIGHT_CATCH_UP_DAYS`), so more account calls may show.

**Real Instagram check needed:** the metric names and periods are not confirmed by Meta (the app's note: owner test NO1).

**Code:** `instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.ts`, `instagram-account/instagram-insight/instagram-insight.constants.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-INS-02 · No insights permission: skipped quietly

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Needs change: answer `/{ig}/insights`; add `instagram_manage_insights` to the permission list (part B only; part A runs today) | ⬜ not run |

**In short**
- **Given** an account without the insights permission (or Meta refuses it at read time)
- **When** the hourly sweep runs
- **Then** the app makes no insights call, skips quietly every hour, and the screen says reconnect

**Why it matters:** Many owners skip this optional permission. Calling anyway gives an error loop and wastes Meta budget.

**Before you start:** shared setup. Part A: the shared account (Mockgram's permission list has no `instagram_manage_insights` today). Part B: a second account connected with `instagram_manage_insights`. Own account.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | Part A. Wait for the sweep at minute :17 | Log `app.instagram_insight.snapshot_completed` with `outcome` `skipped`, `reason` `permission_not_granted` |
| 2 | `GET {MOCKGRAM}/test/calls` | No `/insights` call for the account |
| 3 | DB: `app.instagram_insight_snapshots` | No row for the account |
| 4 | `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/insights` | 200; data empty; `meta.insights_status` `permission_not_granted`; `meta.fix` `reconnect` |
| 5 | Wait for the next hour's sweep | Same skip; still no call (no error loop) |
| 6 | Part B. `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"<the insights call's code, after the Mockgram change>","times":1}`; wait for the sweep | The first `/insights` call answers 400 code 10; log `app.instagram_insight.permission_refused`; no more insights calls in that task |
| 7 | Wait for the next hour's sweep | `snapshot_completed` with `reason` `permission_not_granted`; no `/insights` call |

**Pass when:** no insights call without the permission, and one refusal stops the reads for good. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** the metric names and Meta's refusal for a missing permission are not confirmed (the app's note: owner test NO1).

**Code:** `instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.ts`, `instagram-account/instagram-insight/instagram-insight.routes.ts`

### S-INS-03 · Ad accounts and ads are listed

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Needs change: answer `GET /?ids=<ad ids>&fields=account_id` | ⬜ not run |

**In short**
- **Given** a connection with `ads_read`
- **When** the owner opens the ad account picker and one ad account's ads
- **Then** the ad accounts and ads come from Meta, each ad with its post and account, and each ad account with its automation count

**Why it matters:** Ad-comment automations need the right ad and post. A wrong read means owners can't pick their ads.

**Before you start:** shared setup. A post P. `POST {MOCKGRAM}/test/ads {"post_id":"<P>","name":"TI ad list"}` (keep the ad id).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/channel-connections/<connection id>/ad-accounts` | 200; one item with `ad_account_id`, `name`, `account_status`, `automations_count`; `meta.ad_access` `granted` |
| 2 | `GET {MOCKGRAM}/test/calls` | `B22` `GET /me/adaccounts?fields=account_id,name,account_status&limit=100` |
| 3 | `GET {API}/api/v1/app/social/channel-connections/<connection id>/ads?ad_account_id=<ad_account_id>` | 200; the ad with its id, name, status, `instagram_media_id` = P, `channel_account_id` = the account |
| 4 | Call log | `B23` `GET /act_<id>/ads?fields=id,name,effective_status,created_time,creative{effective_instagram_media_id,instagram_user_id,thumbnail_url}` |
| 5 | Make an `ad_comment` automation with `ad_id` = the ad, and go live. Then step 1 again | `automations_count` = 1; call log has `GET /?ids=<ad id>&fields=account_id` |

**Pass when:** lists match Mockgram and the count is right. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** Meta's `?ids=` read of ads with `account_id` is not checked with a real login (the app's note: 1-Q2).

**Code:** `channel-connection/channel-connection.service.ts`, `channel-connection/channel-connection.routes.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-MEDIA-01 · Post picker reads all posts

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Needs change: a carousel with a video child and its `thumbnail_url`; post fields `username`, `collaborators` | ⬜ not run |

**In short**
- **Given** 30 posts in Mockgram: photos, reels and carousels
- **When** the owner opens the post picker and the next page
- **Then** every post comes back once, reels and carousels with the right picture

**Why it matters:** If we read posts wrong, owners can't pick a post, or reels and carousels show no picture.

**Before you start:** shared setup. `POST {MOCKGRAM}/test/posts {"count":30}` (types go photo, reel, carousel in turn). Needs a carousel with a video child (Mockgram change).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/media` | 200; 25 items; `meta.pagination.next` set |
| 2 | Same with `?after=<meta.pagination.next>` | 200; the rest |
| 3 | `GET {MOCKGRAM}/test/calls` | `B7` calls ask `fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count,children{id,media_type,media_url,thumbnail_url}`, `limit=25`; the second has `after` |
| 4 | Compare with Mockgram's posts | Every post comes back once: no copies, none missing |
| 5 | The carousel item | `thumbnail_url` = its first child's cover: a video child's `thumbnail_url` (Mockgram change); today, with photo children, the first child's `media_url` |
| 6 | A reel item | `media_product_type` `reels`, `kind` `reel` (Mockgram sends `REELS`) |
| 7 | DB: `app.instagram_media` | The listed posts are stored |

**Pass when:** all posts, right pictures, right types. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `channel-connection/channel-connection-meta/meta-graph.client.ts`, `instagram-account/instagram-media/instagram-media.serializer.ts`, `instagram-account/instagram-media/instagram-media.routes.ts`

### S-MEDIA-02 · Story picker shows only live stories

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`B8`, `/test/age`) | ⬜ not run |

**In short**
- **Given** one new story and one 25 h old
- **When** the owner opens the story picker
- **Then** only the live story is listed, ending 24 h after it was published, and it is saved

**Why it matters:** Instagram stories live 24 h. A story-reply automation on a dead story never fires.

**Before you start:** shared setup.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/stories {"name":"Story new"}` | 200; keep the story id (S1) |
| 2 | `POST {MOCKGRAM}/test/stories {"name":"Story old"}`, then `POST {MOCKGRAM}/test/age {"story_id":"<S2>","hours":25}` | 200 each |
| 3 | Wait 61 s (the picker's 60-second cache). `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/stories` | 200; S1 listed with `instagram_story_id`, `media_type`, `media_url`, `permalink`, `published_at`; `expires_at` = `published_at` + 24 h. S2 not listed |
| 4 | `GET {MOCKGRAM}/test/calls` | One `B8` call with `fields=id,media_type,media_url,thumbnail_url,permalink,timestamp` |
| 5 | DB: `app.instagram_media` | A row for S1 |

**Pass when:** only S1, with the right end time. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-account/instagram-media/instagram-media.service.ts`, `instagram-account/instagram-media/instagram-media.serializer.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-MEDIA-03 · Collab post: owner and collaborators

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Needs change: `collaborators{…}` on posts, `/{media}/collaborators`, `/{ig}/collaborative_media`; `pages_read_engagement` in the permission list | ⬜ not run |

**In short**
- **Given** an own post with a collaborator, and another creator's post the account was invited to
- **When** the owner opens the post picker and the collab list
- **Then** collaborators are read right (with a fallback when Meta refuses), and others' posts are shown as not automatable

**Why it matters:** Only a post's owner can reply to its comments. Wrong owner data means automations on posts we can't answer.

**Before you start:** shared setup. The connection holds `pages_read_engagement` (Mockgram change). Post P with one accepted collaborator; a post C owned by another creator that the account was invited to (Mockgram change; no `/test` route yet).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/media` | P has `collaborators`: one item with `instagram_user_id`, `username`, `invite_status` `accepted` (at most 5) |
| 2 | `GET {MOCKGRAM}/test/calls` | `B7` fields end with `,collaborators{id,username,invite_status}` |
| 3 | DB: P in `app.instagram_media` | `collaborators` holds the same list |
| 4 | `POST {MOCKGRAM}/test/switches {"error":"permission_missing","target":"B7","times":1}`; wait 61 s (cache); step 1 again | A second `B7` without the collaborators field; then `GET /<media>/collaborators?fields=id,username,invite_status` per post; log `meta_graph.collaborators_expansion_refused`; P still shows its collaborator |
| 5 | `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/collaborative-media` | C listed with `owner_username` = the creator, `is_automatable` false, `not_automatable_reason` `not_owner` |
| 6 | Call log + DB | `GET /<ig>/collaborative_media?fields=id,username,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count`; C not stored in `app.instagram_media` |

**Pass when:** collaborators and owners read right on every path. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** the collaborator and collab-post fields are not confirmed by Meta (the app's note: owner test A-9).

**Code:** `instagram-account/instagram-media/instagram-media.service.ts`, `instagram-account/instagram-media/instagram-media.serializer.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-MEDIA-04 · Live ends: waiting Live replies expire

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`B17`, `/test/live`) | ⬜ not run |

**In short**
- **Given** a Live on air and a Live reply waiting (the account is paused)
- **When** the Live ends
- **Then** the minute check (`B17`) sees it gone; the waiting reply ends `expired` · `live_ended` and is never sent

**Why it matters:** Instagram allows a private reply to a Live comment only while the Live runs. Sending later fails.

**Before you start:** shared setup. A new test user.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/live {"on":true,"title":"TI live"}` | 200; keep the Live id |
| 2 | Make a `live_comment` automation (`target_scope` `any_live`, unique keyword K, a private reply) and go live: `POST {API}/api/v1/app/automations/<automation id>/go-live` | 200 |
| 3 | `POST {API}/api/v1/app/social/channel-accounts/<cha_…>/pause` | 2xx |
| 4 | `POST {MOCKGRAM}/test/act {"type":"live_comment","user_id":"<her id>","text":"K"}` | 200 |
| 5 | DB: `app.instagram_outgoing_messages` for her | One row, `channel` `private_reply`, `status` `waiting` |
| 6 | Wait 2 min. `GET {MOCKGRAM}/test/calls` | `B17` `GET /<ig>/live_media?fields=id&limit=50`; the answer lists the Live; her row still `waiting` |
| 7 | `POST {MOCKGRAM}/test/live {"on":false}` | 200 |
| 8 | Wait 2 min. Call log + DB | A new `B17` without the Live; her row `status` `expired`, `reason` `live_ended`; the Live's `app.instagram_media.live_ended_at` set |
| 9 | `POST {API}/api/v1/app/social/channel-accounts/<cha_…>/resume`; wait 2 min | No `B11` for her |

**Pass when:** the ended Live is seen and its reply is never sent. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** a `next_live` automation stays on its first Live; no code ends it when the Live ends. Ask the team if that is right.

**Code:** `instagram-sending/instagram-sending-watch.service.ts`, `instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-MEDIA-06 · Comment on a post the app doesn't know

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | High | Ready (`B9`) | ⬜ not run |

**In short**
- **Given** a new post the app never saved (Instagram sends no event for a new post)
- **When** someone comments on it
- **Then** intake reads the post once (`B9`), saves and watches it, and the comment is handled; if the read fails, the comment is still handled

**Why it matters:** First comments come seconds after posting. If the post read blocks them, the most important people get no reply.

**Before you start:** shared setup. A live `comment` automation on any post (`target_scope` `any`, unique keyword K, a private reply); its past-comments read `done`. Three new test users.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/posts {"count":1}` | 200; keep post P. DB: no `app.instagram_media` row for P |
| 2 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<user 1 id>","post_id":"<P>","text":"K"}` | 200 |
| 3 | `GET {MOCKGRAM}/test/calls` | One `B9` `GET /<P>?fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count,children{id,media_type,media_url,thumbnail_url}`, 200 |
| 4 | DB: `app.instagram_media` | P stored (caption, type, permalink, publish time); `comments_next_check_at` ≈ now + 30 min |
| 5 | Call log | `B11` private reply to user 1's comment |
| 6 | User 2 comments K on P | No new `B9` (P is stored) |
| 7 | `POST {MOCKGRAM}/test/posts {"count":1}` (post Q), `POST {MOCKGRAM}/test/switches {"error":"down","target":"B9","times":1}`, then user 3 comments K on Q | `B9` for Q answers 500; log `app.instagram_webhook.post_read_failed`; the comment is still handled (`B11` to user 3) |

**Pass when:** one post read, post saved, comments answered even when the read fails. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `instagram-account/instagram-media/instagram-media.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-MEDIA-07 · Next post is found by the 15-minute job

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | High | Ready (`B7`) | ⬜ not run |

**In short**
- **Given** a live "next post" automation, waiting
- **When** two new posts are published (no webhook)
- **Then** the 15-minute job lists posts (`B7`) and links the older of the two

**Why it matters:** Instagram sends no new-post event. Without this job a "next post" automation waits forever.

**Before you start:** shared setup. A `comment` automation with `target_scope` `next`, keyword K, live (`POST {API}/api/v1/app/automations/<automation id>/go-live`).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | DB: `app.automations` | `next_post_status` `waiting`; `target_starts_at` = go-live time |
| 2 | Wait at least 2 s after go-live (Instagram post times have whole seconds: a post in the same second as go-live counts as older and is skipped). Then `POST {MOCKGRAM}/test/posts {"count":1}` twice, 2 s apart | 200 each; N1 (older), N2 |
| 3 | Wait up to 15 min (`sweep-next-post-linking`, task `next-post-linking`, job id `next-post-linking-<cha_…>-<round>`) | — |
| 4 | `GET {MOCKGRAM}/test/calls` | `B7` with `limit=25` |
| 5 | DB + app log | `next_post_status` `linked`; `target_instagram_media_id` = N1; `next_post_linked_at` set; N1 and N2 in `app.instagram_media`; logs `app.automation.next_post_linked` and `app.automation.next_post_linking_completed` |

**Pass when:** the oldest new post is linked. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-next-post-linking.processor.ts`, `automation/workers/automation-next-post-linking.processor.ts`, `automation/automation.service.ts`

### S-MENT-01 · Mention text is read and saved

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`B25`) | ⬜ not run |

**In short**
- **Given** a person @mentions the account in a caption, then in a comment
- **When** each mention webhook arrives (it has ids only)
- **Then** the app reads the text once (`mentioned_media` / `mentioned_comment`) and saves it with the author

**Why it matters:** Instagram's mention webhook has no text and no author. Without the read the team sees empty mentions.

**Before you start:** shared setup. A new test user.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"mention","user_id":"<her id>","where":"caption","text":"Love this"}` | 200; keep `media_id` |
| 2 | `GET {MOCKGRAM}/test/calls` | One `B25` `GET /<account id>?fields=mentioned_media.media_id(<media_id>){caption,username,timestamp,permalink,media_type,owner{id}}`, 200 |
| 3 | DB: `app.instagram_mentions` | `source` `caption`, `instagram_media_id`, `text` = the caption, `is_text_read` true, `mentioned_by_username` = her username, `permalink`, `media_type` set |
| 4 | `POST {MOCKGRAM}/test/act {"type":"mention","user_id":"<her id>","where":"comment"}` | 200; keep `comment_id` |
| 5 | Call log | One `B25` `…?fields=mentioned_comment.comment_id(<comment_id>){text,username,timestamp,from{id,username}}`, 200 |
| 6 | DB | `source` `comment`, `instagram_comment_id`, `text`, `is_text_read` true, `mentioned_by_instagram_user_id` = her id; log `app.instagram_webhook.mention_taken_in` |
| 7 | `GET {API}/api/v1/app/social/instagram/accounts/<cha_…>/mentions` | Both mentions with their text |

**Pass when:** both texts read once and saved. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** the mention read's field shape is not confirmed by Meta (the app's note: owner test EO1).

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`, `instagram-account/instagram-mention/instagram-mention.service.ts`

### S-MENT-02 · Mention text: first read fails, read again later

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Low | Ready (`custom`, `down` on `B25`) | ⬜ not run |

**In short**
- **Given** a mention whose first text read is refused
- **When** the re-read job runs (at most 3 times: +15 min, +120 min, +1440 min)
- **Then** the text is filled; a 500 at intake is tried again at once

**Why it matters:** Meta's mention read can fail. Without a re-read the mention stays without text forever.

**Before you start:** shared setup. A new test user. `SENDING_ENABLED` on (the re-read duty needs it).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/switches {"error":"custom","target":"B25","times":1,"custom":{"status":400,"code":100}}` | 200 |
| 2 | `POST {MOCKGRAM}/test/act {"type":"mention","user_id":"<her id>","where":"comment"}` | 200; keep `comment_id` |
| 3 | Call log + log + DB | `B25` answered 400; log `app.instagram_webhook.mention_text_read_failed`; row `is_text_read` false, `text` empty, `text_reread_count` 0, `next_text_read_at` ≈ intake + 15 min |
| 4 | Wait about 16 min (duty `repair-mention-text-reread` every minute, task `mention-text-reread`) | — |
| 5 | Call log + DB + log | A second `B25` for the same comment, 200; `text` set, `is_text_read` true, `next_text_read_at` empty; `app.instagram_mention.text_reread_completed` with outcome `filled` |
| 6 | Switch as step 1 with `"times":2`; a new mention; wait about 16 min | Intake read and first re-read both 400; `text_reread_count` 1; `next_text_read_at` ≈ intake + 120 min |
| 7 | `POST {MOCKGRAM}/test/switches {"error":"down","target":"B25","times":1}`; a new mention | `B25` 500, then a second `B25` 200 at intake (event tried again); `is_text_read` true |

**Pass when:** a refused read is re-read on time and filled; a 500 is retried at intake. **Fail when:** any check is different. Write down the step number and what you saw.

**Real Instagram check needed:** the mention read's field shape and Meta's errors for it are not confirmed (the app's note: owner test EO1).

**Code:** `instagram-account/instagram-mention/workers/instagram-mention-text-reread.processor.ts`, `instagram-account/instagram-mention/instagram-mention.service.ts`, `instagram-webhook/workers/instagram-webhook-intake.processor.ts`

### S-PAST-01 · Go-live reads 7 days of past comments

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | High | Ready (`wrong_signature`, `/test/age`) | ⬜ not run |

**In short**
- **Given** comments on a post from before go-live: one seen while the automation was a draft, one never sent as a webhook, one not matching, one 8 days old
- **When** the comment automation goes live
- **Then** the app reads 7 days back and answers each matching comment in that window **once**

**Why it matters:** Comments made before go-live would get no reply. Answering twice, or outside Instagram's 7-day private-reply limit, fails at Meta.

**Before you start:** shared setup. Four new test users (A, B, C, D).

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/posts {"count":1}` | 200; keep P |
| 2 | Make a `comment` automation (`target_scope` `any`, unique keyword K, a private reply); keep it a draft | — |
| 3 | `POST {MOCKGRAM}/test/act {"type":"comment","user_id":"<A id>","post_id":"<P>","text":"K"}` | 200; event `comment:<A comment id>` processed; no `B11` (draft) |
| 4 | `POST {MOCKGRAM}/test/switches {"error":"wrong_signature","times":1}`, then B comments `K` on P | The app refuses the webhook; the comment stays in Mockgram's list |
| 5 | Same for C with text `just looking` | — |
| 6 | Same for D with text `K`; then `POST {MOCKGRAM}/test/age {"comment_id":"<D comment id>","days":8}` | 200 |
| 7 | `POST {API}/api/v1/app/automations/<automation id>/go-live` | 200 |
| 8 | DB: `app.automation_backfills` | A row for the automation: `days` 7, `requested_by_user_id` empty; wait for `status` `done`; `posts_read` ≥ 1 |
| 9 | `GET {MOCKGRAM}/test/calls` | `B7` (`limit=25`), then `B18` `GET /<P>/comments` |
| 10 | DB: `app.instagram_webhook_events` | A new `comment:<B id>` row (processed); a row whose key starts `comment:<A id>:recheck:` (processed); none for D |
| 11 | Call log | Exactly one `B11` private reply to A and one to B; none to C or D |
| 12 | Wait 5 min; call log | Still one `B11` each (never twice) |

**Pass when:** A and B answered once; C and D not. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-past-comment-read.processor.ts`, `automation/automation-backfill/automation-backfill.service.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-PAST-05 · Ad-comment automation reads the ad's past comments

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Ready (`B24`, `/test/ads`) | ⬜ not run |

**In short**
- **Given** an ad on post P with a comment from before go-live that never came as a webhook
- **When** the ad-comment automation goes live
- **Then** the app reads the ad's post (`B24`), then its past comments (`B18`), and answers the comment once

**Why it matters:** An ad's comments sit on the post behind the ad. Reading the wrong post misses paying traffic.

**Before you start:** shared setup. A new test user.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/posts {"count":1}`, then `POST {MOCKGRAM}/test/ads {"post_id":"<P>","name":"TI ad past"}` | 200 each; keep P and the ad id |
| 2 | `POST {MOCKGRAM}/test/switches {"error":"wrong_signature","times":1}`, then `POST {MOCKGRAM}/test/act {"type":"ad_comment","user_id":"<her id>","ad_id":"<ad id>","text":"<K>"}` | The app refuses the webhook; the comment stays in Mockgram's list |
| 3 | Make an `ad_comment` automation with `ad_id` = the ad, unique keyword K, a private reply; go live | 200 |
| 4 | `GET {MOCKGRAM}/test/calls` | `B24` `GET /<ad id>?fields=creative{effective_instagram_media_id}`; answer `creative.effective_instagram_media_id` = P; then `B18` `GET /<P>/comments` |
| 5 | DB: `app.automation_backfills` | `days` 7, `status` `done`, `posts_read` 1 |
| 6 | DB + call log | A `comment:<her comment id>` row in `app.instagram_webhook_events`, processed; one `B11` private reply to her comment |

**Pass when:** the ad's post is found and the old comment is answered once. **Fail when:** any check is different. Write down the step number and what you saw.

**Code:** `instagram-webhook/workers/instagram-past-comment-read.processor.ts`, `channel-connection/channel-connection-meta/meta-graph.client.ts`

### S-SHARE-03 · Share that is only a link

| Category | Priority | Mockgram | Result |
|---|---|---|---|
| 4. We read from Instagram | Medium | Needs change: `B7` must honour `since`/`until`, and post links need real short codes that carry the post time (only step 7; steps 1–6 run today) | ⬜ not run |

**In short**
- **Given** a live "any post" share automation
- **When** she shares a post and Instagram sends only its link (no post id)
- **Then** the app finds the post: saved posts → newest 150 → by date; only the account's own post starts the thank-you

**Why it matters:** If we can't match a link-only share, the owner's share automation never answers.

**Before you start:** shared setup. A live `shared_post` automation on any post (`target_scope` `any`) with a DM reply. Post P made in Mockgram (`POST {MOCKGRAM}/test/posts {"count":1}`), not opened in the post picker. P's link: `https://www.instagram.com/p/Fake<last 6 digits of P>/` (the `permalink` Mockgram's `B7` gives). Three new test users.

**Steps**

| # | Do | Check |
|---|---|---|
| 1 | `POST {MOCKGRAM}/test/act {"type":"custom_item","user_id":"<user 1 id>","messaging":{"message":{"mid":"<new mid, e.g. m_share_1>","attachments":[{"type":"share","payload":{"url":"<P's link>"}}]}}}` | 200 |
| 2 | `GET {MOCKGRAM}/test/calls` | `B7` `GET /<ig>/media?fields=…&limit=50`; P is on page 1 |
| 3 | DB + call log | P in `app.instagram_media`; her event processed; `B11` DM to user 1 (the thank-you) |
| 4 | User 2 shares the same link (as step 1, new mid) | No `B7` call (P found by short code); `B11` to user 2 |
| 5 | User 3 shares `https://www.instagram.com/p/Fake999999/` (no such post) twice, within 10 min | First: one `B7`, not found, no thank-you. Second: no `B7` (the miss is kept 600 s) |
| 6 | User 3 shares `https://www.instagram.com/someone.else/p/Fake<6 digits of P>/` | No `B7` call; no thank-you |
| 7 | (Mockgram change) Over 150 posts, P older than the newest 150; share P's link | 3 `B7` pages of 50, then a dated `B7` with `since` = a day before the code's time and `until` = two days after; P found |

**Pass when:** each link is matched the right way, with no extra reads. **Fail when:** any check is different. Write down the step number and what you saw.

**Check:** step 5 uses a made-up short code. Mockgram's `Fake…` codes decode to a 2012 time in the app, so the dated read (step 7) can't be shown until Mockgram gives real short codes.

**Real Instagram check needed:** whether a share can arrive with only a link, and which link, is not confirmed (the app's own note).

**Code:** `instagram-webhook/workers/instagram-webhook-intake.processor.ts`, `instagram-account/instagram-media/instagram-media-link.util.ts`, `instagram-webhook/instagram-webhook-event-dispatch.util.ts`
