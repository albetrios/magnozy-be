# Quality requirements — fix-lane-four-edge-cases-2026-12-17-mmqy

How the product reads and behaves.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.not-found-reads-as-a-sentence` | CHANGED | Every not-found answer names its resource in words, in every locale | [clear-error-messages](../features/clear-error-messages/story.md) |
| `quality.broadcast-errors-say-broadcast` | CHANGED | A broadcast's content error names a broadcast, not an automation | [clear-error-messages](../features/clear-error-messages/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.not-found-reads-as-a-sentence` | "resources.Tracked link not found", "resources.Contact tag not found" | "Tracked link not found", "Contact tag not found"; a test guards every name | D11 |
| `quality.broadcast-errors-say-broadcast` | "This automation cannot be saved — fix the problems listed." | "This broadcast cannot be saved — fix the problems listed." | D12 |
