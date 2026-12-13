Status: draft
Kind: screen
Depends on: none

## Stories
- As a channel-account manager I want to allow or remove ads access for a connection.

## Rules
- Same permission and team rule as the neighbouring routes (`access.same-permissions-as-neighbours`); new copy is translation keys (`quality.translation-keys`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- Start with `with_ads` uses the ads configuration; removing ads access clears `ads_read` and `has_ads_access` — intake-files/BRIEF.md:161

## Work items
- `integrations.meta-ads-consent`, `operations.channel-connection-ads-revoke`
