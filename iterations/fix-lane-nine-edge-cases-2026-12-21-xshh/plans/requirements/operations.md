# Operations requirements — fix-lane-nine-edge-cases-2026-12-21-xshh

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.segment-automation-days` | CHANGED | An "automation ran" rule can say how far back: with `days` (1–365) it matches a run of that automation (any of the account's when none is named) started within `days`; without it, every stored run; `days` with a state other than ran or gave_details is refused (#52, C1) | [engagement-rule-window](../features/engagement-rule-window/story.md) |
| `operations.segment-gave-details` | NEW | A rule can ask "gave details": the contact gave an email or a phone number through that automation (or any), within `days` when given; the same answer in the contacts list, segments, the audience count and broadcasts (#52, C1) | [engagement-rule-window](../features/engagement-rule-window/story.md) |
| `operations.contact-search-drops-at` | CHANGED | The audience search drops one leading `@` after its length check (#57, C2) | [audience-search-at](../features/audience-search-at/story.md) |
| `operations.conversation-search-drops-at` | CHANGED | The inbox search drops one leading `@` after its length check (#65, C2) | [inbox-search-at](../features/inbox-search-at/story.md) |
| `operations.membership-end-releases-conversations` | CHANGED | When a membership ends — removed, leaves, an invitation cancelled, declined or expired, an account deleted — every conversation it holds is released in the same transaction; nothing is released when the ending rolls back (#58, C5) | [ended-membership-releases-chats](../features/ended-membership-releases-chats/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.segment-automation-days` | no `days`; "ran in the last 7 days" matched every stored run | `days` bounds the run's start; refused with the six other states | D9, D10 |
| `operations.contact-search-drops-at` | `@ana_shop` found nobody | finds `ana_shop` | D15 |
| `operations.conversation-search-drops-at` | `@ana` found nobody | finds `ana_shop` | D15 |
| `operations.membership-end-releases-conversations` | the conversations stayed taken by a person who is gone | released (unassigned) in the ending's transaction | D17, D18 |
