# Background — feat-launch-ui-api-remainder-2026-12-14-atct

The list of background work is [`worker-changes.md`](../worker-changes.md). Rules every piece follows here:

| Id | Kind | Requirement |
| --- | --- | --- |
| `background.token-check-business-name` | CHANGED | The scheduled Meta token check also refreshes the connection's business name; a refused or empty answer keeps the stored name and never fails the check; repeating it writes the same value (WC-1, [D10](../decisions.md)). |

Segment counts and broadcast sends follow their existing rules (retried, safe to repeat); they only learn the new
condition shapes (WC-2, `operations.segment-any-automation`, `operations.segment-username-condition`).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.token-check-business-name` | the check reads permissions and assigned accounts | it also reads and stores the business name | D5, D10 |
