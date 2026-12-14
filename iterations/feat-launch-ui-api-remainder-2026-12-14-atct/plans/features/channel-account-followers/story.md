Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want the connected-accounts list to show follower counts so that I see each account's reach at a glance.

## Rules
- From the stored Instagram extension, no Meta call (`operations.channel-account-list-followers`).

## Acceptance criteria
- Channel-account list rows carry `instagram.followers_count` (number or null) — intake-files/BRIEF.md:70

## Work items
- `operations.channel-account-list-followers`
- `access.same-permissions-as-neighbours`
