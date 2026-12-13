Status: draft
Kind: screen
Depends on: none

## Stories
- As an invited person I want the email link to open the invite screen and, after accepting, go straight to the workspace.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- The email link is `/invite/<id>?token=<token>` — intake-files/BRIEF.md:141
- The preview carries `organization.slug` — intake-files/BRIEF.md:160

## Work items
- `notifications.invitation-link-path`, `operations.invitation-preview-slug`
