# Requirements — Integrations

- `integrations.automation-quick-reply-tap` — Meta delivers a quick-reply tap as a message carrying the payload we set; our automation's payload is read as a tap on that automation's button ([D11](../decisions.md)).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.automation-quick-reply-tap` | read as a typed DM | read as a button tap | D11 |
