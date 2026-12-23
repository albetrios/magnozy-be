# Brief — Round 3 bugs 15, 17, 21, 22, 23 (server side): Instagram hiccups, live edits and a second comment never leave people without their answer

Source: the "Magnozy QA · Round 3 · New Bugs on Latest Code (22 Dec 2026)" page (https://claude.ai/artifact/LMdKDznpbMUZNWhQjJL7fq), a test run against the latest code. This brief covers #22 (ENGINE-3), #23 (ENGINE-1), #21 (ENGINE-2), #15 (CMT-1) and the server part of #17 (CMT-3). The website side is magnozy-fe's sibling iteration of the same name (#17 website part, #20, #37, #16, #18, #19); the server owns the contract between them (C1 below).

## What changes

1. **"Already replied" is read as already sent (#22).** When Instagram answers that a private reply was already sent to this comment, the message is never a permission problem. If an earlier try of ours may have delivered it, the message counts as sent and her run goes on; otherwise it is skipped as a duplicate. It never counts toward stopping the account.
2. **A stopped DM lane holds nobody else back (#23).** The comment lanes give way only to a DM that can really go out now: not one held by a stopped DM lane, nor one held by a paused automation.
3. **Removing a step from a live automation ends the runs that waited for it (#21).** The people whose waiting message was removed have their run ended as removed by the owner in the same save, so they can start the automation again. People waiting for something that stays are not touched. Runs already stuck this way before the change are freed too.
4. **A second comment never kills the first DM's button (#15).** When she comments again while her first DM's button is unused, and the new first DM could not go out now (the once-a-day rule for people outside the chat window), her first run is kept and its button still works. When the new first DM can go out, the new comment starts afresh as today.
5. **The server forgets a target the chosen scope does not use (#17, contract C1).** A post or story id left from an earlier choice is dropped on create, on save, on duplicate and at go-live, so "any post", "date range" and "next post" save and go live. A draft already stored with a leftover id goes live too.

## Why

Each was seen on the latest code: three commenters during a one-minute Instagram hiccup stop the whole account and ask the owner to reconnect; a "too many requests" pause for DMs delays comment answers by up to a quarter of an hour; an owner who removes a follow-up locks everyone who waited for it out of the automation for good; a person who comments on two posts gets a dead button and nothing for a day; and changing "One post" to "Any post" cannot be saved or put live.

## Affected screens, entities and routes

- Screens: none on the server.
- Entities: Instagram outgoing message, send lane, automation run, automation.
- Routes: no route is added, removed or renamed. Create, update and go-live of an automation answer success where they answered 422 for a leftover target.

## Rules

- Reuse before create: the send error table and its groups, the live-taps-first check, the run's one ending path, the channel sending port, the automation merge functions.
- The run engine stays channel-neutral: it asks the channel's sending port, never Instagram's tables.
- Row-level security, the idempotency contract, the lock order and the database-context rules stay as they are; no table, column or migration.
- C1: a target id is kept only for the scope that uses it — a post id for "specific" and "from post" (and the post a "next" target has locked to), a story id for a "specific" story reply.

## Acceptance criteria

- [ ] AC1: a private reply answered 5xx, then "already sent", ends as sent and her tap continues the run; three people in a row stop nothing and send no reconnect notice (#22).
- [ ] AC2: with the DM lane stopped and new DMs arriving, a commenter's first DM and public reply go out at once; with it free, a due DM still goes first; a DM held by a paused automation holds nobody back (#23).
- [ ] AC3: removing a waiting follow-up from a live automation ends that run as removed by the owner; her next start is answered; a person waiting on something kept is untouched; a run stuck before the change is freed (#21).
- [ ] AC4: she comments on two posts and taps the button of the DM she has: the link arrives at once; with an open chat window the second comment starts a new run as before (#15).
- [ ] AC5: an automation moved from one post to any post, a date range or the next post saves live and goes live from draft, with no leftover id; a stored draft with a leftover id goes live (#17).

## Out of scope

- The website parts (#17 website part, #20, #37, #16, #18, #19) — magnozy-fe's iteration.
- Every other bug on the page.
- Turning on the sending safety that is off by default in production.
