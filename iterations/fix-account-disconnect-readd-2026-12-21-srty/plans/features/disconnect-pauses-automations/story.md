Status: ready
Kind: flow
Depends on: none

## Stories
- As an owner I want a disconnected account's automations paused so that nobody gets a DM before I resume them.

## Rules
- Account and business disconnect pause the live automations, in the same commit (`operations.disconnect-pauses-automations`).
- Only live automations change (`data.only-live-automations-change`); the route text says so (`quality.route-docs-match`).

## Acceptance criteria
- AC3 — disconnect pauses only the account's live automations — intake-files/BRIEF.md:53
- AC4 — after re-add the automation stays paused; a matching comment starts no run — intake-files/BRIEF.md:56
- AC5 — the route descriptions no longer say they stay live — intake-files/BRIEF.md:58

## Work items
- `operations.disconnect-pauses-automations`, `data.only-live-automations-change`, `quality.route-docs-match`
