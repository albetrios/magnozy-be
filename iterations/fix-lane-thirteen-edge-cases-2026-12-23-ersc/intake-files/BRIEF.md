# Brief — Lane 13 of the Round 4 bug run (server side): answer only shares of the account's own posts, a welcome after an old link or question, and a list that says whether an automation has a follow step

Source: the "Magnozy QA · Round 4" page (https://claude.ai/artifact/Qc9CLzVE4BFRZ56DNbF5G1, 22 Dec 2026), a test run against magnozy-be `009a8195`. This session's list: bugs 2, 3, 6, 7, 9, 13, 14, 15. This brief covers the server side: #3 (AU-T3), #9 (AU-T2), the server part of #14 (AU-S3), and the answering count #6 (AU-L2) needs. The website side is magnozy-fe's sibling iteration of the same name (#6, #7, #13, #15 and the website part of #14). Checked against `main` (`9bd38f8`) before planning: #3, #9 and #14 are still there; #2 (AU-L1) is already fixed by `789b9e7` (magnozy-be PR 114) and is proved, not built.

## What changes

1. **"They send you one of your posts" answers only the account's own posts (#3).** A shared post starts a `shared_post` automation only when the post belongs to the account. A post stored for the account is its own; a post that is not stored is read once from Instagram with the account's own login and is the account's own when Instagram answers the read and names no other owner. A post of another account, or one Instagram does not answer for, starts no `shared_post` automation and goes on to the welcome and the catch-all, as any message no automation took.
2. **An old link or an old starter question no longer uses up the welcome (#9).** A starter question no automation takes goes on as her message with what a message carries: that it is her first message, and that the owner is chatting — so the welcome answers a new person's tap. A bare link or ad open (no message on it) that no automation takes does not count as her first message, so her first typed message gets the welcome. A link or an ad an automation takes counts as today.
3. **The list says whether an automation asks for a follow (#14, server part).** Each row of the automations list carries `summary.has_follow_step`: the follow step is on.
4. **The list's totals say how many automations are answering (#6, server part).** `meta.totals.answering_count` is the account's live automations whose dates, if any, hold now; `live_count` stays as it is.

## Why

Each was seen live twice on the tested build: the owner's thank-you goes to people who share a stranger's post; a new person who first opens an old link never gets any reply; the website cannot tell "nobody followed yet" from "no follow step"; and the shell counts an automation whose dates ended as live.

## Affected screens, entities and routes

- Screens: none on the server.
- Entities: automation (list row, totals), automation run (matching of a shared post, an unmatched tap), contact (her first message time), the Instagram webhook intake (the shared post's ownership, the tap's flags), the Instagram media read.
- Routes: no route is added, removed or renamed. `GET /app/automations` gains `summary.has_follow_step` on each row and `answering_count` in `meta.totals`.

## Rules

- Reuse before create: the stored-post read, the one Instagram post read, `recordContactFirstMessage`, the engine's one fall-through from a tap to a message, `activeWindowHolds`. Improve them in place, never a second one.
- Instagram is asked about a shared post only when the account has a live `shared_post` automation and the post is not stored; never under a row lock or inside the event's transaction.
- Row-level security, the idempotency contract and the database-context rules stay as they are. No new table, column, index or route.
- Never fix a website bug here.

## Acceptance criteria

- [ ] Someone shares one of the account's own posts, stored or not: the `shared_post` automation (any post) answers; the "one post" choice still answers only that post (#3).
- [ ] Someone shares another account's post: no `shared_post` automation answers, and the welcome or the catch-all still can (#3).
- [ ] A new person opens an old link nothing answers, then writes "hi": she gets the welcome, once (#9).
- [ ] A new person taps an old starter question nothing answers: she gets the welcome, once (#9).
- [ ] A live link or starter question still starts its own automation and not the welcome; a link opened with a message still lets that message get the welcome (#9).
- [ ] A list row says `has_follow_step: true` with the follow step on, `false` without it or with it off (#14).
- [ ] `answering_count` leaves out a live automation whose dates have not started or are over; `live_count` is unchanged (#6).
- [ ] Removing one message, or turning off only the opening message, of a live automation leaves every other waiting message on its way; the removed message is never sent (#2, already on `main` — proved by its tests).

## Out of scope

- The website parts of the lane: #6, #7, #13, #15 and the website part of #14.
- Bug 4 (AU-T4, "your next post" can jump to a later post): on the page's Lane 13, not on this session's list.
- Lane 14 (bugs 1, 5, 8, 10, 11, 12) and the page's older optional bugs.
