Status: ready
Kind: flow
Depends on: none

# team-security-strict — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As a team owner, I want "MFA required" to accept only true or false, so a setting the screen shows as on is really enforced.

## Rules

- The decisions of row R2 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC2 (#23): `mfa_required` other than true/false answers 400 naming the field; true/false save

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirement: `data.mfa-required-is-boolean`.
