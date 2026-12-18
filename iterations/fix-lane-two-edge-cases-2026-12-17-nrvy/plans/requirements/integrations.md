# Integrations requirements — fix-lane-two-edge-cases-2026-12-17-nrvy

Third-party behaviour.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `integrations.gone-comment-not-answered` | CHANGED | Instagram's 'gone' answer to a reply is a 404 and marks the comment deleted | [comment-reply-honest](../features/comment-reply-honest/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.gone-comment-not-answered` | saved as answered by the team | 404, comment marked deleted | [D14](../decisions.md) |
