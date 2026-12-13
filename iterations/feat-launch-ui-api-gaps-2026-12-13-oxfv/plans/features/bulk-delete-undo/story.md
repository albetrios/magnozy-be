Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want to undo a bulk delete right after doing it.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- A restore inside 10 seconds keeps every contact; a late restore is a conflict — intake-files/BRIEF.md:165

## Work items
- `background.bulk-delete-grace`, `operations.bulk-delete-restore`, `data.contact-bulk-deletion-public-id`
