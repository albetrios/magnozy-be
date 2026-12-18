Status: ready
Kind: flow
Depends on: none

# signed-in-code-errors — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Stories

As a signed-in person typing a 2FA or email-change code, a typo tells me the code did not match and keeps me signed in.

## Rules

- AM1: 400 wrong code, 404 method gone, never 401 ([§ 5](../../routes-final.md)).
- AM2: one try per wrong email-change code.

## Acceptance criteria

- AC8: A wrong 2FA enrol code, a second remove of a 2FA method and a wrong email-change code answer 400 / 404, never 401; one wrong email-change code uses one try (#5)

## Work items

- ROUTE R5 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.signed-in-code-never-signs-out`.
