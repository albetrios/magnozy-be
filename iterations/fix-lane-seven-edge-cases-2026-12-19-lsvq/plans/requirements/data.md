# Data requirements — fix-lane-seven-edge-cases-2026-12-19-lsvq

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.contact-email-real-world` | CHANGED | A contact email is saved only in the real-world shape (labels, ending, lengths, dots); the database check accepts a punycode ending | [contact-email-check](../features/contact-email-check/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.contact-email-real-world` | `qa@-example.com` saved; punycode ending refused by the database | refused; accepted | D8, D9 |
