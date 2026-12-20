Status: ready
Kind: flow
Depends on: R6

# api-key-can-manage — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

An Admin sees which keys they may rotate or revoke, and a clear message for one they may not.

## Rules

- AK1–AK2 (C2): `can_manage` on every key; 403 `api_key_creator_outranks_caller`.

## Acceptance criteria

- AC6: `can_manage` false on the Owner's key for an Admin; the refusal's reason and message

## Work items

- ROUTE R7 in [KICKOFF.md](../../../KICKOFF.md); requirements: `access.api-key-can-manage`.
