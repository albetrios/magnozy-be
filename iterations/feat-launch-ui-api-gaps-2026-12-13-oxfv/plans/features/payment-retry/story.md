Status: draft
Kind: screen
Depends on: none

## Stories
- As a billing manager I want to retry a failed payment so that my workspace stays active.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- paid / failed with message / requires_action with URL; an active subscription is refused — intake-files/BRIEF.md:150

## Work items
- `operations.subscription-retry-payment`, `integrations.stripe-invoice-retry`
