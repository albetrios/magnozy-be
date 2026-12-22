# Worker changes — fix-lane-twelve-edge-cases-2026-12-22-jhbw

Iteration `fix-lane-twelve-edge-cases-2026-12-22-jhbw` · MODE initial · Intake hash `c5237d8455bf` · 2026-12-22

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

No piece of background work is added or removed, and none changes when it runs, how it retries or who is told. The inbox upkeep (settling a reply left `sending`, re-adding a lost file copy of her messages) is unchanged ([D19](decisions.md)).

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | take in an echo of the account's own message (the webhook intake) | when Meta's echo of a message the account sent arrives, as today | a team reply of the conversation (C1); the Instagram-app message, its files and kind (C3); the conversation | as today: the event's unit rolls back and the event is retried; a repeat changes nothing (once per Meta id; a confirmed reply is no longer `failed`) | nobody | `integrations.late-echo-confirms-team-reply`, `files.instagram-app-message-files` | [BRIEF.md:7](../intake-files/BRIEF.md), [:9](../intake-files/BRIEF.md) | R1 (C1): the webhook intake's `takeInOwnerEcho` → `recordInstagramAppMessage` → `matchTeamReplyEcho` (given the echo's text) — [AS-BUILT R1](../AS-BUILT.md) (`d9c4f0a`), its candidate order and the caption's `text_not_sent` clear at the pre-merge review ([D34](decisions.md), [D35](decisions.md)); R3 (C3): the echo read by `readInstagramWebhookEchoMessage` (text, files, kind), stored on the `instagram_app` row — [AS-BUILT R3](../AS-BUILT.md) |
| WC-2 | CHANGED | take in her message (the webhook intake) | when her message, story reply or reaction arrives, as today | a story reply's files (C4); a reaction's newest-message preview (C2) | as today (retried; once per Meta id) | nobody | `files.story-reply-keeps-story`, `operations.reaction-preview-in-list` | [BRIEF.md:8](../intake-files/BRIEF.md), [:10](../intake-files/BRIEF.md) | R2 (C2): `recordInboundMessage` → `newestMessageChange` with the reaction's emoji — [AS-BUILT R2](../AS-BUILT.md); R4 (C4): `readInstagramWebhookConversationMessage` → `readRepliedStory`, the story first — [AS-BUILT R4](../AS-BUILT.md) |
| WC-3 | CHANGED | copy a message's files from Meta's links into our storage | after the intake's commit, as today — now also for an Instagram-app message's files (C3) and a story reply's story (C4) | the message's files and the upload rows | as today: retried; an expired or refused link leaves that file on Meta's link; a repeat never links a file twice | nobody | `files.instagram-app-message-files`, `files.story-reply-keeps-story` | [BRIEF.md:9](../intake-files/BRIEF.md), [:10](../intake-files/BRIEF.md) | R3 (C3): `inbound-file-copy` on `instagram-tasks`, enqueued by `runAfterCommitSteps` from the owner echo's `fileCopy` (`takeInOwnerEcho` → `recordInstagramAppMessage` → `isCopyPending`, the copy job's own check — R3 review) — [AS-BUILT R3](../AS-BUILT.md) (`9cac87e`); R4 (C4): a story reply's story copied by the same after-commit job her files use — [AS-BUILT R4](../AS-BUILT.md) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | take in an echo of the account's own message | a late echo of our failed reply | matched only a reply still `sending`; a late one became an `instagram_app` message and the Instagram app took the conversation (automations held for up to a day) | also matches a reply `failed` with a maybe-delivered reason that the echo looks like: the reply `sent`, the accepted-reply change once, no copy, no Instagram-app take | [D12](decisions.md)–[D14](decisions.md) |
| WC-1 | same | an echo the owner sent from the Instagram app | stored as `text` with its text only | stored with its files and the kind from them; its files queued for the copy after the commit | [D18](decisions.md), [D19](decisions.md) |
| WC-2 | take in her message | a story reply | kept her text only | keeps the story she answered as its first file | [D20](decisions.md) |
| WC-2 | same | her reaction as the newest message | newest-message preview `null` | newest-message preview the emoji | [D17](decisions.md) |
| WC-3 | copy a message's files | which messages | her messages only (the intake asked only for hers) | also an Instagram-app message; a story reply's story is hers and is copied like her files | [D19](decisions.md), [D20](decisions.md) |
