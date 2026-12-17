Status: ready
Kind: flow
Depends on: none

# invite-race — fix-lane-six-edge-cases-2026-12-17-piwf

## Stories

A team admin inviting someone who was just invited elsewhere still gets the invite through.

## Rules

- Two invites of one new email at once converge on one user (INV1).
- The same-team clash keeps its existing 409 answer.

## Acceptance criteria

- AC1: Two invites of one new email into two teams at once both answer 200; both teams hold the invite for one user
- AC2: Two invites of one new email into one team at once answer no 500

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `data.one-user-per-email`, `quality.no-server-error-on-invite-race`.
