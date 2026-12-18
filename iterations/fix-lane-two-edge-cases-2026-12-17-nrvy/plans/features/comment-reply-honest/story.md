Status: ready
Kind: flow
Depends on: none

# comment-reply-honest — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As a team member, I want a reply to a comment the customer already deleted to tell me it is gone, so the comment is not counted as answered.

## Rules

- The decisions of row R5 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC5 (#41): A reply to a comment gone on Instagram answers 404 and marks it deleted, never answered

## Work items

- ROUTE R5 in [KICKOFF.md](../../../KICKOFF.md); requirement: `integrations.gone-comment-not-answered`.
