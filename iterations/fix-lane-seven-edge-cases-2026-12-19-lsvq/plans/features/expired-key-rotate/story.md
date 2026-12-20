Status: ready
Kind: flow
Depends on: R5

# expired-key-rotate — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

A team member rotating an expired key is told to create a new one; the key stays.

## Rules

- AK3 (C3): 409 `api_key_expired`, nothing deleted.

## Acceptance criteria

- AC4: 409 `api_key_expired`; the key still listed

## Work items

- ROUTE R6 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.expired-key-no-rotate`.
