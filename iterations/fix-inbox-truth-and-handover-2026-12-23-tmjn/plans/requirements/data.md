# Requirements — data

Diagrams: [db-changes.md](../db-changes.md).

- `data.list-follows-changes` (CHANGED, bug #2) — the list line follows its newest message: removed, or the new words.
- `data.button-text-kept` (CHANGED, bug #6) — its text is saved with it.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.list-follows-changes` | the list line kept the words of an unsent or edited message | the list line follows its newest message: removed, or the new words | [D8](../decisions.md), [D9](../decisions.md), [D10](../decisions.md) |
| `data.button-text-kept` | a message with link buttons was saved without its text | its text is saved with it | [D16](../decisions.md) |
