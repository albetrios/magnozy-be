Status: ready
Kind: flow
Depends on: none

## Stories
- As an owner I want to add back an account I disconnected so that its automations can answer again.

## Rules
- `reconnected` only when the business still had a live connection (`operations.readd-answers-connected`).

## Acceptance criteria
- AC1 — a login for a revoked business answers `connected`, `is_reconnect: false`, the account free — intake-files/BRIEF.md:49
- AC2 — a login for a live business still answers `reconnected` — intake-files/BRIEF.md:52

## Work items
- `operations.readd-answers-connected`
