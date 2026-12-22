# Operations requirements — fix-account-disconnect-readd-2026-12-21-srty

- `operations.readd-answers-connected` — CHANGED. Finishing a Meta login answers `reconnected` (and `is_reconnect: true`) only when the organization still had a live connection of that business; a business whose connection was revoked answers `connected`, so the shared, disconnected accounts show as free to pick.
- `operations.disconnect-pauses-automations` — CHANGED. Disconnecting an account, or a business (all its accounts), pauses each disconnected account's live automations in the same commit; adding the account back never resumes them.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.readd-answers-connected` | any earlier row of the business → `reconnected` | only a live one → `reconnected` | bug 7, D4 |
| `operations.disconnect-pauses-automations` | automations stay live | live automations paused | bug 10, D3, D7 |
