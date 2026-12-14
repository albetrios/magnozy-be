# Operations — feat-launch-ui-api-remainder-2026-12-14-atct

| Id | Kind | Requirement |
| --- | --- | --- |
| `operations.channel-account-list-followers` | CHANGED | The connected-accounts list shows each Instagram account's follower count (or unknown) (BRIEF item 1). |
| `operations.ad-account-automation-count` | CHANGED | Each ad account in the list shows how many of the organization's ad-comment automations use one of its ads; 0 when none (BRIEF item 2, [D9](../decisions.md)). |
| `operations.segment-any-automation` | CHANGED | An "automation" audience condition may leave the automation out, meaning any automation of the account ([D13](../decisions.md)). |
| `operations.segment-username-condition` | NEW | An audience condition can match a contact's handle — contains or is, any case ([D14](../decisions.md)). |
| `operations.contact-list-username-filter` | NEW | The contacts list can be filtered by handle (contains) ([D14](../decisions.md)). |
| `operations.contact-list-any-automation-filter` | NEW | The contacts list can be filtered to contacts who were, or were never, in any automation ([D12](../decisions.md)). |
| `operations.automation-list-summary` | CHANGED | Each automation in the list shows its keywords, its first message, that message's first button and how many messages it sends ([D15](../decisions.md)). |
| `operations.onboarding-checklist` | NEW | A member sees four getting-started facts for the organization: an account connected, an automation live once, a first Inbox reply, a first broadcast sent ([D16](../decisions.md)). |
| `operations.ai-suggestions` | NEW | In the automation builder, a member can ask for written suggestions for keywords, replies, the hello, the follow ask, a message or tags ([D4](../decisions.md), [D17](../decisions.md)). |
| `operations.ai-broadcast-message` | NEW | In the broadcast editor, a member can ask for a written message text ([D4](../decisions.md), [D17](../decisions.md)). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.channel-account-list-followers` | followers only on the account's detail | also on each list row | BRIEF item 1 |
| `operations.ad-account-automation-count` | ad accounts listed with id, name, status | also the automation count | BRIEF item 2, D9 |
| `operations.segment-any-automation` | the automation condition names one automation | one, or any | D13 |
| `operations.automation-list-summary` | rows carry name, status, counts, health | also the summary | D15 |
