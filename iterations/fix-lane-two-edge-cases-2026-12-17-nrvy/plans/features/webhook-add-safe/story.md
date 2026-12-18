Status: ready
Kind: flow
Depends on: none

# webhook-add-safe — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As an admin, I want adding an address that already has a live webhook to be refused, so my live webhook keeps its secret and my server keeps trusting its messages.

## Rules

- The decisions of row R3 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC3 (#30): A live webhook's address answers 409, its secret and events unchanged; a deleted one revives

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirement: `operations.webhook-address-once`.
