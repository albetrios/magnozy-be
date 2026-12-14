Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want to create a tag before tagging anyone so that I can prepare my audience labels.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- A new tag returns with 0 contacts and is in the list; a case-only duplicate and an unknown colour are refused — intake-files/BRIEF.md:144

## Work items
- `operations.contact-tag-create`, `operations.contact-tag-list-shows-empty`, `data.contact-tag-name-ignores-case`
