# Coverage — fix-lane-eleven-edge-cases-2026-12-21-xehz

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | The data export names the role; the status in its own field (#33) | `files.data-export-names-role` | [export-names-role](features/export-names-role/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | An old invite link after the membership ended answers `revoked` (#80) | `access.invite-preview-ended-membership` | [invite-after-leaving](features/invite-after-leaving/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | The sessions list leaves out idle or expired sessions (#83) | `operations.sessions-list-live-only` | [live-sessions-only](features/live-sessions-only/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | The plan refusal names the feature in words (#39, server part) | `quality.plan-refusal-names-feature` | [plan-refusal-in-words](features/plan-refusal-in-words/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:24](../intake-files/BRIEF.md) | Rules: reuse the one invite preview function, the session lifetime rule, `serverNow()`, the role reader, the `errors:automationProblems.*` messages | every requirement above | — | AC1–AC4 | covered ([D10](decisions.md), [D11](decisions.md), [D13](decisions.md), [D15](decisions.md)) |
| [intake-files/BRIEF.md:25](../intake-files/BRIEF.md) | Rules: new or changed messages through i18next keys, en first, then every other server locale | `quality.plan-refusal-names-feature` | [plan-refusal-in-words](features/plan-refusal-in-words/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:26](../intake-files/BRIEF.md) | Rules: RLS, idempotency and database-context rules unchanged | every requirement above | — | AC1–AC4 | covered |
| [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | AC1 (#33) | `files.data-export-names-role` | [export-names-role](features/export-names-role/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | AC2 (#80) | `access.invite-preview-ended-membership` | [invite-after-leaving](features/invite-after-leaving/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | AC3 (#83) | `operations.sessions-list-live-only` | [live-sessions-only](features/live-sessions-only/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | AC4 (#39) | `quality.plan-refusal-names-feature` | [plan-refusal-in-words](features/plan-refusal-in-words/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | Out of scope: the website parts (#23, #81, the website part of #39) | — | — | — | out-of-scope ([D6](decisions.md)) |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | Out of scope: revoking idle sessions in the cleanup worker | — | — | — | out-of-scope ([D14](decisions.md)) |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | Out of scope: other lanes | — | — | — | out-of-scope |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code (`main` at `52610bf`) at the pointers the test page gave ([D5](decisions.md)); where today's code differs from a pointer, the row records it in `AS-BUILT.md`.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No table, column, index, policy, route or permission is added or removed; one SECURITY DEFINER function (`tenancy.resolve_membership_invitation_preview`) is replaced with the same signature.
