# Coverage — fix-lane-one-edge-cases-2026-12-17-rksc

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | AC1 (#6) | `operations.text-input-refuses-nul` | [text-input-checks](features/text-input-checks/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC2 (#13) | `operations.text-input-refuses-nul` | [text-input-checks](features/text-input-checks/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | AC3 (#17) | `operations.text-input-refuses-nul` | [text-input-checks](features/text-input-checks/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | AC4 (#33) | `operations.text-input-refuses-nul` | [text-input-checks](features/text-input-checks/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC5 (#35) | `operations.text-input-refuses-nul` | [text-input-checks](features/text-input-checks/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC6 (#6 #35) | `quality.no-server-error-for-bad-text` | [text-input-checks](features/text-input-checks/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | AC7 (#7) | `operations.blank-means-invisible-too` | [text-input-checks](features/text-input-checks/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | AC8 (#34) | `operations.reply-reaches-customer-once` | [inbox-reply-once](features/inbox-reply-once/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | AC9 (#42) | `integrations.instagram-acceptance-counts` | [inbox-reply-once](features/inbox-reply-once/story.md) | AC9 | covered |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | AC10 (#11) | `files.confirm-repeatable` | [upload-confirm-delete](features/upload-confirm-delete/story.md) | AC10 | covered |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | AC11 (#29) | `files.delete-removes-object` | [upload-confirm-delete](features/upload-confirm-delete/story.md) | AC11 | covered |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | Out of scope: Lanes 2–6, #3 #4 #18, frontend | — | — | — | out-of-scope ([D2](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code at the pointers the test run gave; where today's code differs, the row records it in `AS-BUILT.md`.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No schema, route or permission is added or removed.
