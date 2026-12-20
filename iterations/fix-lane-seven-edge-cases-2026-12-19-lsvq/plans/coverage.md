# Coverage — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | AC1 (#15) | `background.opt-out-before-stop-holds` | [opt-out-holds](features/opt-out-holds/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC2 (#16) | `background.missed-comments-include-unlogged` | [missed-comments-answered](features/missed-comments-answered/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | AC3 (#19) | `background.recheck-counts-once` | [recheck-counts-once](features/recheck-counts-once/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | AC4 (#22) | `operations.expired-key-no-rotate` | [expired-key-rotate](features/expired-key-rotate/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC5 (#27) | `access.step-up-names-working-factor` | [step-up-reason](features/step-up-reason/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC6 (#29) | `access.api-key-can-manage` | [api-key-can-manage](features/api-key-can-manage/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | AC7 (#28) | `access.security-policy-owner-only`, `access.mfa-rule-no-lockout` | [team-mfa-rule](features/team-mfa-rule/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | AC8 (Round 1 #46) | `data.contact-email-real-world` | [contact-email-check](features/contact-email-check/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | Out of scope: the website parts | — | — | — | out-of-scope ([D6](decisions.md)) |
| [intake-files/BRIEF.md:47](../intake-files/BRIEF.md) | Out of scope: the sign-up / invite email rule | — | — | — | out-of-scope ([D10](decisions.md)) |
| [intake-files/BRIEF.md:48](../intake-files/BRIEF.md) | Out of scope: other lanes | — | — | — | out-of-scope |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code (`main` at `ba0c4f4`) at the pointers the test pages gave ([D7](decisions.md)); where today's code differs from a pointer, the row records it in `AS-BUILT.md`.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No table, route or permission is added or removed; one database check is widened (`chk_contacts_email`).
