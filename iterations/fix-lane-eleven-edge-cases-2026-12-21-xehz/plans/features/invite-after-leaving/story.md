Status: ready
Kind: flow
Depends on: none

# invite-after-leaving — fix-lane-eleven-edge-cases-2026-12-21-xehz

## Stories

- As a person who left a team (or was removed) I want the old invite email's link to say the membership ended so that I am not sent to a workspace I can no longer open.

## Rules

- MI1: an ended membership answers `revoked`, accepted or not; `accepted` only while the membership is there (`access.invite-preview-ended-membership`).

## Acceptance criteria

- AC2: an accepted invitation whose membership was left or removed → `revoked`; one whose membership is still there → `accepted` — intake-files/BRIEF.md:32

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `access.invite-preview-ended-membership`.
