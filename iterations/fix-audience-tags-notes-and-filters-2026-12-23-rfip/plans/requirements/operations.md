# Operations requirements — fix-audience-tags-notes-and-filters-2026-12-23-rfip

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.sent-a-message` | CHANGED | A filter can ask for the last direct message apart from any other event | [honest-audience-filters](../features/honest-audience-filters/story.md) |
| `operations.commented-on-post` | CHANGED | "Commented" on one post holds everyone who commented on it | [honest-audience-filters](../features/honest-audience-filters/story.md) |
| `operations.any-source-automation` | CHANGED | A filter can ask for people who came in through any automation | [honest-audience-filters](../features/honest-audience-filters/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.sent-a-message` | a comment counted as a message | only a DM, story reply or tap counts | D6, D7 |
| `operations.commented-on-post` | only comments an automation answered | every comment | D8 |
| `operations.any-source-automation` | not askable | askable, and savable as a group | D9 |
