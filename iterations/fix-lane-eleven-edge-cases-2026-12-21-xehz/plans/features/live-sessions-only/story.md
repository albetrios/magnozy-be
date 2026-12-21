Status: ready
Kind: flow
Depends on: none

# live-sessions-only — fix-lane-eleven-edge-cases-2026-12-21-xehz

## Stories

- As a person checking my signed-in devices (for example after losing a phone) I want the list to show only devices that are still signed in so that I can trust it.

## Rules

- AS1–AS2: the list reads the refresh's own lifetime rule at the server clock; it revokes nothing (`operations.sessions-list-live-only`).

## Acceptance criteria

- AC3: a session idle longer than the idle limit and one past `expires_at` are left out; one used within the limit is listed — intake-files/BRIEF.md:33

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.sessions-list-live-only`.
