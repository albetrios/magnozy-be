Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want Instagram connect to return to the app so that I can finish connecting.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- The Meta login URL and the code exchange use `<FRONTEND_URL>/callback/meta` — intake-files/BRIEF.md:139

## Work items
- `integrations.meta-callback-from-frontend-url`
