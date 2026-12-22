# Brief — Lane 12 of the Round 3 bug run (server side): a late Instagram answer that confirms our reply, a customer's heart on the message she hearted, a photo sent from the Instagram app, and the story a customer replied to

Source: the "Magnozy QA · Round 3 · New Bugs on Latest Code (22 Dec 2026)" page (https://claude.ai/artifact/LMdKDznpbMUZNWhQjJL7fq), a test run against the latest code. Lane 12 takes bugs 1–10 of that page (CHAT-1 … CHAT-10, the Inbox chat window). This brief covers the server side: #1 (CHAT-1), the server part of #4 (CHAT-4), #6 (CHAT-6) and #9 (CHAT-9). The website side is magnozy-fe's sibling iteration of the same name, which builds #2, #3, #5, #7, #8, #10 and the website part of #4. Every bug was checked against `main` (`a891672`) before planning: all four server bugs are still present.

## What changes

1. **A late Instagram answer confirms our reply instead of making a copy (#1).** When Meta's echo of a team reply arrives after the reply was settled `failed` with a maybe-delivered reason (`no_answer` and the other maybe-delivered groups, `worker_lost` — the reasons the retry asks to confirm), the echo is matched to that reply: the reply becomes `sent` with Meta's message id and no failure reason, no `instagram_app` message is stored, and the conversation is not handed to the Instagram app (`taken_by` stays as it was). An echo that matches no reply of ours is still the account's own Instagram-app message, as today.
2. **A customer's heart shows on the message she hearted (#4, server part).** In the conversation's message page, a message's `reaction` carries her newest reaction to it (`{ "emoji": "❤️" }`), read from the stored reaction rows that point at that message; `null` when she has none. The reaction rows themselves stay in the page as kind `reaction` (the website hides them). In the conversations list, a reaction as the newest message keeps kind `reaction` and its `preview` is the emoji, so the website can write "Reacted ❤️ to a message" instead of "Sent an attachment".
3. **A photo sent from the Instagram app keeps its photo (#6).** An echo the account sent from the Instagram app (not matched to one of our sends) keeps its files the way a customer's message keeps hers: the attachments read from Meta's echo, the message kind from them, and the same after-commit file copy a customer's file gets.
4. **A story reply keeps the story's picture (#9).** For a story reply, Meta sends the story under `message.reply_to.story` (`id`, `url`). The message reader keeps it as the message's attachment, in the same shape a story mention's attachment has, so the website's existing story view shows the story she answered.

## Why

Each was seen on the latest code: a slow Instagram answer shows our one reply twice and stops the automations for that person for up to a day; a customer's heart never shows and the list says she "Sent an attachment"; a photo the owner sent from the phone shows as an empty bubble; a story reply shows no story.

## Affected screens, entities and routes

- Screens: none on the server. The website reads the same answers.
- Entities: Instagram conversation message (team reply settlement, reaction, Instagram-app message, story reply), Instagram conversation (newest-message preview for a reaction), the Instagram webhook intake (owner echo, story reply reader).
- Routes: no route is added, removed or renamed. Changed answers: `GET /app/social/instagram/conversations/:instagram_conversation_id/messages` (a message's `reaction` from her reaction rows; an Instagram-app message's attachments; a story reply's attachment), `GET /app/social/instagram/conversations` and `GET /app/social/instagram/conversations/:instagram_conversation_id` and `GET /app/social/instagram/conversations/changes` (`last_message.preview` is the emoji for a reaction). The webhook intake's writes change; its route does not.

## Rules

- Reuse before create: the one team-reply echo matcher (`matchTeamReplyEcho`), the one set of maybe-delivered reasons (`RETRY_CONFIRM_REASONS` / the maybe-delivered groups), the one attachment reader of the webhook message util, the one file copy job, `newestMessageChange` for the newest-message columns, `serverNow()` for the clock. Improve them in place, never a second one.
- Row-level security, the idempotency contract, the partitioned message table and the database-context rules stay as they are. No new route.
- Never fix a website bug here.

## Acceptance criteria

- [ ] A team reply settled `failed` / `no_answer` whose echo arrives afterwards ends `sent` with Meta's id; no `instagram_app` row is stored for that echo and `taken_by` is unchanged (#1). An unmatched echo is still stored as an `instagram_app` message (no regression).
- [ ] After she hearts our message, the message page shows that message with `reaction: { "emoji": "❤️" }`; the conversation's `last_message` is kind `reaction` with preview `❤️` (#4).
- [ ] An Instagram-app echo with one photo is stored with that photo as its attachment (kind `image`), and its file is copied like a customer's (#6).
- [ ] A story reply with `reply_to.story.url` is stored with the story as its attachment, the same shape as a story mention's (#9).

## Out of scope

- The website parts of Lane 12: #2, #3, #5, #7, #8, #10 and the website part of #4 — magnozy-fe's iteration.
- Taking a reaction back (`unreact`), which the intake skips today.
- Every other bug of the run (other lanes).
