Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want each automation row to show followers gained and messages sent.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- Rows carry both counts and they grow with a follow flip and a sent DM — intake-files/BRIEF.md:156

## Work items
- `data.automation-follower-count`, `data.automation-message-count`
