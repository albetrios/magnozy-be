# Quality — feat-launch-ui-api-gaps-2026-12-13-oxfv

Audit, privacy, retention, limits, idempotency.

| Id | Kind | Requirement |
| --- | --- | --- |
| `quality.idempotency-on-creating-writes` | NEW | Each new write that creates or charges (tag create, broadcast copy, payment retry, bulk-delete restore) takes the idempotency key like its neighbours; the retry forwards it to Stripe (BRIEF rule). |
| `quality.backward-compatible-responses` | NEW | Existing responses only gain fields; every new query or body field on an existing route is optional (BRIEF rule). |
| `quality.translation-keys` | NEW | Every new user-facing message is a translation key, English first (BRIEF rule). |

## Before → after

none — every requirement here is NEW
