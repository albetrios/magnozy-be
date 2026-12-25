# Magnozy — Instagram tests: list and change map

Goes with **INSTAGRAM-TESTS.md** (every test in full).

## Contents

1. [Categories](#1-categories)
2. [What changed → which tests to run](#2-what-changed--which-tests-to-run)
3. [Quick set (every update)](#3-quick-set-every-update)
4. [Run order](#4-run-order)
5. [All tests, category by category](#5-all-tests-category-by-category)

## 1. Categories

| Category | What it covers | Tests |
|---|---|---|
| 0. Connect and stay connected | Meta login, token, webhook subscription, message access | 21 |
| 1. Instagram sends to us | Webhooks and echoes Instagram sends | 49 |
| 2. We send to Instagram | Messages, replies, files, starter questions in Instagram's format | 42 |
| 3. Instagram answers us | Instagram's errors, limits, 24-hour window, usage headers | 75 |
| 4. We read from Instagram | Profiles, posts, stories, comments, mentions, insights | 31 |
| **Total** | | **218** |

## 2. What changed → which tests to run

Look at the files a magnozy-be update changed (`git diff --name-only <old>..<new> -- src/domains/app/sub-domains`). Find the part below and run its tests. Paths start at `src/domains/app/sub-domains/`. **Always** run the [quick set](#3-quick-set-every-update) too.

| If this part of the app changes | Files | Run these tests | Count |
|---|---|---|---|
| Every Instagram call: Graph client, version `v27.0`, `appsecret_proof` | `channel-connection/channel-connection-meta/meta-graph.client.ts` | S-CONN-01, 06, 09 · S-SUB-01–03, 05 · S-TOKEN-01 · S-EVENT-06 · S-STEP-16, 19 · S-FILE-01, 09 · S-CMOD-01–03 · S-ICE-01–03 · S-INBOX-06 · S-META-03, 11, 12, 55, 56 · S-SEND-29 · S-CONT-02, 05, 14 · S-INTAKE-12 · S-INS-01, 03 · S-MEDIA-01–04, 06 · S-MENT-01 · S-PAST-01, 05 | 40 |
| How Meta errors are read | `channel-connection/channel-connection-meta/meta-graph-error.util.ts` | S-TOKEN-03 · S-FILE-09 · S-META-01, 02, 06, 10, 13–15, 22 | 10 |
| Usage headers (`x-app-usage`, business usage) | `channel-connection/channel-connection-meta/meta-graph-usage.util.ts` | S-META-56 · S-SEND-31–34 | 5 |
| Webhook signature and setup check | `channel-connection/channel-connection-meta/meta-signature.ts`<br>`instagram-webhook/instagram-webhook-ingress.plugin.ts`<br>`instagram-webhook/instagram-webhook.controller.ts`<br>`instagram-webhook/instagram-webhook.dto.ts`<br>`instagram-webhook/instagram-webhook-error.util.ts` | S-CONN-13 · S-HOOK-01, 02, 05–07, 09–14 | 12 |
| Meta login, connect, reconnect, disconnect | `channel-connection/channel-connection.`<br>`channel-connection/channel-connection-meta/meta-login.ts`<br>`channel-account/` | S-CONN-01–04, 06–10 · S-TOKEN-02, 04 · S-INS-03 | 12 |
| Meta "remove app" and "delete my data" | `channel-connection/channel-connection-meta-callback` | S-CONN-11–13 | 3 |
| Token check | `channel-connection/workers/channel-connection-token-check` | S-CONN-11 · S-TOKEN-01–04 | 5 |
| Reading webhook events (kinds, keys, repeats) | `instagram-webhook/instagram-webhook-event`<br>`instagram-webhook/instagram-webhook.service.ts`<br>`instagram-webhook/instagram-webhook.constants.ts`<br>`instagram-webhook/instagram-webhook-conversation-message.util.ts` | S-HOOK-01–03, 21, 24, 32–34 · S-EVENT-01–13, 15–28 · S-INBOX-09, 13 · S-SHARE-03, 04 · S-INTAKE-12, 22, 24 | 42 |
| Webhook intake job | `instagram-webhook/workers/instagram-webhook-intake.processor.ts` | S-EVENT-11 · S-INBOX-04, 09 · S-CONT-02, 12, 14 · S-INTAKE-12, 13 · S-MEDIA-06 · S-MENT-01, 02 · S-SHARE-03 | 12 |
| Missed and past comments | `instagram-webhook/workers/instagram-missed-comment-check`<br>`instagram-webhook/workers/instagram-past-comment-read`<br>`automation/automation-backfill/` | S-INTAKE-13, 19, 21–25 · S-PAST-01, 05 | 9 |
| Contact profile read and chat window | `instagram-webhook/workers/instagram-contact-profile-read`<br>`contact/` | S-SEND-08, 09 · S-INBOX-03 · S-CONT-02, 03, 05, 12, 13, 15, 21 | 10 |
| Message format (what we send) | `instagram-sending/instagram-outgoing-message/`<br>`instagram-sending/instagram-send-compose.service.ts` | S-EVENT-18, 33 · S-STEP-01–05, 18, 20, 23, 24, 29–36, 42, 43 · S-META-41–43, 46 · S-SEND-11, 27–29 · S-CMOD-04 · S-MEDIA-04 | 31 |
| Send core and error table | `instagram-sending/instagram-send-core.service.ts`<br>`instagram-sending/instagram-send-error.util.ts`<br>`instagram-sending/instagram-sending.constants.ts` | S-EVENT-33 · S-STEP-22, 33 · S-FILE-05, 07, 08, 12 · S-META-01–14, 16–41, 43–50, 58, 60, 61 · S-SEND-06, 27, 28, 32, 39, 42, 43 | 65 |
| Lanes, pace, stops | `instagram-sending/instagram-fast-lane`<br>`instagram-sending/instagram-slow-lane`<br>`instagram-sending/instagram-reply-lane`<br>`instagram-sending/instagram-send-lane`<br>`instagram-sending/instagram-send-pace`<br>`instagram-sending/sending-state`<br>`instagram-sending/instagram-sending-watch`<br>`instagram-sending/instagram-sending-repair` | S-STEP-11, 13, 16, 19, 22 · S-META-16, 23, 25, 50, 57 · S-SEND-04–06, 08, 11, 31, 39 · S-MEDIA-04 | 18 |
| File upload | `instagram-sending/instagram-attachment/` | S-STEP-32 · S-FILE-01–03, 12 · S-INBOX-02 | 6 |
| Inbox (team replies, her files) | `instagram-conversation/` | S-INBOX-01–04, 06, 07, 09, 10, 13 · S-SHARE-04 | 10 |
| Comment actions (reply, hide, delete) | `instagram-account/instagram-comment/` | S-CMOD-01–04 | 4 |
| Posts, stories, Live, next post | `instagram-account/instagram-media/`<br>`instagram-webhook/workers/instagram-next-post-linking`<br>`automation/workers/automation-next-post-linking` | S-STEP-36 · S-MEDIA-01–03, 06, 07 · S-SHARE-03 | 7 |
| Account checks: subscription, message access, starter questions | `instagram-account/instagram-account`<br>`instagram-account/workers/`<br>`instagram-account/instagram-messages-webhook-watch` | S-CONN-08 · S-SUB-01–05 · S-ICE-01–03 · S-INBOX-07 · S-META-03, 15, 31 | 13 |
| Mentions | `instagram-account/instagram-mention/` | S-MENT-01, 02 | 2 |
| Insights | `instagram-account/instagram-insight/` | S-INS-01, 02 | 2 |
| Automation go-live and run (Instagram part) | `automation/automation.`<br>`automation/automation-run/` | S-STEP-01, 06, 11, 16, 18–20, 23, 24 · S-ICE-01–03 · S-MEDIA-07 | 13 |
| Tracked links | `tracked-link/` | S-STEP-05 | 1 |

| If this changes | Run |
|---|---|
| Meta Graph version (`v27.0` → newer) or the Graph client's core (auth, timeout) | All tests, plus a real-account check of every test marked "Real Instagram check needed" |
| Mockgram itself (branch `mockgram-test-kit`) | All tests of the categories that use the changed part; if unsure, all tests |
| Webhook fields the app subscribes to | Category 1 + S-CONN-01, S-SUB-01–05 |
| Permissions the app asks for at login | Category 0 + S-EVENT-06, S-INS-01–03, S-MEDIA-03 |
| Nothing in `src/domains/app/sub-domains/` changed | Quick set only |

## 3. Quick set (every update)

Priority **High**, Mockgram **ready**, nothing to ask first: **72 tests**. They run side by side; the `Own account` ones each need their own fake account.

| Category | Tests | Count |
|---|---|---|
| 0. Connect and stay connected | S-CONN-02, 08, 09, 13 · S-SUB-01, 03 | 6 |
| 1. Instagram sends to us | S-HOOK-01, 02, 09–12, 32 · S-EVENT-01, 02, 07, 12, 16–18, 33 · S-INBOX-04 | 16 |
| 2. We send to Instagram | S-STEP-01–04, 16, 19, 20, 23, 24, 29, 30, 32–34 · S-FILE-01, 02, 07 · S-ICE-01 · S-INBOX-01, 02 | 20 |
| 3. Instagram answers us | S-META-01, 02, 04–07, 09–12, 14, 26, 31, 41, 50, 55, 60, 61 · S-SEND-05, 08, 11, 32, 42 · S-INBOX-03 | 24 |
| 4. We read from Instagram | S-CONT-02, 03 · S-INTAKE-19 · S-MEDIA-06, 07 · S-PAST-01 | 6 |

**Full set (before a big release):** every test, in the run order below.

## 4. Run order

| Step | What | Tests |
|---|---|---|
| 1 | First: setup check and one signed delivery. Everything else waits for them. | S-HOOK-01, S-HOOK-09 |
| 2 | Side by side: tests with no special needs | 149 tests |
| 3 | Own account: each gets its own fake account | S-CONN-01–03, 06–12 · S-SUB-01–05 · S-TOKEN-02–04 · S-FILE-08 · S-ICE-01, 02 · S-META-01–04, 07, 24, 26–30, 33, 50, 57, 60, 61 · S-SEND-42, 43 · S-INS-01, 02 |
| 4 | Runs alone: one by one, nothing else running | S-STEP-11 · S-FILE-03 · S-META-23, 25, 49, 56 · S-SEND-31, 39 · S-CONT-21 · S-INTAKE-13, 23 |
| 5 | **Ask first:** time jump | S-META-16 · S-SEND-39 · S-INTAKE-22 |
| 6 | **Ask first:** row change in `magnozy_ti` | S-SUB-04 · S-TOKEN-01–04 · S-STEP-11, 36 · S-META-16 · S-SEND-27, 31, 39 · S-CONT-21 · S-INTAKE-22, 23 |
| 7 | **Ask first:** restart modes, one mode at a time | `api-alone`: S-EVENT-08, 20<br>`closed-graph`: S-META-49<br>`fair-sending`: S-META-23<br>`fair-sending-closed-graph`: S-META-49<br>`link-redirect-base`: S-STEP-05<br>`scaled-sweeps`: S-EVENT-21<br>`send-fence`: S-META-08 · S-SEND-27, 28 |
| 8 | After Mockgram learns what they need | S-CONN-01, 03, 06, 07, 11, 12 · S-SUB-05 · S-EVENT-06 · S-CMOD-03 · S-INS-01–03 · S-MEDIA-01, 03 · S-SHARE-03 |

A test with more than one need runs at its strictest step.

## 5. All tests, category by category

### 0. Connect and stay connected (21)

| ID | Test | Priority | Mockgram | Needs |
|---|---|---|---|---|
| S-CONN-01 | Meta login connects the account with right calls, webhooks on, access on | High | **Needs change** | Own account |
| S-CONN-02 | Declined manage-comments permission gives 422 and saves nothing | High | Ready | Own account |
| S-CONN-03 | Connect works without optional permissions; insights, ads, collaborators stay off | Medium | **Needs change** | Own account |
| S-CONN-04 | Meta cancel reply answers cancelled, calls no Meta, spends the state | Medium | Ready | — |
| S-CONN-06 | All 101 shared accounts are read over two pages of B3 | Medium | **Needs change** | Own account |
| S-CONN-07 | with_page login uses the page config id and connects | Medium | **Needs change** | Own account |
| S-CONN-08 | After a 190, reconnect brings the account back with webhooks set again | High | Ready | Own account |
| S-CONN-09 | Disconnect sends B15 DELETE and B5; adding back turns webhooks on again | High | Ready | Own account |
| S-CONN-10 | Business disconnect sends B5 per account and revokes the connection | Medium | Ready | Own account |
| S-CONN-11 | Remove-app request answers 200; revoke only after debug_token says invalid | High | **Needs change** | Own account |
| S-CONN-12 | Data-deletion request gets Meta's url and code shape, same code on repeat | Medium | **Needs change** | Own account |
| S-CONN-13 | Bad, missing, doubled, wrong-type or huge signed_request is refused, nothing changes | High | Ready | — |
| S-SUB-01 | 10-minute check sees a lost subscription and subscribes again | High | Ready | Own account |
| S-SUB-02 | Refused message_edit keeps the account subscribed and is not asked for 24 hours | Medium | Ready | Own account |
| S-SUB-03 | Message-access answers 10/2534077 and 200 read as off; outage not off | High | Ready | Own account |
| S-SUB-04 | New DM in conversations without a webhook sets the messages-webhook-missing flag | Medium | Ready | Own account, Row change (ask first) |
| S-SUB-05 | Mockgram sends no story_insights webhook when the app did not subscribe it | Medium | **Needs change** | Own account |
| S-TOKEN-01 | Daily check reads accounts and profile, stamps the connection with no error | Medium | Ready | Row change (ask first) |
| S-TOKEN-02 | Token ending within 7 days is flagged; an ended token breaks the connection | Medium | Ready | Own account, Row change (ask first) |
| S-TOKEN-03 | A 190 in the daily check puts the connection and accounts in error | High | Ready | Own account, Row change (ask first) |
| S-TOKEN-04 | Code 10 re-reads permissions; lost manage-comments shows permission_not_granted, fix reconnect | Medium | Ready | Own account, Row change (ask first) |

### 1. Instagram sends to us (49)

| ID | Test | Priority | Mockgram | Needs |
|---|---|---|---|---|
| S-HOOK-01 | Meta's setup check gets its challenge back as plain text | High | Ready | — |
| S-HOOK-02 | A wrong verify token gets 400 and no challenge | High | Ready | — |
| S-HOOK-03 | Only mode subscribe passes the setup check | Medium | Ready | — |
| S-HOOK-05 | A 256-character challenge is echoed; 257 gets 400 | Medium | Ready | — |
| S-HOOK-06 | A challenge with a space gets 400 invalid_field | Low | Ready | — |
| S-HOOK-07 | A missing setup param gets 400; extra params are ignored | Low | Ready | — |
| S-HOOK-09 | A signed webhook is saved first, then answered 200 OK | High | Ready | — |
| S-HOOK-10 | A wrongly signed webhook gets 400 and nothing is saved | High | Ready | — |
| S-HOOK-11 | An unsigned webhook gets 400 at once, not 413 or 415 | High | Ready | — |
| S-HOOK-12 | Re-spaced JSON fails the signature; the exact signed bytes pass | High | Ready | — |
| S-HOOK-13 | An upper-case signature hex is still accepted | Low | Ready | — |
| S-HOOK-14 | sha1 or wrong-length signatures get 400 | Medium | Ready | — |
| S-HOOK-21 | A page object delivery is answered OK but not saved | Medium | Ready | — |
| S-HOOK-24 | An entry with no values is logged and not saved | Low | Ready | — |
| S-HOOK-32 | A resent delivery saves one event and sends one reply | High | Ready | — |
| S-HOOK-33 | A repeated item inside one delivery is saved once | Medium | Ready | — |
| S-HOOK-34 | A resend a day later is a repeat; 3 days apart is not | Medium | Ready | — |
| S-EVENT-01 | A comment webhook gets kind comment, the right key and contact | High | Ready | — |
| S-EVENT-02 | The account's own comment is skipped own_comment, no run | High | Ready | — |
| S-EVENT-03 | A Live comment gets kind live_comment and the live intake lane | Medium | Ready | — |
| S-EVENT-04 | Caption and comment mentions get kind mention and the right key | Medium | Ready | — |
| S-EVENT-05 | A mention with no usable media id is skipped unsupported | Low | Ready | — |
| S-EVENT-06 | Story numbers are saved as story_insight only when subscribed with permission | Medium | **Needs change** | — |
| S-EVENT-07 | A DM gets kind message, key message:<mid>, contact = sender | High | Ready | — |
| S-EVENT-08 | A DM sent as a messages change is read like a normal DM | Medium | Ready | Restart: api-alone (ask first) |
| S-EVENT-09 | A reply to a story gets kind story_reply | Medium | Ready | — |
| S-EVENT-10 | A story tag gets kind story_mention; story reply wins over it | Medium | Ready | — |
| S-EVENT-11 | Every post or reel share gets kind shared_post; a photo does not | Medium | Ready | — |
| S-EVENT-12 | Button taps get kind postback and a stable key, with or without mid | High | Ready | — |
| S-EVENT-13 | A starter: payload tap gets kind ice_breaker | Medium | Ready | — |
| S-EVENT-15 | Link and ad chat openings get kind referral and a hashed key | Medium | Ready | — |
| S-EVENT-16 | A reaction gets kind reaction; an unreact is skipped unsupported | High | Ready | — |
| S-EVENT-17 | is_echo, is_self or sender = account all give kind echo | High | Ready | — |
| S-EVENT-18 | The echo of a DM we sent is dropped; owner echoes are kept | High | Ready | — |
| S-EVENT-19 | An echo to the account itself is closed failed contact_missing | Low | Ready | — |
| S-EVENT-20 | A DM edit gets kind edit and key edit:<mid>:<num_edit> | Medium | Ready | Restart: api-alone (ask first) |
| S-EVENT-21 | With scaled sweeps on, an unsend gets kind unsend | Medium | Ready | Restart: scaled-sweeps (ask first) |
| S-EVENT-22 | With the flag off, an unsend gets kind unsent | Medium | Ready | — |
| S-EVENT-23 | A read with mid gets kind seen; with no mid, nothing is saved | Medium | Ready | — |
| S-EVENT-24 | An unknown messaging item is kept aside as unknown, skipped | Medium | Ready | — |
| S-EVENT-25 | An unknown change field is kept aside as unknown, skipped | Medium | Ready | — |
| S-EVENT-26 | An is_unsupported message is skipped with no payload | Low | Ready | — |
| S-EVENT-27 | A hand-off notice is skipped and noted on the account | Low | Ready | — |
| S-EVENT-28 | Seconds, milliseconds and digit-text times give the same event time | Medium | Ready | — |
| S-EVENT-33 | An echo marks a DM waiting for retry as sent; no second send | High | Ready | — |
| S-INBOX-04 | A late echo turns a timed-out team reply into sent, sent once | High | Ready | — |
| S-INBOX-09 | An owner's photo echo shows in the inbox as an image with its file | Medium | Ready | — |
| S-INBOX-13 | Her edit replaces the inbox text; her unsend removes it | Medium | Ready | — |
| S-SHARE-04 | A shared post's caption is saved with the inbox message | Low | Ready | — |

### 2. We send to Instagram (42)

| ID | Test | Priority | Mockgram | Needs |
|---|---|---|---|---|
| S-STEP-01 | Hello goes as a button template with a tap payload naming automation, run and message | High | Ready | — |
| S-STEP-02 | Closed window: first DM goes to her comment as a private reply | High | Ready | — |
| S-STEP-03 | Open window: first DM goes to her id on the fast lane | High | Ready | — |
| S-STEP-04 | After the private reply, later DMs go to her id, never a second private reply | High | Ready | — |
| S-STEP-05 | Hello link button is web_url; tracked link when the base URL is set | Medium | Ready | Restart: link-redirect-base (ask first) |
| S-STEP-06 | Go-live refuses a hello with only link buttons: next_button_missing | Medium | Ready | — |
| S-STEP-11 | One public reply under her comment, with the first line | High | Ready | Runs alone, Row change (ask first) |
| S-STEP-13 | Public reply starts with @username when the mention switch is on | Low | Ready | — |
| S-STEP-16 | One hide call with hide=true; our comment inbox shows it hidden | High | Ready | — |
| S-STEP-18 | Live comment gets a fast private reply; no public reply or hide is tried | Low | Ready | — |
| S-STEP-19 | A follower gets one profile read, no follow ask, and the flow goes on | High | Ready | — |
| S-STEP-20 | Non-follower gets a profile link and an I'm following button; run waits | High | Ready | — |
| S-STEP-22 | Profile read down twice: one retry, then assumed_following, flow goes on | Medium | Ready | — |
| S-STEP-23 | Email question goes as plain text with no quick replies; run waits for email | High | Ready | — |
| S-STEP-24 | Phone question goes as plain text with no quick replies; run waits for phone | High | Ready | — |
| S-STEP-29 | A 1000-byte text goes whole as plain text | High | Ready | — |
| S-STEP-30 | Text with a link button goes as a button template with web_url | High | Ready | — |
| S-STEP-31 | Text with image goes as two DMs: image first, then text | Medium | Ready | — |
| S-STEP-32 | Each file is uploaded once and sent by its attachment_id | High | Ready | — |
| S-STEP-33 | Cards go as a generic template; empty button title becomes Visit Link | High | Ready | — |
| S-STEP-34 | Quick replies are in Instagram's format and her tap brings our payload back | High | Ready | — |
| S-STEP-35 | A post message goes as a MEDIA_SHARE with that post id | Medium | Ready | — |
| S-STEP-36 | Newest stored post is shared; with no stored post nothing is sent | Medium | Ready | Row change (ask first) |
| S-STEP-42 | A long name is cut so texts stay within Instagram's limits | Low | Ready | — |
| S-STEP-43 | As a private reply only the text goes; the image is not sent | Medium | Ready | — |
| S-FILE-01 | First file send uploads once, stores the id, then sends by that id | High | Ready | — |
| S-FILE-02 | Second send of the same file makes no upload and uses the stored id | High | Ready | — |
| S-FILE-03 | A second account uploads the same file again and stores its own id | Medium | Ready | Runs alone |
| S-FILE-05 | Each file type is uploaded as image, audio or file | Medium | Ready | — |
| S-FILE-07 | Upload refused 3 times: tries used, then failed attachment_failed, not counted | High | Ready | — |
| S-FILE-08 | Upload answers 190: read as a login stop, the message waits | Medium | Ready | Own account |
| S-FILE-09 | Upload answer with no usable id is a file error; nothing is stored | Medium | Ready | — |
| S-FILE-12 | Refused stored id is dropped and the file is uploaded again | Medium | Ready | — |
| S-CMOD-01 | Team comment reply reaches Instagram once as a public reply | Low | Ready | — |
| S-CMOD-02 | Hide and unhide each send one call with the right hide value | Low | Ready | — |
| S-CMOD-03 | Team delete sends one DELETE to Instagram and the comment leaves the inbox | Low | **Needs change** | — |
| S-ICE-01 | Starter automation going live sends its question to Instagram's messenger_profile | High | Ready | Own account |
| S-ICE-02 | Pausing or deleting the last starter automation deletes the questions on Instagram | Medium | Ready | Own account |
| S-INBOX-01 | Team inbox reply reaches Instagram once, in the right format | High | Ready | — |
| S-INBOX-02 | Team file reply uploads once, sends the file, then the text | High | Ready | — |
| S-INBOX-06 | Team heart sends one react, taking it back sends one unreact | Medium | Ready | — |
| S-INBOX-07 | Opening a chat sends mark_seen only when the setting is on | Medium | Ready | — |

### 3. Instagram answers us (75)

| ID | Test | Priority | Mockgram | Needs |
|---|---|---|---|---|
| S-META-01 | Expired token (190/463) stops all sending until the owner reconnects | High | Ready | Own account |
| S-META-02 | Dead token (190, no subcode) stops all sending until reconnect | High | Ready | Own account |
| S-META-03 | 190 on a read breaks the connection, never read as off | Medium | Ready | Own account |
| S-META-04 | Permission error for 3 people in a row stops every lane | High | Ready | Own account |
| S-META-05 | Closed 24-hour window skips the DM, no retry, no stop | High | Ready | — |
| S-META-06 | Messenger window code also skips the DM, no retry, no stop | High | Ready | — |
| S-META-07 | 500 on a private reply retries after 1, 5, 15 min, then fails | High | Ready | Own account |
| S-META-08 | With the fence on, a 500 private reply stays unknown, never resent | High | Ready | Restart: send-fence (ask first) |
| S-META-09 | 500 on a direct DM makes it unknown, never resent | High | Ready | — |
| S-META-10 | Plain-text 502 reads like a 500, with no crash | High | Ready | — |
| S-META-11 | Timeout after 10 s makes the message unknown, never resent | High | Ready | — |
| S-META-12 | 200 with an HTML body: no crash, DM unknown | High | Ready | — |
| S-META-13 | Non-JSON error decided by status: 5xx try later, 4xx bad text | Medium | Ready | — |
| S-META-14 | 429 with no code pauses fast and broadcast lanes 15 min | High | Ready | — |
| S-META-15 | Retry-After 0, 3600, missing become 1 s, 15 min, 60 s | Medium | Ready | — |
| S-META-16 | Repeated rate limit grows the pause 15 to 360 min, then resets | High | Ready | Row change (ask first), Time jump (ask first) |
| S-META-17 | 613 stops the hit lane; fast or slow also stops broadcast | Medium | Ready | — |
| S-META-18 | Code 613 without 2018338 is a 15-minute too_fast pause | Medium | Ready | — |
| S-META-19 | Code 17 is a 15-minute too_fast pause; the DM waits | Medium | Ready | — |
| S-META-20 | Code 32 is a 15-minute too_fast pause; the DM waits | Medium | Ready | — |
| S-META-21 | Code 80002 is a 15-minute too_fast pause; the DM waits | Medium | Ready | — |
| S-META-22 | Code 80006 is a 15-minute too_fast pause; the DM waits | Medium | Ready | — |
| S-META-23 | Code 4 app limit pauses one account, or all on a second hit | High | Ready | Runs alone, Restart: fair-sending (ask first) |
| S-META-24 | Code 4 with a subcode flags only that lane for 24 hours | Medium | Ready | Own account |
| S-META-25 | Code 341 is read as app limit, same as code 4 | Medium | Ready | Runs alone |
| S-META-26 | Code 368 on a DM blocks all lanes for 24 hours | High | Ready | Own account |
| S-META-27 | Code 368 on a public reply stops only the reply lane | Medium | Ready | Own account |
| S-META-28 | 10/1893063 blocks all lanes 24 hours; connection stays connected | Medium | Ready | Own account |
| S-META-29 | 100/2534029 blocks all lanes for 24 hours; the DM waits | Medium | Ready | Own account |
| S-META-30 | 613/2018338 is blocked for 24 hours, not a 15-minute pause | Medium | Ready | Own account |
| S-META-31 | Message access off: DM waits, all lanes stop 60 min, check ends it | High | Ready | — |
| S-META-32 | Code 10/2534077 is access_off, not wrong_permission; connection stays connected | Medium | Ready | — |
| S-META-33 | App not approved: DM waits, all lanes stop 60 min | Medium | Ready | Own account |
| S-META-34 | Another app owns her chat: only her DM skipped, no stop | Medium | Ready | — |
| S-META-35 | Chat routed elsewhere: DM skipped and routing time saved on the account | Medium | Ready | — |
| S-META-36 | Code 551 skips only that person's DM; others still get theirs | Medium | Ready | — |
| S-META-37 | Code 1545041 skips the DM as person_error, no stop | Medium | Ready | — |
| S-META-38 | Code 10/2018108 is a person error, not wrong_permission | Medium | Ready | — |
| S-META-39 | No matching user skips only her DM; account keeps sending | Medium | Ready | — |
| S-META-40 | Code 100/2018001 is a person error, not bad_text | Medium | Ready | — |
| S-META-41 | Private reply refused and comment read gone: DM skipped deleted_comment | High | Ready | — |
| S-META-42 | Private reply refused but comment still there: DM ends bad_text | Medium | Ready | — |
| S-META-43 | Subcode 2534025 starts the comment read: gone skips, still there fails | Medium | Ready | — |
| S-META-44 | Code 1 is try_later: direct DM unknown, private reply retried in 1 min | Medium | Ready | — |
| S-META-45 | Code 2 as HTTP 500 or 400 is try_later | Medium | Ready | — |
| S-META-46 | Code 100 with unknown or no subcode ends bad_text, no comment read | Medium | Ready | — |
| S-META-47 | Unknown code 9999 is try_later, no stop | Medium | Ready | — |
| S-META-48 | HTTP 400 with no code ends bad_text, no crash | Medium | Ready | — |
| S-META-49 | Closed Graph port: DM waits, no try used, retries 5/15/60 s | High | Ready | Runs alone, Restart: closed-graph (ask first), Restart: fair-sending-closed-graph (ask first) |
| S-META-50 | Three 500s in a row stop all lanes instagram_down, read-only probe first | High | Ready | Own account |
| S-META-55 | Every Graph call sends appsecret_proof and keeps the token out of URLs | High | Ready | — |
| S-META-56 | Usage headers on an error answer are still saved | Low | Ready | Runs alone |
| S-META-57 | Probe auth or refusal means Meta is up; a 500 keeps the stop | Medium | Ready | Own account |
| S-META-58 | Refused or failed comment hide ends hide_failed, nothing stops | Low | Ready | — |
| S-META-60 | Already-sent codes 2534023 skip as duplicate, no stop after 3 people | High | Ready | Own account |
| S-META-61 | Code 10900 means already sent, starts no stop, ends instagram_down stop | High | Ready | Own account |
| S-SEND-04 | Live comment opening DM goes as fast private reply within seconds | Low | Ready | — |
| S-SEND-05 | Message due after the 24 h window closes is skipped, no Graph call | High | Ready | — |
| S-SEND-06 | Live private reply older than 240 min expires, no Graph call | Medium | Ready | — |
| S-SEND-08 | DM at 23 h 44 m is sent; at 23 h 46 m skipped | High | Ready | — |
| S-SEND-09 | Ad-started chat keeps a 7-day window: 5 days sent, 7 skipped | Medium | Ready | — |
| S-SEND-11 | Private reply past 7 days minus 30 min expires, no Graph call | High | Ready | — |
| S-SEND-27 | Held echo proves an unclear send; saved sent, no second call | High | Ready | Row change (ask first), Restart: send-fence (ask first) |
| S-SEND-28 | Echo arriving before the send answer is matched; counted once | Medium | Ready | Restart: send-fence (ask first) |
| S-SEND-29 | HTTP 200 with no message_id is saved sent with null id | Medium | Ready | — |
| S-SEND-31 | Usage at 80 percent doubles the send pace; 10 percent restores it | High | Ready | Runs alone, Row change (ask first) |
| S-SEND-32 | Usage at 95 percent makes the slow lane wait 15 min | High | Ready | — |
| S-SEND-33 | Regain time 10 min at 50 percent makes the lane wait 10 min | Medium | Ready | — |
| S-SEND-34 | Answers with no usage header write nothing and keep normal pace | Low | Ready | — |
| S-SEND-39 | Code 4 on two accounts within 5 min stops all accounts | High | Ready | Runs alone, Row change (ask first), Time jump (ask first) |
| S-SEND-42 | Code 10 from 3 people stops all lanes until reconnect | High | Ready | Own account |
| S-SEND-43 | Code 10 three times for one person stops nothing | Medium | Ready | Own account |
| S-CMOD-04 | Team reply to deleted comment gives 404; still there gives 503 | Low | Ready | — |
| S-ICE-03 | Failed ice-breaker set is retried 1 then 5 min; stamp set after success | Medium | Ready | — |
| S-INBOX-03 | Team reply after 24 hours gets a clear window-closed answer | High | Ready | — |

### 4. We read from Instagram (31)

| ID | Test | Priority | Mockgram | Needs |
|---|---|---|---|---|
| S-CONT-02 | First DM: her profile is read from Instagram once and saved | High | Ready | — |
| S-CONT-03 | Profile read refused or down: contact kept empty, no retry | High | Ready | — |
| S-CONT-05 | Thin profile answer keeps stored username and skips string follow flag | Medium | Ready | — |
| S-CONT-12 | Username from her comment survives her later DM | Medium | Ready | — |
| S-CONT-13 | New username on a later comment replaces the old one | Low | Ready | — |
| S-CONT-14 | Mention read names the author, who becomes a contact | Medium | Ready | — |
| S-CONT-15 | A comment does not open the DM window; DM and story reply do | Medium | Ready | — |
| S-CONT-21 | Same sender id on two accounts makes two contacts | Medium | Ready | Runs alone, Row change (ask first) |
| S-INTAKE-12 | Comment over 60 min late: real time read from Instagram | Medium | Ready | — |
| S-INTAKE-13 | Late comment time read fails or usage high: webhook time used | Low | Ready | Runs alone |
| S-INTAKE-19 | Missed-comment look finds a comment with no webhook and answers it | High | Ready | — |
| S-INTAKE-21 | Missed-comment look skips the account's own comments | Low | Ready | — |
| S-INTAKE-22 | Missed-comment look: cut-off, 40 pages, 25 posts, 1 call a second | Low | Ready | Time jump (ask first), Row change (ask first) |
| S-INTAKE-23 | Full pass after 60 min uses priority 20 and stops at 60 percent | Low | Ready | Runs alone, Row change (ask first) |
| S-INTAKE-24 | Post gone (100/33): marked gone, read again in 6 hours | Low | Ready | — |
| S-INTAKE-25 | Refused read skips to next post; 500 pauses the look | Low | Ready | — |
| S-INBOX-10 | Her DM photo or file is copied from Meta's link and shown | Medium | Ready | — |
| S-INS-01 | Hourly job reads account, audience and post numbers once a day | Medium | **Needs change** | Own account |
| S-INS-02 | No insights permission: no call, quiet skip, screen says reconnect | Medium | **Needs change** | Own account |
| S-INS-03 | Ad accounts and ads listed from Meta with post and automation count | Low | **Needs change** | — |
| S-MEDIA-01 | Post picker reads all posts with paging and right carousel pictures | Medium | **Needs change** | — |
| S-MEDIA-02 | Story picker lists only stories from the last 24 hours | Medium | Ready | — |
| S-MEDIA-03 | Collab posts: collaborators and owners read right, with fallback | Low | **Needs change** | — |
| S-MEDIA-04 | Live ended: minute check sees it, waiting Live replies expire | Medium | Ready | — |
| S-MEDIA-06 | Comment on unknown post: post read once, saved, comment still handled | High | Ready | — |
| S-MEDIA-07 | 15-minute job finds the next post and links it | High | Ready | — |
| S-MENT-01 | Mention text read from Instagram and saved with its author | Medium | Ready | — |
| S-MENT-02 | Failed mention text read is read again later and filled | Low | Ready | — |
| S-PAST-01 | Go-live reads 7 days back; matching comments answered once | High | Ready | — |
| S-PAST-05 | Ad-comment go-live reads the ad's post, then its past comments | Medium | Ready | — |
| S-SHARE-03 | Link-only share found via saved posts, newest 150, then by date | Medium | **Needs change** | — |
