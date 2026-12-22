# Coverage — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | Replies of one conversation are sent one after the other (bug 12) | `integrations.replies-in-order` | [replies-in-order](features/replies-in-order/story.md) | AC1, AC2, AC3 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | A turned-off API key cannot be rotated (bug 34) | `access.turned-off-key-stays-off` | [turned-off-key-stays-off](features/turned-off-key-stays-off/story.md) | AC4, AC5 | covered |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | The audit log keeps the time and the order of the events (bug 36) | `quality.audit-event-time` | [audit-times-and-order](features/audit-times-and-order/story.md) | AC6, AC7 | covered |
| [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | An old invite link after a new invite says it no longer works (bug 38) | `access.old-invite-after-reinvite` | [old-invite-after-reinvite](features/old-invite-after-reinvite/story.md) | AC8, AC9 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | AC1 | `integrations.replies-in-order` | [replies-in-order](features/replies-in-order/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | AC2 | `integrations.replies-in-order` | [replies-in-order](features/replies-in-order/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | AC3 | `integrations.replies-in-order` | [replies-in-order](features/replies-in-order/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | AC4 | `access.turned-off-key-stays-off` | [turned-off-key-stays-off](features/turned-off-key-stays-off/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC5 | `access.turned-off-key-stays-off` | [turned-off-key-stays-off](features/turned-off-key-stays-off/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | AC6 | `quality.audit-event-time` | [audit-times-and-order](features/audit-times-and-order/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | AC7 | `quality.audit-event-time` | [audit-times-and-order](features/audit-times-and-order/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC8 | `access.old-invite-after-reinvite` | [old-invite-after-reinvite](features/old-invite-after-reinvite/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC9 | `access.old-invite-after-reinvite` | [old-invite-after-reinvite](features/old-invite-after-reinvite/story.md) | AC9 | covered |
| [intake-files/BRIEF.md:24](../intake-files/BRIEF.md) | Rules: the existing lock, answers, resolver; messages through i18next; security rules unchanged; 38 after 36 | every requirement above | — | AC1–AC9 | covered ([D7](decisions.md), [D9](decisions.md), [D13](decisions.md), [D14](decisions.md)) |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | The website parts | — | — | — | out-of-scope ([D6](decisions.md)) |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | Rewriting old audit rows | — | — | — | out-of-scope ([D13](decisions.md)) |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | Other bugs | — | — | — | out-of-scope |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read in today's code (`main` at `009a819`) and reproduced on the running server ([D5](decisions.md)).

## Delta

Initial (Baseline none). No table, column, index, policy, route or permission is added or removed; one SECURITY DEFINER function (`tenancy.resolve_membership_invitation_preview`) is replaced with the same signature.
