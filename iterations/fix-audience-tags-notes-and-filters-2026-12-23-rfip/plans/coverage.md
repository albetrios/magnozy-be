# Coverage — fix-audience-tags-notes-and-filters-2026-12-23-rfip

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion. Bugs 7, 8, 13 and 15 are website only ([D11](decisions.md)).

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:5](../intake-files/BRIEF.md) | Bug 7: what changes | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:27](../intake-files/BRIEF.md) | Bug 7: rules | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | Bug 7: acceptance | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:6](../intake-files/BRIEF.md) | Bug 8: what changes | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:28](../intake-files/BRIEF.md) | Bug 8: rules | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | Bug 8: acceptance | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | Bug 9: what changes | `data.one-tag-per-word` | [one-tag-per-word](features/one-tag-per-word/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:29](../intake-files/BRIEF.md) | Bug 9: rules | `data.one-tag-per-word` | [one-tag-per-word](features/one-tag-per-word/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | Bug 9: acceptance | `data.one-tag-per-word` | [one-tag-per-word](features/one-tag-per-word/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | Bug 10: what changes | `operations.sent-a-message` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:30](../intake-files/BRIEF.md) | Bug 10: rules | `operations.sent-a-message` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:43](../intake-files/BRIEF.md) | Bug 10: acceptance | `operations.sent-a-message` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | Bug 11: what changes | `operations.commented-on-post` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | Bug 11: rules | `operations.commented-on-post` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | Bug 11: acceptance | `operations.commented-on-post` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | Bug 12: what changes | `operations.any-source-automation` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | Bug 12: rules | `operations.any-source-automation` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:45](../intake-files/BRIEF.md) | Bug 12: acceptance | `operations.any-source-automation` | [honest-audience-filters](features/honest-audience-filters/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:11](../intake-files/BRIEF.md) | Bug 13: what changes | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | Bug 13: rules | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:46](../intake-files/BRIEF.md) | Bug 13: acceptance | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:12](../intake-files/BRIEF.md) | Bug 14: what changes | `files.whole-tags-in-export` | [whole-tags-in-export](features/whole-tags-in-export/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | Bug 14: rules | `files.whole-tags-in-export` | [whole-tags-in-export](features/whole-tags-in-export/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:47](../intake-files/BRIEF.md) | Bug 14: acceptance | `files.whole-tags-in-export` | [whole-tags-in-export](features/whole-tags-in-export/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:13](../intake-files/BRIEF.md) | Bug 15: what changes | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | Bug 15: rules | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:48](../intake-files/BRIEF.md) | Bug 15: acceptance | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | Rules: nothing outside the nine bugs | every requirement | — | AC1–AC5 | covered |
| [intake-files/BRIEF.md:52](../intake-files/BRIEF.md) | Out of scope | — | — | — | out-of-scope ([D5](decisions.md), [D7](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none). Each bug was read against today's code (`main` at `0cc7824`):

| # | Item | Brief says (file:line) | Code says (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| 1 | One tag per word | [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | `contactTagText` squeezes spaces only (`contact-tag-spelling.util.ts:17`); the catalog compares `lower(name)` (`contact-tag.repository.ts:148`) | brief | R1 |
| 2 | Last direct message | [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | `last_message_within_days` reads the newest event of any kind (`broadcast-segment-condition.repository.ts:447`) | brief | R2 |
| 3 | Comments on one post | [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | the comment logs without `nothing_matched` (`broadcast-segment-condition.repository.ts:427`); no log at all without a live comment automation (`automation-run.service.ts:1758`); every comment is stored in `app.instagram_comments` | brief | R3 |
| 4 | Any source automation | [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | `came_in` · `first_automation` requires an id (`broadcast-segment-condition.dto.ts:105`) | brief | R4 |
| 5 | Whole tags in the file | [intake-files/BRIEF.md:12](../intake-files/BRIEF.md) | items joined bare with the separator (`csv.util.ts:29`) | brief | R5 |

## Delta

n/a — initial (Baseline none).
