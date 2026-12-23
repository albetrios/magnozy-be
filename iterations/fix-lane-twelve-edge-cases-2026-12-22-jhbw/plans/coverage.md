# Coverage — fix-lane-twelve-edge-cases-2026-12-22-jhbw

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | A late echo of a team reply settled `failed` with a maybe-delivered reason confirms that reply: `sent`, Meta's id, no reason; no `instagram_app` message; never handed to the Instagram app (#1) | `integrations.late-echo-confirms-team-reply` | [late-echo-confirms-reply](features/late-echo-confirms-reply/story.md) | AC1 | covered ([D12](decisions.md), [D13](decisions.md), [D14](decisions.md)) |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | An echo that matches no reply of ours is still the account's own Instagram-app message (#1, no regression) | `integrations.late-echo-confirms-team-reply` | [late-echo-confirms-reply](features/late-echo-confirms-reply/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | A message's `reaction` in the page is her newest reaction to it, read from her reaction rows; `null` when none; reaction rows stay as kind `reaction` (#4) | `operations.message-shows-her-reaction` | [reaction-on-message](features/reaction-on-message/story.md) | AC2 | covered ([D15](decisions.md), [D16](decisions.md)) |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | A reaction as the newest message: kind `reaction`, `preview` the emoji (#4) | `operations.reaction-preview-in-list` | [reaction-on-message](features/reaction-on-message/story.md) | AC2 | covered ([D17](decisions.md)) |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | An Instagram-app echo keeps its files and the kind from them, and gets the same after-commit file copy her files get (#6) | `files.instagram-app-message-files` | [instagram-app-files](features/instagram-app-files/story.md) | AC3 | covered ([D18](decisions.md), [D19](decisions.md)) |
| [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | A story reply keeps `reply_to.story.url` as its attachment, in the story mention's attachment shape (#9) | `files.story-reply-keeps-story` | [story-reply-picture](features/story-reply-picture/story.md) | AC4 | covered ([D20](decisions.md)) |
| [intake-files/BRIEF.md:14](../intake-files/BRIEF.md) | Why: each seen on the latest code | every requirement above | — | AC1–AC4 | covered ([D5](decisions.md)) |
| [intake-files/BRIEF.md:18](../intake-files/BRIEF.md) | Screens: none on the server | — | — | — | out-of-scope ([D6](decisions.md)) |
| [intake-files/BRIEF.md:19](../intake-files/BRIEF.md) | Entities: conversation message (settlement, reaction, Instagram-app message, story reply), conversation (preview), webhook intake (owner echo, story reply reader) | every requirement above | — | AC1–AC4 | covered ([db-changes.md](db-changes.md)) |
| [intake-files/BRIEF.md:20](../intake-files/BRIEF.md) | Routes: none added, removed or renamed; the message page, the conversation list, one conversation and the changes poll answer differently; the intake's writes change | every requirement above | — | AC1–AC4 | covered ([route-changes.md](route-changes.md), [worker-changes.md](worker-changes.md)) |
| [intake-files/BRIEF.md:24](../intake-files/BRIEF.md) | Rules: reuse `matchTeamReplyEcho`, the one maybe-delivered list, the one attachment reader, the one file copy job, `newestMessageChange`, `serverNow()` — improved in place | every requirement above | — | AC1–AC4 | covered ([D12](decisions.md), [D16](decisions.md), [D17](decisions.md), [D18](decisions.md), [D19](decisions.md)) |
| [intake-files/BRIEF.md:25](../intake-files/BRIEF.md) | Rules: RLS, idempotency, the split message table and the database-context rules unchanged; no new route | every requirement above | — | AC1–AC4 | covered ([D16](decisions.md)) |
| [intake-files/BRIEF.md:26](../intake-files/BRIEF.md) | Rules: never fix a website bug here | — | — | — | out-of-scope ([D6](decisions.md)) |
| [intake-files/BRIEF.md:30](../intake-files/BRIEF.md) | AC (#1) | `integrations.late-echo-confirms-team-reply` | [late-echo-confirms-reply](features/late-echo-confirms-reply/story.md) | AC1 | covered ([D14](decisions.md) reads "`taken_by` is unchanged" as "never the Instagram app's") |
| [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | AC (#4) | `operations.message-shows-her-reaction`, `operations.reaction-preview-in-list` | [reaction-on-message](features/reaction-on-message/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | AC (#6) | `files.instagram-app-message-files` | [instagram-app-files](features/instagram-app-files/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | AC (#9) | `files.story-reply-keeps-story` | [story-reply-picture](features/story-reply-picture/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | Out of scope: the website parts (#2, #3, #5, #7, #8, #10, the website part of #4) | — | — | — | out-of-scope ([D6](decisions.md)) |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | Out of scope: taking a reaction back (`unreact`) | — | — | — | out-of-scope ([D10](decisions.md)) |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | Out of scope: every other bug of the run | — | — | — | out-of-scope ([D9](decisions.md), [D10](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no `PRD.md` or `schema-routes.md` to reconcile it against. Each bug was read against today's code (`main` at `a891672`) at the pointers the test page gave ([D5](decisions.md)). One brief line needed a reading, recorded as a decision rather than a verdict: "`taken_by` stays as it was" ([BRIEF.md:7](../intake-files/BRIEF.md), [:30](../intake-files/BRIEF.md)) against the accepted-reply change an on-time answer makes (bug #42, `teamReplyChange` — `instagram-conversation-message.service.ts:2451-2481`) — read as "never handed to the Instagram app" ([D14](decisions.md)).

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No table, column, index, policy, route or permission is added or removed; stored values change on existing rows (a confirmed reply's status, the Instagram-app message's files and kind, a story reply's files, a reaction's newest-message preview) — [db-changes.md](db-changes.md).
