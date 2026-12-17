Status: ready
Kind: flow
Depends on: none

# specific-post-real — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As an automation builder, I want "specific post" to accept only one of my account's posts, so an automation never goes live on a post it can never answer.

## Rules

- The decisions of row R7 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC7 (#51): Go live (and live save) with a specific post not stored for the account answers 409 `target_post_not_found`

## Work items

- ROUTE R7 in [KICKOFF.md](../../../KICKOFF.md); requirement: `operations.specific-post-is-stored`.
