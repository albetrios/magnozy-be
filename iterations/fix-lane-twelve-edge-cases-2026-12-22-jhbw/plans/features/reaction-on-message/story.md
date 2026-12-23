Status: ready
Kind: flow
Depends on: none

# reaction-on-message — fix-lane-twelve-edge-cases-2026-12-22-jhbw

## Stories

- As a team member reading a conversation I want her heart to show on the message she hearted so that I see what she reacted to.
- As a team member scanning the inbox I want a conversation whose newest message is her reaction to say which emoji so that the list does not read "Sent an attachment".

## Rules

- RE1–RE3 ([routes-final § 2](../../routes-final.md)): a message's `reaction` is her newest reaction to it, `null` when none or unsent; reaction rows stay listed as kind `reaction` (`operations.message-shows-her-reaction`).
- RE4: a reaction as the newest message keeps kind `reaction`, `preview` the emoji (`operations.reaction-preview-in-list`).

## Acceptance criteria

- AC2: after she hearts our message, the message page shows that message with `reaction: { "emoji": "❤️" }`; the conversation's `last_message` is kind `reaction` with preview `❤️` — intake-files/BRIEF.md:31

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.message-shows-her-reaction`, `operations.reaction-preview-in-list`.
