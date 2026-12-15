Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want to see which Meta business an Instagram connection belongs to so that I can tell connections apart.

## Rules
- The name is Meta's, as last read; unknown until read (`data.channel-connection-business-name`).
- Read at connect and refreshed by the token check; a refusal never fails either (`integrations.meta-business-name-read`, `background.token-check-business-name`).
- Same permissions as today (`access.same-permissions-as-neighbours`); responses only gain fields (`quality.backward-compatible-responses`).

## Acceptance criteria
- Channel connections and the connect callback carry `business_name` (null until known) — intake-files/BRIEF.md:72

## Work items
- `data.channel-connection-business-name`
- `integrations.meta-business-name-read`
- `background.token-check-business-name`
- `access.organization-from-token`
