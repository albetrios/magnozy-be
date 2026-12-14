Status: ready
Kind: screen
Depends on: meta-business-name

## Stories
- As a team member connecting Instagram I want each offered account to show its name and followers so that I pick the right one.

## Rules
- Same Meta read, two more fields; each unknown when Meta leaves it out (`integrations.meta-assigned-account-details`).
- `account_type` is not served by Meta and stays out (D6).

## Acceptance criteria
- Connect callback accounts carry `name` and `followers_count` — intake-files/BRIEF.md:73

## Work items
- `integrations.meta-assigned-account-details`
- `quality.backward-compatible-responses`
