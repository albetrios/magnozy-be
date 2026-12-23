Status: ready
Kind: flow
Depends on: none

# disconnect-ends-broadcasts — fix-broadcasts-tell-the-truth-2026-12-23-pkas

## Stories

- As an owner who disconnects an account I want its broadcasts to stop too so that an old offer never goes out later.

## Rules

- Every unfinished broadcast of the account is cancelled with it (CA1, BT4) (`background.disconnected-broadcasts-end`).

## Acceptance criteria

- AC6: Disconnecting an account, or its business, cancels its scheduled, waiting and sending broadcasts; after the account is added back nobody gets them (bug 19). — intake-files/BRIEF.md:45
- AC7: Every disconnect box says that the unfinished broadcasts are cancelled (bug 19). — intake-files/BRIEF.md:46

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.disconnected-broadcasts-end`.
