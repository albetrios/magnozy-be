# Brief — Round 3 bugs 25, 28, 29 (server side): a stopped automation says so, says why, and one person never stops it

Source: the "Magnozy QA · Round 3 · New Bugs on Latest Code (22 Dec 2026)" page (https://claude.ai/artifact/LMdKDznpbMUZNWhQjJL7fq), a test run against the latest code. This brief covers #28 (BOARD-5) and the server parts of #25 (BOARD-7) and #29 (BOARD-6). The website side is magnozy-fe's sibling iteration of the same name (#25 and #29 website parts, #26, #27, #30, #31, #32, #33; #24 is checked there); the server owns the contract between them (C1 below).

## What changes

1. **People who cannot get messages never stop an automation (#28).** A run whose message ended because of the person (their messages are closed, they blocked the account, they opted out, their chat window closed, …) no longer counts toward "stopped delivering", and it takes at least three runs that reached nobody before an automation is called stopped.
2. **An automation stopped by refused texts reads as stopped everywhere (#25, C1).** Its health is `stopped` with the refusal as the reason from the moment it is stopped, in the list, in the one-automation reads, in the health filter and in the totals; the number of live automations leaves stopped ones out. It opens no second "messages failing" problem beside its own notice.
3. **A delivery problem says why (#29, C1).** Its detail carries the reasons its messages did not go out, the most frequent first. The bell notice of one automation's problem opens that automation and no longer names a "health page" that does not exist.

## Why

One commenter with closed messages turns a healthy automation red and tells the owner that nobody gets a reply; an automation Instagram's refusals really did stop keeps a green "Live" pill; and "Open it to see why" leads to a page that never says why.

## Affected screens, entities and routes

- Screens: none on the server.
- Entities: automation (its health as read), health problem (its detail), notification (copy and link).
- Routes: none added, removed or renamed. Values change on the automation list and detail, the automation health, the health problem list.

## Rules

- Reuse before create: the health evaluation and its facts, the automation serializer, the notice with its link, the stop that clears itself when the text is edited.
- Nothing here calls Instagram. Row-level security, the idempotency contract and the lock order stay; no table, column or migration.
- C1: `health` of a live automation with an automatic stop is `stopped`, its reason the stop's; `meta.totals.live_count` counts live automations that are not stopped; a delivery problem's `detail.reasons` is a list of `{ reason, count }`, most frequent first, empty when nothing has ended yet.

## Acceptance criteria

- [ ] AC1: one person who cannot get messages (closed, blocked) leaves the automation healthy, with no problem and no notice; three runs that really reached nobody still stop it; an automation already marked stopped by one such person turns healthy at the next check (#28).
- [ ] AC2: an automation stopped by refused texts reads `stopped` at once in the list, the detail, the health filter and the totals, is left out of the live count, and opens no "messages failing" problem; editing the text turns it live and healthy again (#25).
- [ ] AC3: a delivery problem carries its reasons with counts; its notice opens the automation, in English and Spanish, and names no health page (#29).

## Out of scope

- The website parts — magnozy-fe's iteration. Every other bug on the page.
- A count of people who could not get a message on the list row: a new number, not a repair.
