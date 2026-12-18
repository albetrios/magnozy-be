# Data requirements — fix-lane-four-edge-cases-2026-12-17-mmqy

What is stored. Per-table detail: [db-changes.md](../db-changes.md).

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.email-shape-no-double-dot` | CHANGED | A contact email has no two dots in a row and no dot at either end of its name part | [email-answer-shape](../features/email-answer-shape/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.email-shape-no-double-dot` | "a..b@example.com" passed the email shape and was saved | refused by the application's email check; the database check is unchanged | D13 |
