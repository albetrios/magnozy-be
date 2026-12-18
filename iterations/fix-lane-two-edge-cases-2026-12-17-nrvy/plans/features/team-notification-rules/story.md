Status: ready
Kind: flow
Depends on: none

# team-notification-rules — fix-lane-two-edge-cases-2026-12-17-nrvy

## Stories

As a team admin, I want "off by default" and "mandatory" notification rules to change who gets the email, as the settings say.

## Rules

- The decisions of row R4 in [routes-final.md](../../routes-final.md) and [decisions.md](../../decisions.md).

## Acceptance criteria

- AC4 (#31): 'Off by default' stops the email for a person with no choice; 'mandatory' sends to one who opted out; a mute wins

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirement: `notifications.team-rule-followed`.
