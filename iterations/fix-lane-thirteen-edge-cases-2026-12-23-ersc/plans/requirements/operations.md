# Operations — fix-lane-thirteen-edge-cases-2026-12-23-ersc

- `operations.own-shared-post-only` (CHANGED), `operations.welcome-after-unanswered-start` (CHANGED), `operations.list-says-follow-step` (NEW), `operations.answering-count` (NEW), `operations.live-edit-keeps-the-rest` (already on `main`, [D5](../decisions.md))

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.own-shared-post-only` | any shared post is answered as the account's own | only the account's own is | [D8](../decisions.md) |
| `operations.welcome-after-unanswered-start` | an unanswered link or question uses up the welcome | the welcome still comes, once | [D12](../decisions.md), [D13](../decisions.md) |
