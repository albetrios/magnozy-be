Status: draft
Kind: screen
Depends on: none

## Stories
- As a new user I want to pick the goal the onboarding screen shows so that my answer is saved.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- `goal` takes comments, email, sell, support or null; old values are mapped — intake-files/BRIEF.md:142

## Work items
- `data.user-goal-values`
