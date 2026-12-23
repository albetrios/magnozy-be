Status: ready
Kind: flow
Depends on: none

# no-hidden-hello — fix-partly-fixed-bugs-2026-12-22-gsei

## Stories

- As a customer who starts an owner's link, conversation-starter or story automation I want to get the owner's own message, not a "Say hello" nobody wrote.

## Rules

- AR1: a link, conversation-starter or story automation sends no hello, whatever is stored; other starts unchanged; no row changes (`background.no-hidden-hello`).

## Acceptance criteria

- AC2: a link (and a story, a starter) automation with a stored hello on starts with its first list message; a comment automation still sends its hello — intake-files/BRIEF.md:34
- AC3: the reach is reported — intake-files/BRIEF.md:35

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.no-hidden-hello`.
