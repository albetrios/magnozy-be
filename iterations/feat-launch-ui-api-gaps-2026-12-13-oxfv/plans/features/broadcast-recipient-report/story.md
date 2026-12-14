Status: draft
Kind: screen
Depends on: broadcast-duplicate

## Stories
- As a team member I want to see who got a broadcast, who was skipped and why, and who replied or tapped.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- One row per recipient with the listed fields; filters by status; pages with `after`; newest first, waiting last — intake-files/BRIEF.md:148

## Work items
- `operations.broadcast-recipient-list`, `data.broadcast-recipient-public-id`, `data.broadcast-recipient-tapped`
