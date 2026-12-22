# Coverage — fix-lane-nine-edge-cases-2026-12-21-xshh

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | What changes 1 (#52, C1) | `operations.segment-automation-days`, `operations.segment-gave-details` | [engagement-rule-window](features/engagement-rule-window/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | What changes 2 (#56, C4) | `data.tag-name-single-space` | [tag-name-one-space](features/tag-name-one-space/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | What changes 3 (#57, C2) | `operations.contact-search-drops-at` | [audience-search-at](features/audience-search-at/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | What changes 4 (#58, C5) | `operations.membership-end-releases-conversations`, `background.release-wakes-held-messages` | [ended-membership-releases-chats](features/ended-membership-releases-chats/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:11](../intake-files/BRIEF.md) | What changes 5 (#64, C3) | `realtime.future-cursor-full-reload` | [future-cursor-reloads](features/future-cursor-reloads/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:12](../intake-files/BRIEF.md) | What changes 6 (#65, C2) | `operations.conversation-search-drops-at` | [inbox-search-at](features/inbox-search-at/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:26](../intake-files/BRIEF.md) | Rule: reuse before create | every requirement (the helper, the tag rule, the port, the wake, the reload answer) | all | AC1–AC6 | covered ([D15](decisions.md)–[D17](decisions.md), [D20](decisions.md)) |
| [intake-files/BRIEF.md:27](../intake-files/BRIEF.md) | Rule: i18n | `operations.segment-automation-days` (the new `days` message) | [engagement-rule-window](features/engagement-rule-window/story.md) | AC1 | covered ([D10](decisions.md)) |
| [intake-files/BRIEF.md:28](../intake-files/BRIEF.md) | Rule: RLS, idempotency, database context untouched | `operations.membership-end-releases-conversations` | [ended-membership-releases-chats](features/ended-membership-releases-chats/story.md) | AC4 | covered ([D17](decisions.md)) |
| [intake-files/BRIEF.md:29](../intake-files/BRIEF.md) | Rule: no data migration | `data.tag-name-single-space`, `operations.membership-end-releases-conversations` | [tag-name-one-space](features/tag-name-one-space/story.md), [ended-membership-releases-chats](features/ended-membership-releases-chats/story.md) | AC2, AC4 | covered ([D13](decisions.md), [D18](decisions.md)) |
| [intake-files/BRIEF.md:30](../intake-files/BRIEF.md) | Rule: the website follows the server | the contract C1–C5 ([routes-final.md](routes-final.md)) | all | AC1–AC6 | covered ([D6](decisions.md)) |
| [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | Out of scope: the website rows of Lane 9 | — | — | — | out-of-scope ([D6](decisions.md), [D8](decisions.md)) |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | Out of scope: a suspended member's holds | — | — | — | out-of-scope ([D19](decisions.md)) |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | Out of scope: rewriting saved data | — | — | — | out-of-scope ([D13](decisions.md), [D18](decisions.md)) |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | Out of scope: other lanes | — | — | — | out-of-scope |

## Reconciliation

The brief is from scratch (Baseline none), so there is no PRD or schema-routes to reconcile against. Each bug was read against today's code (`main` at `d66d0a8`) at the lead's triage pointers ([D7](decisions.md)); where today's code differs from a pointer, the row records it in `AS-BUILT.md`.

## Delta

n/a — initial (Baseline none): everything in the brief is new to this iteration. No table, route or permission is added or removed.
