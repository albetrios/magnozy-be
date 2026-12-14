Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want to choose whether my replies pause automations and whether opening messages wait for morning.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- Both switches save with their defaults; hand-over off leaves the automation running; a 23:00 opening message goes out at 08:00 — intake-files/BRIEF.md:153

## Work items
- `data.account-hand-over-switch`, `data.account-quiet-hours-switch`, `background.hand-over-stops-automation`, `background.quiet-hours-hold`
