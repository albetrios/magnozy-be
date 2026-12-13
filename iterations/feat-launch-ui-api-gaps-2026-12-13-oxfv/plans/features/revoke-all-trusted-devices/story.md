Status: draft
Kind: screen
Depends on: none

## Stories
- As a user I want to revoke every trusted device at once.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- No trusted device remains; the step-up is required — intake-files/BRIEF.md:159

## Work items
- `access.revoke-all-trusted-devices`
