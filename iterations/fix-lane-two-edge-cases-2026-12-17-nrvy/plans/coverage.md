# Coverage — fix-lane-two-edge-cases-2026-12-17-nrvy

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC1 (#8) | `operations.one-owner-per-transfer` | [team-ownership-once](features/team-ownership-once/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC2 (#23) | `data.mfa-required-is-boolean` | [team-security-strict](features/team-security-strict/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | AC3 (#30) | `operations.webhook-address-once` | [webhook-add-safe](features/webhook-add-safe/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | AC4 (#31) | `notifications.team-rule-followed` | [team-notification-rules](features/team-notification-rules/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | AC5 (#41) | `integrations.gone-comment-not-answered` | [comment-reply-honest](features/comment-reply-honest/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | AC6 (#43) | `operations.name-filled-literally` | [names-as-written](features/names-as-written/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | AC7 (#51) | `operations.specific-post-is-stored` | [specific-post-real](features/specific-post-real/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | AC8 (#19) | `access.email-code-way-once` | [email-code-once](features/email-code-once/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:48](../intake-files/BRIEF.md) | Out of scope: Lanes 1 and 3–6, website bugs #1 #2, data rewrites, #3 #4 #18 | — | — | — | out-of-scope ([D2](decisions.md), [D9](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code at the pointers the test run gave (`main` at `1c7a6a3`); where today's code differs, the row records it in `AS-BUILT.md`. #1's "no limit" line was checked against change-flowdm-no-limits (the account cap was retired, EN1); that bug belongs to magnozy-fe's iteration.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No table, route or permission is added or removed.
