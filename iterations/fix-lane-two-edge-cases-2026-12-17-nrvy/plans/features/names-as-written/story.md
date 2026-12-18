Status: ready
Kind: flow
Depends on: none

# names-as-written — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As a business, I want a customer's name put into my message exactly as written, so nobody can change my message by choosing a strange name.

## Rules

- The decisions of row R6 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC6 (#43): A name like `$'$'$'` is sent as written by saved replies, automations and broadcasts

## Work items

- ROUTE R6 in [KICKOFF.md](../../../KICKOFF.md); requirement: `operations.name-filled-literally`.
