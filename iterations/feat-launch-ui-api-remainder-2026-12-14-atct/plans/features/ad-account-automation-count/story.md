Status: ready
Kind: screen
Depends on: connect-callback-accounts

## Stories
- As a team member I want each ad account to show how many automations use its ads so that I know which accounts matter.

## Rules
- Counts the organization's not-deleted ad-comment automations whose ad belongs to the account; 0 when none (`operations.ad-account-automation-count`).
- One batched Meta read per page (`integrations.meta-ad-account-of-ad`, `quality.list-without-n-plus-one`).

## Acceptance criteria
- Ad-account rows carry `automations_count` — intake-files/BRIEF.md:71

## Work items
- `operations.ad-account-automation-count`
- `integrations.meta-ad-account-of-ad`
- `quality.list-without-n-plus-one`
