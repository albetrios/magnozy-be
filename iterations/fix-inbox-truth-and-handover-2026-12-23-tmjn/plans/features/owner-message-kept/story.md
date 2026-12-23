# owner-message-kept

Status: ready
Kind: flow
Depends on: none

## Stories

- As a teammate I want every message the owner sends from the phone in the chat so that I know what the customer was told.

## Rules

- An echo is the reply's only by its id or its words; any other is kept as the Instagram app's message. (`integrations.owner-message-kept`)

## Acceptance criteria

- AC1: A teammate sends a photo, then the owner writes from the Instagram app 20 seconds later: both show, the owner's once, as "Sent from the Instagram app" (bug #1). — intake-files/BRIEF.md:36
- AC2: While Instagram is slow to take a team reply, the owner's message from the phone shows, and the team reply shows once, with no copy from the Instagram app (bug #1). — intake-files/BRIEF.md:37

## Work items

- `integrations.owner-message-kept`
