# Operations — feat-launch-ui-api-gaps-2026-12-13-oxfv

What users can do. Proposed routes: [`route-changes.md`](../route-changes.md).

| Id | Kind | Requirement |
| --- | --- | --- |
| `operations.contact-tag-create` | NEW | A team member creates a contact tag on an Instagram account with a name and a colour; it comes back with no contacts (B4). |
| `operations.contact-tag-list-shows-empty` | CHANGED | The tag list shows every tag of the account, also those with no contacts (B4, D8 — *pending your answer*). |
| `operations.broadcast-duplicate` | NEW | A team member copies a broadcast into a new draft, optionally naming it (B5, D19). |
| `operations.broadcast-recipient-list` | NEW | A team member lists a broadcast's recipients with their outcome, filtered by outcome, newest first, waiting last, page by page (B6, D20). |
| `operations.subscription-retry-payment` | NEW | A billing manager retries the open past-due invoice of a past-due or unpaid subscription and learns whether it was paid, failed or needs the card holder's confirmation (B7, D21). |
| `operations.conversation-mark-unread` | NEW | A team member marks a conversation unread; the list and the counts show it unread (B11, D23). |
| `operations.conversation-counts-account-filter` | CHANGED | The conversation counts can be asked for one Instagram account (B12). |
| `operations.invitation-preview-slug` | CHANGED | The invitation preview names the workspace's slug, none for a personal workspace (B14). |
| `operations.channel-connection-ads-revoke` | NEW | A channel-account manager gives up ads access on a connection (B15, D13 — *pending your answer*). |
| `operations.bulk-delete-restore` | NEW | A team member undoes a contact bulk delete within its grace (B17, D12). |
| `operations.automation-suggestions` | NEW | A team member sees the trigger types no live automation uses on an account (B19, D25). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.contact-tag-list-shows-empty` | only tags with at least one contact | every tag of the account | B4, D8 |
| `operations.conversation-counts-account-filter` | always the whole workspace | the whole workspace, or one account when asked | B12 |
| `operations.invitation-preview-slug` | workspace name and logo colour | plus its slug | B14 |
