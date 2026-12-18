# Background requirements — fix-lane-four-edge-cases-2026-12-17-mmqy

Work that runs without a user. Detail: [worker-changes.md](../worker-changes.md).

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.email-step-keeps-saved-email` | CHANGED | The automation's email step refuses a broken email and records in the comment report the email as it was saved | [email-answer-shape](../features/email-answer-shape/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.email-step-keeps-saved-email` | the report kept the raw answer (" A..B+Tag@Example.COM ") | the report keeps the saved form ("a.b+tag@example.com") | D13 |
