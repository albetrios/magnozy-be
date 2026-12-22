Status: ready
Kind: flow
Depends on: none

# story-reply-picture — fix-lane-twelve-edge-cases-2026-12-22-jhbw

## Stories

- As a team member I want a story reply to show the story she answered so that I know what her message is about.

## Rules

- SR1 ([routes-final § 4](../../routes-final.md)): the story (`reply_to.story.url`) is the message's first attachment, in the story mention's shape, type `story_reply`, copied like her files (`files.story-reply-keeps-story`).

## Acceptance criteria

- AC4: a story reply with `reply_to.story.url` is stored with the story as its attachment, the same shape as a story mention's — intake-files/BRIEF.md:33

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirements: `files.story-reply-keeps-story`.
