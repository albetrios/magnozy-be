Status: draft
Kind: flow
Depends on: none

## Stories
- As a user signing in I want a page reload during two-factor to keep my challenge.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- The challenge reads back with methods and expiry and still completes; no cookie answers not found — intake-files/BRIEF.md:163

## Work items
- `access.mfa-challenge-cookie`
