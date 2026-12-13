Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want to copy a broadcast so that I can resend it without rebuilding it.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- The copy is a draft with no schedule, zero numbers, same account, audience, messages and skip flag, named " (copy)" — intake-files/BRIEF.md:146

## Work items
- `operations.broadcast-duplicate`
