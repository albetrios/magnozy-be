# Access — feat-launch-ui-api-gaps-2026-12-13-oxfv

Which role may see or do what. Design: [`routes-final.md`](../routes-final.md) § 4 of each sub-domain.

| Id | Kind | Requirement |
| --- | --- | --- |
| `access.same-permissions-as-neighbours` | NEW | Every new route needs the same permission as the routes beside it (tags and contacts: the contact permissions; broadcasts: the automation permissions; retry payment: managing subscriptions; ads: managing channel accounts) and is team-only where they are (BRIEF rule). |
| `access.revoke-all-trusted-devices` | NEW | Only the signed-in user revokes their own trusted devices, all at once, after the same strong step-up a single revoke needs (B13, D24). |
| `access.mfa-challenge-cookie` | NEW | The pending two-factor challenge is readable only by the browser that passed the first sign-in step, only on the two-factor routes, and reading it does not use it up (B16, D14). |

## Before → after

none — every requirement here is NEW
