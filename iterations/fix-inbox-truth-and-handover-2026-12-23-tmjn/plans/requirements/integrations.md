# Requirements — integrations

- `integrations.owner-message-kept` (CHANGED, bug #1) — an echo is the reply's only by its id or its words; any other is kept as the Instagram app's message.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.owner-message-kept` | any echo within two minutes of a team file, or while a reply was being sent, was taken for the reply and dropped | an echo is the reply's only by its id or its words; any other is kept as the Instagram app's message | [D6](../decisions.md), [D7](../decisions.md) |
