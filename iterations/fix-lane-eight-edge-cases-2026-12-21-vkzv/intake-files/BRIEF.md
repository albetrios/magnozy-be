# Brief — Lane 8 of the Round 2 bug run (server side): a paused automation leaves her next DM alone, story replies reach the welcome and the catch-all, every story mention gets its own thank-you, an automation's quick-reply tap is a tap, and every notification link opens the team's page

Source: the "Magnozy QA · Round 2 · New Bugs on Latest Code (19 Dec 2026)" page (https://claude.ai/artifact/BjpmwxrdZz5uVqGpwaqVir), a test run against the latest code. This brief covers the server side of Lane 8: #36 (DMAUTO-2), #41 (DMAUTO-7), #45 (STORY-2), #46 (STORY-3), #47 (STORY-4) and the server part of #30 (INS-1). The website side is magnozy-fe's sibling iteration `fix-lane-eight-edge-cases-2026-12-21-vkzv` (#30 website part, #32, #34, #37, #38, #42, #48); the server owns the contract between them (C1 below).

## What changes

1. **A paused automation leaves her next DM alone (#36).** When a person's run waits on an automation that is paused ("keep follow-ups"), her next typed DM is no longer taken as that run's answer. The waiting run stays as it is (held until the automation is live again), and her DM goes on to the normal matching: a live keyword automation answers it.
2. **Story replies, story mentions and shared posts reach the welcome and the catch-all (#46, #47).** An Instagram story reply, a story mention or a shared post that no story/share automation takes now goes on to "First message" (when it is her first message to the account) and then to "No other automation answered" (the catch-all, with its own once-a-day or every-time rule), exactly as a typed DM does. Her first story reply therefore gets the welcome, and a story reply nothing else took gets the catch-all.
3. **Every story mention and story repost gets its own thank-you (#45).** When Meta's event names no story id (a story mention carries only the picture's URL), the "once per story" key is built from the event's own id, so each new story that tags the shop (or each new repost) gets a thank-you. Two events of the same story are still kept once when a story id is known.
4. **An automation's quick-reply tap is a tap (#41).** A quick reply that an automation sent carries `<aut_…>::<run_…>::<igm_…>`. Her tap on it is read as a tap on that automation's button (as a broadcast's quick reply already is): her run goes on, the tap is counted, and the catch-all never answers it.
5. **Every notification link opens the team's own page (#30, contract C1).** The link stored with each notice (the bell row's `action_url`) and the button of its email point at the website page of the notice's team: `<FRONTEND_URL>/organization/<team slug>/<page>`. The pages: an automation `/automations/<aut_…>`, the automations page `/automations` (health problems, missed comments), a chat `/inbox/<igcv_…>`, a broadcast `/broadcasts/<bc_…>`, the audience `/audience` (new contact details), the connected accounts `/automations#settings/organization/connected-accounts` (reconnect, token, weekly summary) and billing `/automations#settings/organization/billing` (plan changes).

## Why

Each of these was seen on the latest code: a paused automation swallows a DM a live automation should answer, so she gets nothing; a person who first meets the shop through its story never gets the welcome, and a story reply nothing matched gets no answer although the catch-all promises "nobody is left without a reply"; the most loyal fans get a thank-you for their first tag only; a tap on the owner's own quick reply gets "Sorry, I didn't get that" and is not counted; and every notification email button and bell link opens "Page not found".

## Affected screens, entities and routes

- Screens: none on the server. The website reads the new links in its own iteration (the bell click, #32).
- Entities: automation run (waiting-run answer, once key, message matching), Instagram webhook event (the quick-reply read), notification (its `action_url`).
- Routes: no route is added, removed or renamed. Changed answers: `GET /notify/notifications` (and every read of a notification) carries the new `action_url` for notices made from now on; the notification email's button carries the same link.

## Rules

- Reuse before create: `answerWaitingRun` and its loop's skip checks, `chooseMessageAutomation`'s levels, `buildOnceKey`, `readInstagramTapPayload` and the postback reading the broadcast quick reply already shares, `frontendLinkOf` in the notice service and its organization port. Improve them in place, never a second one.
- The engine stays channel-neutral; the once keys keep their names (`once_per_story` stays the ignore reason).
- Row-level security, the idempotency contract and the database-context rules stay as they are; no table or migration.
- A stored link of an older notice is not rewritten (notices are a log); only notices made after this change carry the new link.

## Acceptance criteria

- [ ] With K1 paused ("keep follow-ups") while her run waits on its hello, her DM with K2's keyword starts K2 and she gets K2's message; K1's run is still waiting (#36).
- [ ] A new person's first story reply that no story automation takes gets the live "First message" welcome; a later story reply nothing takes gets the live catch-all (once a day); the same for a story mention and a shared post (#46, #47).
- [ ] Two story mentions with no story id from the same person, on different events, each start the story-mention automation; the same for two story reposts; an event replayed with the same id is kept once (#45).
- [ ] Her tap on an automation's quick reply is a tap: the catch-all does not answer it, the run goes on, and the tap is counted (#41).
- [ ] A notice's `action_url` is `<FRONTEND_URL>/organization/<slug>/<page>` for every notice kind, and the email's button carries the same link (#30).

## Out of scope

- The website parts of Lane 8: #32, #34, #37, #38, #42, #48 and the website part of #30 — magnozy-fe's iteration.
- The bell's per-team list (#31, INS-3) and every other bug of the run (other lanes).
- Rewriting the links of notices stored before this change.
