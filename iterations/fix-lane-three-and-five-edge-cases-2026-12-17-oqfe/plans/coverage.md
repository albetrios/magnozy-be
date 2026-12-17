# Coverage — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | AC1 (#22) | `quality.impossible-ids-are-not-found` | [clear-error-answers](features/clear-error-answers/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | AC2 (#14) | `integrations.go-live-content-sendable` | [automation-go-live-and-matching](features/automation-go-live-and-matching/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | AC3 (#49) | `background.keywords-match-emoji-and-accents` | [automation-go-live-and-matching](features/automation-go-live-and-matching/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | AC4 (#50) | `background.keywords-match-emoji-and-accents` | [automation-go-live-and-matching](features/automation-go-live-and-matching/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | AC5 (#40) | `operations.team-reply-empty-message` | [inbox-text-checks](features/inbox-text-checks/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | AC6 (#36) | `data.one-tag-per-spelling` | [contact-tag-spellings](features/contact-tag-spellings/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:47](../intake-files/BRIEF.md) | AC7 (#37) | `operations.tag-remove-ignores-capitals` | [contact-tag-spellings](features/contact-tag-spellings/story.md) | AC7 | covered |
| [intake-files/BRIEF.md:48](../intake-files/BRIEF.md) | AC8 (#5) | `operations.signed-in-code-never-signs-out` | [signed-in-code-errors](features/signed-in-code-errors/story.md) | AC8 | covered |
| [intake-files/BRIEF.md:49](../intake-files/BRIEF.md) | AC9 (#12) | `files.in-use-not-deletable` | [upload-in-use](features/upload-in-use/story.md) | AC9 | covered |
| [intake-files/BRIEF.md:50](../intake-files/BRIEF.md) | AC10 (#48) | `operations.pause-text-matches-behaviour` | [automation-go-live-and-matching](features/automation-go-live-and-matching/story.md) | AC10 | covered |
| [intake-files/BRIEF.md:51](../intake-files/BRIEF.md) | AC11 (#28) | `quality.impossible-ids-are-not-found` | [clear-error-answers](features/clear-error-answers/story.md) | AC11 | covered |
| [intake-files/BRIEF.md:52](../intake-files/BRIEF.md) | AC12 (#38) | `operations.tag-name-length-refused` | [contact-tag-spellings](features/contact-tag-spellings/story.md) | AC12 | covered |
| [intake-files/BRIEF.md:53](../intake-files/BRIEF.md) | AC13 (#39) | `operations.invisible-text-is-blank` | [inbox-text-checks](features/inbox-text-checks/story.md) | AC13 | covered |
| [intake-files/BRIEF.md:54](../intake-files/BRIEF.md) | AC14 (#52) | `integrations.go-live-content-sendable` | [automation-go-live-and-matching](features/automation-go-live-and-matching/story.md) | AC14 | covered |
| [intake-files/BRIEF.md:58](../intake-files/BRIEF.md) | Out of scope: Lanes 1, 2, 4, 6 (#53 shares a file) | — | — | — | out-of-scope ([D2](decisions.md)) |
| [intake-files/BRIEF.md:59](../intake-files/BRIEF.md) | Out of scope: the website changes | — | — | — | out-of-scope (magnozy-fe sibling) |
| [intake-files/BRIEF.md:60](../intake-files/BRIEF.md) | Out of scope: #3 #4 #18 | — | — | — | out-of-scope (owner) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code (`main` + Lane 1) at the pointers the test run gave; where today's code differs, the row records it in `AS-BUILT.md`. Lane 1 already made the saved reply's text use `isBlankText`, so #39's saved-reply part is checked and pinned by a test rather than changed.

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No schema, route or permission is added or removed.
