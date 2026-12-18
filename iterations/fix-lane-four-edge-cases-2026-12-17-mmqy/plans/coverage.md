# Coverage — fix-lane-four-edge-cases-2026-12-17-mmqy

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC1 (#9) | `access.owner-role-by-transfer-only` | [owner-and-team-lists](features/owner-and-team-lists/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | AC2 (#20) | `operations.notification-rule-save-repeatable` | [owner-and-team-lists](features/owner-and-team-lists/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | AC3 (#24) | `operations.my-teams-own-page-marker` | [owner-and-team-lists](features/owner-and-team-lists/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC4 (#25) | `integrations.webhook-allow-list-first` | [clear-error-messages](features/clear-error-messages/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC5 (#26) | `operations.card-setup-needs-billing-account` | [clear-error-messages](features/clear-error-messages/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | AC6 (#27) | `quality.not-found-reads-as-a-sentence` | [clear-error-messages](features/clear-error-messages/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | AC7 (#44) | `quality.broadcast-errors-say-broadcast` | [clear-error-messages](features/clear-error-messages/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | AC8 (#46) | `data.email-shape-no-double-dot`, `background.email-step-keeps-saved-email` | [email-answer-shape](features/email-answer-shape/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | Out of scope: other lanes, the website (#15, #16 — sibling iteration), #3 #4 #18 | — | — | — | out-of-scope ([D2](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code at the pointers the test run gave (`membership.service.ts` `assertNotOwnerRole` used by invites only; `organization-notification-policy.repository.ts` writing `now()`; `organization.repository.ts` `findAllForUser` parsing any cursor; `webhook-outbound-fetch.util.ts` resolving DNS before the allow list; `subscription.service.ts` `createPaymentMethodSetup` reusing `subscriptionNotMutable`; `errors.json` `resources` missing two names; `broadcast.validator.ts` reusing the automation's message; `contact.validator.ts` `normalizeContactEmail` and `automation-run.service.ts` storing the raw answer). Where the code differs once built, the row records it in `AS-BUILT.md`.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No schema, route or permission is added or removed.
