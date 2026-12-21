# Coverage — fix-tag-inner-spaces-2026-12-21-givx

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion.

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | server tag-name rule on every typed route | `operations.tag-name-squeezes-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC1, AC2 | covered |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | automation tag step stores the squeezed name | `background.automation-tag-step-squeezes` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | website tidy-up | frontend iteration (same folder in magnozy-fe) | — | AC5 | covered |
| [intake-files/BRIEF.md:22](../intake-files/BRIEF.md) | order of the steps | `operations.tag-name-squeezes-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:23](../intake-files/BRIEF.md) | length counts the squeezed name | `operations.tag-name-squeezes-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:24](../intake-files/BRIEF.md) | case handling unchanged | `operations.tag-name-squeezes-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:25](../intake-files/BRIEF.md) | new names only | `data.saved-tags-kept` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:26](../intake-files/BRIEF.md) | one tag per contact regardless of inner spaces | `operations.contact-tag-compare-ignores-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:27](../intake-files/BRIEF.md) | no route, table or migration change | `data.saved-tags-kept` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | AC1 | `operations.tag-name-squeezes-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | AC2 | `operations.tag-name-squeezes-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | AC3 | `background.automation-tag-step-squeezes` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | AC4 | `operations.contact-tag-compare-ignores-spaces` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | AC5 (website) | frontend iteration | — | AC5 | covered |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC6 | `quality.no-other-change` | [tag-name-spaces](features/tag-name-spaces/story.md) | AC6 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | no data migration | — | — | — | out-of-scope ([D5](decisions.md)) |
| [intake-files/BRIEF.md:41](../intake-files/BRIEF.md) | Tags filter query | — | — | — | out-of-scope ([D8](decisions.md)) |
| [intake-files/BRIEF.md:42](../intake-files/BRIEF.md) | other tag bugs, capitals, colours, layout | — | — | — | out-of-scope |

## Reconciliation

n/a — brief mode from scratch: no `PRD.md` or `schema-routes.md` to set against each other. The brief was read against the current code (the contact request rule, the contact tag helpers, the tag list); it agrees with it except the inner-space gap it fixes.

## Delta

n/a — initial (Baseline none).
