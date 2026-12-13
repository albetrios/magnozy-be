# Integrations — feat-launch-ui-api-gaps-2026-12-13-oxfv

Outside systems — Meta, Stripe.

| Id | Kind | Requirement |
| --- | --- | --- |
| `integrations.meta-callback-from-frontend-url` | CHANGED | The Instagram connect sign-in returns to the app at `<app address>/callback/meta`, built from the app address like the Google and Apple sign-ins (B1, D5 — *pending your answer*). |
| `integrations.stripe-invoice-retry` | NEW | Stripe charges the subscription's latest open invoice with the default payment method, once per idempotency key; a 3-D Secure need returns Stripe's hosted invoice page (B7, D21). |
| `integrations.meta-ads-consent` | NEW | Asking for ads access runs Meta sign-in with a separate configuration that adds the ads permission; giving it up returns the permission to Meta and clears it from the connection (B15, D13 — *pending your answer*). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.meta-callback-from-frontend-url` | its own setting, `<app address>/auth/meta/callback` | built from the app address, `/callback/meta`; the setting retires | B1, D5 |
