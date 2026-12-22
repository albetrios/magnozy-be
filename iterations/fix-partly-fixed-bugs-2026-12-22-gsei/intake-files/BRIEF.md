# Brief — Finish five partly fixed bugs: the post a comment automation answers, no hidden hello on older automations, inbox counts that match the list, an "@" search that never fails, and a broadcast page that settles (bugs 20, 35, 62, 65, 70)

## What changes

1. **Bug 20 (Low) — Automations list (server and website).** A comment automation's row says which posts it answers: any post, your post / your reel (one saved post), your next post, posts in a date range ("Comments on posts from 1–31 Dec"). Today a "Next post" or "Date range" automation says "Comments on any post", because the list (`GET /app/automations`) does not send which posts it answers (team note BR5). The list row gains the same post scope the one-automation read already sends: `target_scope` and its start and end dates. A website that gets no scope (an older server) keeps today's text.
2. **Bug 35 (High) — Automations started by a link (ref / QR), a conversation starter or a story (server and website).** An automation saved before 22 Dec 2026 can hold a "Say hello first" step that its builder never shows; a customer who starts it gets "Say hello" instead of the owner's message (team note D5). The website fix of 22 Dec (magnozy-fe 5cf099f8) stops new ones. The server now sends a hello only for the ways to start whose builder shows the hello step, so the old automations stop sending it with no action from the owner. The website builder never shows or saves that hidden step.
3. **Bug 62 (Medium) — Inbox (website).** A DM that arrives in the ~15 seconds before the Inbox opens is missing from the nav badge and the "Unread" / "Unassigned" counts until a reload. The counts are read again when the Inbox opens and whenever the Inbox list gets new or changed conversations, so the badge and the filter counts match the list.
4. **Bug 65 (Low) — Inbox search (server and website).** Typing "@q" shows "Couldn't load conversations. Try again" (a 400 "Too small"): the server checks the search twice, the second time after the "@" was dropped. The server checks it once, so "@q" never answers 400. The website sends a search only once 2 letters follow a leading "@", as the Audience search does, and never shows the error screen for it. The Audience (contacts) search, which drops the "@" the same way, is checked too.
5. **Bug 70 (Low) — Broadcasts (website).** When a broadcast finishes, its card says "Sent" but the top line keeps "1 broadcast is on the way", and sometimes the card stays "Sending", until a reload. When a broadcast reaches a final state, the top summary, the counts and that card are read again.

## Why

QA round 2 (22 Dec 2026): bugs 20, 35, 62, 65 and 70 were fixed only in part. Owners see the wrong post in their list, customers get a "Say hello" nobody wrote, the inbox badge misses new DMs, one search breaks the inbox, and a finished broadcast still reads as sending.

## Affected screens, entities and routes

- Screens: automations (list), automation-builder, inbox, broadcasts
- Entities: automation (post scope, hello step), conversation (counts, search), broadcast (status)
- Routes: GET /app/automations (list row: post scope added), GET /app/social/instagram/conversations (q), GET /app/social/instagram/conversations/counts, GET /app/contacts (q — checked only)

## Rules

- Bug 20: the change to the list is additive only — no field removed or renamed; an older client ignores the new fields; a newer client without them keeps today's text. Every new text is in every locale file.
- Bug 35: only the hidden hello stops; no other message of any automation changes. The ways to start with a hello step are the builder's own (comment, @mention, Live comment, ad comment, keyword in a DM). The data fix is safe with no owner action, and its reach (how many automations hold a hidden hello) is reported.
- Bug 62: the counts never lag the list on screen; no new background poll is added.
- Bug 65: the length rule reads the typed text once; a leading "@" and its spaces are dropped once; "@" alone still has nothing to search.
- Bug 70: a broadcast that settles (sent, failed, cancelled) refreshes the top summary, the status counts and its card without a reload.
- Nothing outside these five bugs changes.

## Acceptance criteria

- [ ] Bug 20: the list row of a comment automation carries `target_scope` and `target_starts_at` / `target_ends_at`, as the one-automation read does; OpenAPI and the route docs say so.
- [ ] Bug 20: the list shows "Comments on your next post" for Next post and "Comments on posts from <start>–<end>" for a date range; one post still shows "your post" / "your reel"; any post still shows "Comments on any post"; with no scope sent, today's text stays.
- [ ] Bug 35: a link, conversation-starter or story automation whose stored hello is on starts its run with its first real step (no hello message); a comment, @mention, Live comment, ad comment or keyword-in-a-DM automation still sends its hello.
- [ ] Bug 35: the number of automations holding a hidden hello is reported.
- [ ] Bug 35: the builder shows no hello step and saves the hello off for those ways to start.
- [ ] Bug 62: opening the Inbox reads the counts again; a new or changed conversation in the list reads them again; the badge and the "Unread" / "Unassigned" counts match the list.
- [ ] Bug 65: `GET /app/social/instagram/conversations?q=@q` answers 200 and searches "q"; "@" alone still answers 400; the contacts search keeps its rules.
- [ ] Bug 65: the Inbox sends no search for "@" plus one letter and shows no error screen.
- [ ] Bug 70: when the last broadcast on its way settles, the top line stops saying "on the way" and its card shows the final state, without a reload.

## Out of scope

Any other bug of QA round 2; other start types' hello rules; any change to how a hello looks or is written; new polls or new routes.
