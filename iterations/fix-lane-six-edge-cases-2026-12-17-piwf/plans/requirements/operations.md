# Operations requirements — fix-lane-six-edge-cases-2026-12-17-piwf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.api-key-scope-once` | NEW | An API key's scopes list each scope once; a repeat answers 400 naming `scopes` | [api-key-scopes-once](../features/api-key-scopes-once/story.md) |
| `operations.keyword-warning-names-real-winner` | CHANGED | The keyword-shared warning names the automation the engine really picks, and skips clashes that cannot happen | [keyword-warning-winner](../features/keyword-warning-winner/story.md) |
| `operations.automation-dates-in-order` | CHANGED | An automation's end date must come after its start on every save; a reversed date answers 400 on the end field | [automation-date-order](../features/automation-date-order/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.api-key-scope-once` | repeats were stored | 400 naming `scopes` | D8 |
| `operations.keyword-warning-names-real-winner` | the newest was named the winner | the one set on a target answers there; disjoint targets get no warning | D10 |
| `operations.automation-dates-in-order` | drafts answered 422 with no field | 400 naming the end field, before any write | D12 |
