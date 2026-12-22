Status: ready
Kind: flow
Depends on: none

# turned-off-key-stays-off — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

## Stories

- As an owner who turned an API key off I want nobody to bring it back by rotating it so that off means off.

## Rules

- Rotating a turned-off key is refused and changes nothing; turning it on is the one way back (AK1) (`access.turned-off-key-stays-off`).

## Acceptance criteria

- AC4: Rotating a turned-off key answers `409` with the reason `api_key_revoked`; the key is still there, still turned off, and no new key exists (bug 34). — intake-files/BRIEF.md:35
- AC5: Rotating a live key, and turning a key on and then rotating it, still answer `200` (bug 34). — intake-files/BRIEF.md:36

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `access.turned-off-key-stays-off`.
