# Operations requirements — fix-lane-twelve-edge-cases-2026-12-22-jhbw

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.message-shows-her-reaction` | CHANGED | In the conversation's message page (and route 166's answer) each message's `reaction` is her newest reaction to it (`{ emoji }`), `null` when none or unsent; her reaction rows stay listed as kind `reaction` with their own emoji | [reaction-on-message](../features/reaction-on-message/story.md) |
| `operations.reaction-preview-in-list` | CHANGED | A reaction as a conversation's newest message keeps kind `reaction` and its `last_message.preview` is the emoji, in every route that answers the conversation object | [reaction-on-message](../features/reaction-on-message/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.message-shows-her-reaction` | `reaction` only on the reaction row itself; the hearted message `null` | the hearted message carries her newest reaction | D15, D16 |
| `operations.reaction-preview-in-list` | `preview: null` for a reaction (the website said "Sent an attachment") | `preview` the emoji (no backfill) | D17 |
