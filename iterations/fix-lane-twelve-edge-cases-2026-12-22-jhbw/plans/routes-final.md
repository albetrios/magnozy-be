# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-twelve-edge-cases-2026-12-22-jhbw

The route review for a fix: no route, table, column, index, policy or permission is added, so every section says what changes in behaviour, before → after. Started from `fix/lane-twelve-edge-cases` at `f2d4058` (= `main` `a891672` + the commit opening this iteration). Agent-os was checked up front (`be-api-contract-guard`, `be-sql-design-guard`, `be-rls-tenant-isolation-guard`, `be-workers-events`, `be-idempotency-guard`, `be-tsdoc-export-guard`, the naming rules and the server-clock rule). One section per contract item ([D11](decisions.md)); this plan owns the contract with magnozy-fe's sibling iteration (C1–C4, [D6](decisions.md)). Paths are under `/api/v1`.

**Route review final — 2026-12-22.** Every sub-domain is confirmed ([D21–D24](decisions.md)); the frontend may kick off on these routes — the website builds on C1–C4 below without waiting for this plan's approval.

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Instagram conversation message — the late echo of a team reply (C1, #1) | `instagram-conversation/instagram-conversation-message/` | 1 (route 164 shows the confirmed reply) + the webhook intake's write | none | final (rev 1, confirmed 2026-12-22) |
| 2 | Instagram conversation message and conversation — her reaction (C2, #4) | `instagram-conversation/instagram-conversation-message/` (the preview through its newest-message helper; `instagram-conversation/` serializes it unchanged) | 5 (routes 164, 166, 155, 158, 157) | none | final (rev 1, confirmed 2026-12-22) |
| 3 | Instagram conversation message and webhook — the Instagram app's files (C3, #6) | `instagram-conversation/instagram-conversation-message/`, `instagram-webhook/` | 1 (route 164) + the webhook intake's write and the after-commit copy | none | final (rev 1, confirmed 2026-12-22) |
| 4 | Instagram webhook — the story a reply answers (C4, #9) | `instagram-webhook/` | 1 (route 164) + the webhook intake's write | none | final (rev 1, confirmed 2026-12-22) |

Domain total: 0 routes added, removed or renamed; five routes change what they answer (route 164 for all four items). Tables without routes: none touched. Code layout: unchanged — no file is added or moved. Rules across sections: the uniform method → status policy, the error shape (`reason` is the stable field), the idempotency contract, row-level security (every read and write in the caller's organization context), the split message table and the database-context rules stay as they are; the time is the server clock (`serverNow()` / `serverDate()`); reuse before create — each change improves the one helper in place ([BRIEF.md:24-25](../intake-files/BRIEF.md)). Connections: § 1 and § 3 both change the Instagram-app write (`recordInstagramAppMessage`), § 3 and § 4 both change the webhook message reader — independent in what they deliver, built one after another ([D3](decisions.md)).

**The contract with the website (C1–C4):**

- **C1 (#1)** — a team reply settled `failed` with a maybe-delivered reason (`no_answer`, `worker_lost`) whose Instagram echo arrives afterwards turns `sent` (`failure_reason: null`) in the message page; no `instagram_app` copy of it appears, and the conversation is never handed to the Instagram app (it moves as for an on-time answer — [D14](decisions.md)). An echo that matches no reply of ours is still an `instagram_app` message.
- **C2 (#4)** — in `GET /app/social/instagram/conversations/{instagram_conversation_id}/messages` (and route 166's answer) every message's `reaction` is her newest reaction to it, `{ "emoji": "❤️" }`, or `null`; her reaction rows are still listed as kind `reaction` (each with its own emoji) for the website to hide. In the conversation object (`GET /app/social/instagram/conversations`, `…/{instagram_conversation_id}`, `…/changes`), a reaction as the newest message is `last_message: { kind: "reaction", preview: "❤️", … }` — `preview` may still be `null` for a reaction taken in before the deploy.
- **C3 (#6)** — an `instagram_app` message carries its files in `attachments` (`{ type, url, caption }`, Meta's link, then our copy's) and the kind of its first file (`image`, `video`, `audio`, `file`, `shared_post`); `text` without a file.
- **C4 (#9)** — a `story_reply` message's `attachments[0]` is the story she answered: `{ "type": "story_reply", "url": "…", "caption": null }` — the story mention's shape, drawn by the website's story view from `attachments[0]`; none when Meta sent no story link.

## 1. Instagram conversation message — the late echo of a team reply (C1, #1)

Folder: `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D21](decisions.md))

### 1.1 Decisions

- **TE1 (#1)** — a late echo may confirm a reply settled `failed` with one of the maybe-delivered reasons — the one list the retry already asks `confirm_resend` for (`no_answer`, `worker_lost`), moved into the sub-domain's constants so the retry and the matcher read it from one place ([D12](decisions.md)). Today: `matchTeamReplyEcho` takes only a reply still `sending` (`instagram-conversation-message.repository.ts:394`); the list lives privately in the service (`RETRY_CONFIRM_REASONS`, `instagram-conversation-message.service.ts:133`).
- **TE2** — the match: the same conversation, the same two-minute window counted back from the echo's time, oldest first — and for a `failed` reply, the echo must look like it: its text equals the reply's text, or (an echo without text) the reply carried a file. A `sending` reply still matches by time alone ([D13](decisions.md)). Other option: time alone for both — could take a message the owner typed in the app for our failed reply.
- **TE3** — the confirmation: the reply `sent`, Meta's id (kept when it had one), no failure reason; in the same commit the accepted-reply change an on-time answer makes, once; no `instagram_app` row; never the Instagram app's take ([D14](decisions.md)). Today: the echo is stored as an `instagram_app` message (`instagram-conversation-message.service.ts:1353-1364`) and the Instagram app takes the conversation (`:1374`), holding the automations for up to a day. Other option: the row only — the conversation would stay `waiting_on_us`, with no response time or count, although she got the answer.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. `app.instagram_conversation_messages`: a matched reply's `send_status`, `meta_message_id`, `failure_reason`; `app.instagram_conversations`: the accepted-reply change (state, team times, holder) — [db-changes.md](db-changes.md).

### 1.4 Permissions

None changed (the webhook intake, in the organization's scope).

### 1.5 Common to every route

The intake's one event unit and its lock order (her contact, then her conversation, then the reply row) are unchanged; the echo is taken in once per Meta id, as today.

### 1.6 Objects returned

No shape change. A confirmed reply reads `send_status: "sent"`, `failure_reason: null` in the message object.

### 1.7 Routes

`GET /app/social/instagram/conversations/{instagram_conversation_id}/messages` (RC-1) shows it. The webhook route is unchanged. Route 7 (`POST …/messages/{instagram_conversation_message_id}/retry`) answers a confirmed reply as every sent one.

### 1.8 Request details

None.

### 1.9 Errors

None new. A Retry of a confirmed reply: `409 instagram_message_not_retryable`, as for every `sent` reply.

### 1.10 Rules worth knowing

- A reply Meta refused never reached her, so no echo can match it; only the listed reasons are candidates.
- The window counts back from Meta's time of the echo, not from when the intake takes it — a webhook backlog changes nothing.
- `INSTAGRAM_TEAM_REPLY_STUCK_MINUTES` already promises that "an echo of a reply that did reach her still arrives and is matched" — true after this row.
- ~~Left as is: a retried reply that fails again gets its first `sent_at` back (A4 IX3), so the retry's own late echo falls outside the window and stays an Instagram-app message — a follow-up.~~ **Revised at the R1 review ([D26](decisions.md), [D27](decisions.md)):** a retry that fails `no_answer` keeps the retry time, so its late echo confirms it; one that reaches nothing puts its first `sent_at` back and, after a maybe-delivered first try, keeps that try's reason, so the first send's late echo still confirms it. Route 7's description says so.
- Also at the R1 review: a file echo without text confirming a failed captioned reply saves `text_not_sent` ([D28](decisions.md)); a late-confirmed reply never moves the team and response times back ([D29](decisions.md)); the maybe-delivered result groups are one list, `INSTAGRAM_SEND_MAYBE_DELIVERED_GROUPS` ([D30](decisions.md)).

### 1.11 Code changes

- **TEC1** — the maybe-delivered failure reasons as one exported list in `instagram-conversation-message.constants.ts`; the service's retry check (`retryTeamReply`) and the matcher read it (TE1).
- **TEC2** — `InstagramConversationMessageRepository.matchTeamReplyEcho`: takes the echo's text; the candidate is a reply `sending`, or `failed` with a listed reason that the echo looks like (TE2); the update sets `sent`, keeps or writes Meta's id and clears `failure_reason`; its answer (`settled`) is unchanged (TE3).
- **TEC3** — `InstagramConversationMessageService.recordInstagramAppMessage` hands the echo's text to the matcher; the settled reply's change already runs through `applyAcceptedTeamReply` in the same commit.
- **TEC4** — TSDoc (the matcher, the write, the constant), the sub-domain overview, route 165's description (a reply `failed` `no_answer` turns `sent` when Instagram's echo of it arrives).
- **TEC5** — tests: the conversation-message database unit test (`instagram-conversation-message-change.db.unit.test.ts`) — `no_answer` and `worker_lost` replies confirmed by a late echo (`sent`, the echo's id, no reason, no `instagram_app` row, not taken by the Instagram app, the accepted change and one response once); an echo with other text stays an `instagram_app` message and the reply stays `failed`; a reply failed for another reason is never matched; an unmatched echo is still stored (regression); the retry's unit test still reads the list.

### 1.12 Nested sub-domains

None.

## 2. Instagram conversation message and conversation — her reaction (C2, #4)

Folders: `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` (reads and writes), `src/domains/app/sub-domains/instagram-conversation/` (serializes the stored preview, unchanged) · Status: **final (rev 1, confirmed 2026-12-22)** ([D22](decisions.md))

### 2.1 Decisions

- **RE1 (#4)** — a message's `reaction` is her newest reaction to it (`{ emoji }`), `null` when none, when the message has no Meta id or was unsent; a reaction row keeps its own emoji and stays listed as kind `reaction` ([D15](decisions.md)). Today: `reaction` is the row's own (`instagram-conversation-message.serializer.ts:129`), so only the reaction row shows it and the hearted message shows `null`.
- **RE2** — the page reads her reactions in a second bounded query for the page's targets, newest per target, from the page's oldest message's time on, on the existing thread index ([D16](decisions.md)). Other options: a lateral join per row on the split table; a stored column on the target. **Revised at the R2 review:** from the page's oldest message's time less `INSTAGRAM_ECHO_HOLD_MINUTES` on — a late send proof stores our copy up to that long after Meta delivered it ([D31](decisions.md)) — on a new partial index of her reactions, `idx_instagram_conversation_messages_contact_reactions`, with its migration ([D32](decisions.md)); so this section adds one index, against the header's "no index".
- **RE3** — route 166's answer (the message we reacted to) reads her reaction the same way; routes 165 and 7 answer a reply just sent (`null`, as today) ([D15](decisions.md)).
- **RE4** — a reaction as the newest message: `last_message.preview` is its emoji, written at intake by the one newest-message helper; the kind stays `reaction`; no backfill ([D17](decisions.md)). Today: the preview is the reaction's `null` text (`instagram-conversation-message.service.ts:1280`).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed. Reads: her reaction rows of the conversation (`sender_type` `contact`, kind `reaction`, `reaction.target_meta_message_id` among the page's Meta ids, `sent_at` from the page's oldest message on). Writes: `app.instagram_conversations.last_message_preview` for a newest reaction.

### 2.4 Permissions

None changed: routes 164, 155, 157, 158 `contact:read`; route 166 `contact:update`; team organizations only.

### 2.5 Common to every route

The page's one unit in the organization's context reads the page, the copy links, the senders' names, the taps' names and now her reactions.

### 2.6 Objects returned

- The message object: `reaction: { emoji: string } | null` — her newest reaction to the message (a reaction row: its own).
- The conversation object: `last_message: { sender_type, kind, preview, at }` — `preview` is the emoji when `kind` is `reaction`.

### 2.7 Routes

RC-1 `GET /app/social/instagram/conversations/{instagram_conversation_id}/messages`, RC-2 `POST …/messages/{instagram_conversation_message_id}/reactions`, RC-3 `GET /app/social/instagram/conversations`, RC-4 `GET /app/social/instagram/conversations/{instagram_conversation_id}`, RC-5 `GET /app/social/instagram/conversations/changes` (and every route answering the conversation object).

### 2.8 Request details

None.

### 2.9 Errors

None new.

### 2.10 Rules worth knowing

- Meta keeps one reaction of hers per message — a new one replaces the old — so her newest row is the current one. Taking it back (`unreact`) is skipped by the intake (BRIEF › Out of scope, [D10](decisions.md)), so a heart she took back still shows — a follow-up.
- A reaction is still uncounted (`INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS`): no unread, no state move — unchanged; it already becomes the newest message (time, sender, kind); only its preview text is new.
- Our own reactions (route 166) are sent to Meta and never stored — unchanged.

### 2.11 Code changes

- **REC1** — `InstagramConversationMessageRepository`: one read of her newest reaction per target Meta id in a conversation since a time (RE2), checked with `be-sql-design-guard`.
- **REC2** — `InstagramConversationMessageService.listMessages`: the page's Meta ids (not reaction rows, not unsent) and its oldest `sent_at` → REC1 → the serializer; `reactToMessage` the same for its one message (RE3).
- **REC3** — `serializeInstagramConversationMessage`: her reactions by Meta id as an optional input beside `copy_links` and `tap_names` (empty → `null`, as today); a reaction row keeps its own; an unsent message `null` (RE1).
- **REC4** — `recordInboundMessage`: `newestMessageChange` gets the reaction's emoji as its preview text for a reaction (RE4).
- **REC5** — route 164's and route 155's descriptions (her newest reaction; a reaction's preview is its emoji), the OpenAPI response map (`reaction`, `last_message.preview`), TSDoc, the sub-domain overviews.
- **REC6** — tests: the message serializer unit test (her reaction on the target, a reaction row's own, unsent `null`); a database unit test of REC1 (newest per target, another conversation's and an older-than-bound row not read); route 164's integration test (she hearts our message → that message `reaction: { "emoji": "❤️" }`, the reaction row still listed); the preview (`❤️`, kind `reaction`) in the conversation-message database unit test and the conversation integration test.

### 2.12 Nested sub-domains

None.

## 3. Instagram conversation message and webhook — the Instagram app's files (C3, #6)

Folders: `src/domains/app/sub-domains/instagram-webhook/` (the echo reader, the intake), `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` (the write) · Status: **final (rev 1, confirmed 2026-12-22)** ([D23](decisions.md))

### 3.1 Decisions

- **AF1 (#6)** — the one echo reader reads the echo's message: its text (as today), its files through the one attachment reader, its kind by the plain-message rule ([D18](decisions.md)). Today: only the text (`readInstagramWebhookEchoText`, `instagram-webhook-conversation-message.util.ts:216`) reaches the write (`instagram-webhook-intake.processor.ts:1630-1638`), stored `kind: 'text'` (`instagram-conversation-message.service.ts:1360`).
- **AF2** — the Instagram-app write stores the files and kind and answers the file copy as her message's write does; the intake enqueues it after the commit with the same job ([D19](decisions.md)).
- **AF3** — the upkeep's late-copy sweep stays for her messages ([D19](decisions.md)). Other option: widen it (a new partial index on the split table).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed. An `instagram_app` row's `kind` and `attachments` ([db-changes.md](db-changes.md)); the copy's upload rows, as for her files.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

The intake's event unit, then its after-commit steps (the file copy enqueue — best effort, logged when it fails), as for her messages.

### 3.6 Objects returned

The message object of an `instagram_app` message: `kind` from its first file, `attachments: [{ type, url, caption }]`.

### 3.7 Routes

RC-1 `GET /app/social/instagram/conversations/{instagram_conversation_id}/messages`.

### 3.8 Request details

None.

### 3.9 Errors

None new.

### 3.10 Rules worth knowing

- An echo matched as ours (a team reply, or a send of the automations' ledger) stores nothing — unchanged.
- The copy job, the copy links and the erase already work for any sender (`COPIED_FILE_SENDER_TYPES` holds `instagram_app`).
- An app message with only a file has no preview text; the list's kind (`image`, …) says what it is, as for her photo.

### 3.11 Code changes

- **AFC1** — `instagram-webhook-conversation-message.util.ts`: the echo text reader becomes the echo message reader (text, `readAttachments`, `kindOfPlainMessage`) — one reader, its one caller moved (AF1).
- **AFC2** — `RecordInstagramAppConversationMessageInput` carries the kind and files; `InstagramConversationMessageRecorder.recordInstagramAppMessage` answers the file copy (`InboundConversationMessageFileCopy | null`) (AF2).
- **AFC3** — `recordInstagramAppMessage` stores them and answers the file copy by the same rule as `recordInboundMessage` — one shared check of "a file on Meta's link, not copied", never a second (AF2).
- **AFC4** — `instagram-webhook-intake.processor.ts`: `takeInOwnerEcho` answers the copy; `runEventTransaction` returns it as the owner echo's `fileCopy`; `runAfterCommitSteps` enqueues it unchanged (AF2).
- **AFC5** — TSDoc, the two overviews, route 164's description (the account's own messages from the Instagram app with their files).
- **AFC6** — tests: the webhook message util's unit test (an echo with a photo → `image` and its file; text only → `text`; a shared post → `shared_post` with its caption); the conversation-message database unit test (the app message with its photo, the copy answered; a matched echo stores nothing); the intake processor's database unit test (an owner echo with a photo enqueues the copy after the commit); the file-copy database unit test (an `instagram_app` message's file copied).

### 3.12 Nested sub-domains

None.

## 4. Instagram webhook — the story a reply answers (C4, #9)

Folder: `src/domains/app/sub-domains/instagram-webhook/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D24](decisions.md))

### 4.1 Decisions

- **SR1 (#9)** — a story reply keeps `message.reply_to.story.url` as its first attachment, in the story mention's attachment shape, type `story_reply`; her own files after it within the 10-file cap; no link → none, as today ([D20](decisions.md)). Today: the reader keeps only `message.attachments` (`instagram-webhook-conversation-message.util.ts:109-128`) and reads `reply_to` only for `.mid` (`:201`). Other option: type `story` — already the type of a story shared in a plain message.

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed. A `story_reply` row's `attachments` ([db-changes.md](db-changes.md)).

### 4.4 Permissions

None changed.

### 4.5 Common to every route

The intake's event unit and its after-commit file copy, as for every file of hers.

### 4.6 Objects returned

The message object of a `story_reply`: `attachments[0]` = `{ "type": "story_reply", "url": …, "caption": null }`.

### 4.7 Routes

RC-1 `GET /app/social/instagram/conversations/{instagram_conversation_id}/messages`.

### 4.8 Request details

None.

### 4.9 Errors

None new.

### 4.10 Rules worth knowing

- Meta's story link lives only as long as the story; the after-commit copy keeps the picture, as for a story mention.
- The story's id stays the automations' (the dispatcher's `storyId`) — unchanged.
- The link is kept only within the 2 KB cap, like every Meta file link.

### 4.11 Code changes

- **SRC1** — `readInstagramWebhookConversationMessage`: for a `story_reply`, the story read from `reply_to.story.url` in the attachment shape `readAttachments` builds, put first (SR1).
- **SRC2** — TSDoc and the webhook overview.
- **SRC3** — tests: the webhook message util's unit test (a story reply with `reply_to.story.url` → the story as `attachments[0]`; without it → none; with her own file → the story first); the intake processor's database unit test (a story reply asks for the file copy).

### 4.12 Nested sub-domains

None.
