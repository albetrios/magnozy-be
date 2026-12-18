Status: ready
Kind: flow
Depends on: none

# inbox-reply-once — fix-lane-one-edge-cases-2026-12-17-rksc

## Stories

As a customer, I get each reply once; as a team, I see a chat as answered only when the reply really went out.

## Rules

- A resend after a failed send leaves no second retryable copy (CM1).
- State, assignment, response time and analytics move only when Instagram accepts (CM2, CM3).

## Acceptance criteria

- AC8: After an Instagram failure, a resend reaches the customer once and leaves no retryable copy
- AC9: A failed reply leaves state, assignment, response time and analytics unchanged

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.reply-reaches-customer-once`, `integrations.instagram-acceptance-counts`.
