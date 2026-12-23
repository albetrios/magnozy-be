Status: ready
Kind: flow
Depends on: audit-times-and-order

# old-invite-after-reinvite — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

## Stories

- As a person invited again after leaving I want my first link to say it no longer works so that I use the new one.

## Rules

- An accepted invite whose membership waits for an answer again reads `revoked`, and its accept and decline answer `invitation_revoked` (MI1–MI2) (`access.old-invite-after-reinvite`).

## Acceptance criteria

- AC8: After accept, remove and a new invite, the first link previews as `revoked`, its accept and decline answer `invitation_revoked`, and the new link still previews as `valid` and can be accepted (bug 38). — intake-files/BRIEF.md:39
- AC9: An accepted invite of a person who is still a member previews as `accepted` (bug 38). — intake-files/BRIEF.md:40

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirements: `access.old-invite-after-reinvite`.
