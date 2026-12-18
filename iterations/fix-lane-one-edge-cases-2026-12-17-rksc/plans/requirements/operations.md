# Operations requirements — fix-lane-one-edge-cases-2026-12-17-rksc

What users can do.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.text-input-refuses-nul` | NEW | Every free-text input refuses a NUL with a 400 naming the field | [text-input-checks](../features/text-input-checks/story.md) |
| `operations.blank-means-invisible-too` | CHANGED | A required name of only whitespace and invisible characters is refused as empty | [text-input-checks](../features/text-input-checks/story.md) |
| `operations.reply-reaches-customer-once` | CHANGED | A reply resent after a failure reaches the customer once and leaves no retryable copy | [inbox-reply-once](../features/inbox-reply-once/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.blank-means-invisible-too` | only whitespace counted as empty | whitespace and invisible format characters count as empty | D7 |
| `operations.reply-reaches-customer-once` | a resend after a 503 made a second row with its own Retry | one delivery, no second retryable copy | D8 |
