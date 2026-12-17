# Coverage — fix-lane-six-edge-cases-2026-12-17-piwf

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | AC1 (#10) | `data.one-user-per-email` | [invite-race](features/invite-race/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | AC2 (#10) | `quality.no-server-error-on-invite-race` | [invite-race](features/invite-race/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | AC3 (#21) | `operations.api-key-scope-once` | [api-key-scopes-once](features/api-key-scopes-once/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC4 (#32) | `quality.messages-show-values-as-written` | [messages-as-written](features/messages-as-written/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | AC5 (#32) | `quality.messages-show-values-as-written` | [messages-as-written](features/messages-as-written/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | AC6 (#45) | `operations.keyword-warning-names-real-winner` | [keyword-warning-winner](features/keyword-warning-winner/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC7 (#45) | `operations.keyword-warning-names-real-winner` | [keyword-warning-winner](features/keyword-warning-winner/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC8 (#45) | `operations.keyword-warning-names-real-winner` | [keyword-warning-winner](features/keyword-warning-winner/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | AC9 (#47) | `background.follow-ask-capped` | [follow-ask-limit](features/follow-ask-limit/story.md) | AC9 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | AC10 (#53) | `operations.automation-dates-in-order` | [automation-date-order](features/automation-date-order/story.md) | AC10 | covered |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | Out of scope: Lanes 1–5, #3 #4 #18, frontend | — | — | — | out-of-scope ([D2](decisions.md), [D6](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code (`main` at `1c7a6a3`) at the pointers the test run gave; where today's code differs, the row records it in `AS-BUILT.md`.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No schema, route or permission is added or removed.
