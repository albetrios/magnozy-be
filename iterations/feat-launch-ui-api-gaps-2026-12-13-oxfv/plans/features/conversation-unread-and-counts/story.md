Status: draft
Kind: screen
Depends on: none

## Stories
- As a team member I want to mark a chat unread and see the Inbox badge for the account I am on.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- Unread shows in the list and the counts — intake-files/BRIEF.md:157
- Counts filter by account — intake-files/BRIEF.md:158

## Work items
- `operations.conversation-mark-unread`, `operations.conversation-counts-account-filter`
