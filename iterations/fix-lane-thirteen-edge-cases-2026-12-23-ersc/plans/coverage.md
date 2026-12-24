# Coverage — fix-lane-thirteen-edge-cases-2026-12-23-ersc

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [BRIEF.md:7](../intake-files/BRIEF.md) | Only the account's own posts start "your post sent to you" (#3) | `operations.own-shared-post-only` | [own-shared-post](features/own-shared-post/story.md) | AC1, AC2 | covered (D8–D11) |
| [BRIEF.md:8](../intake-files/BRIEF.md) | An old link or question does not use up the welcome (#9) | `operations.welcome-after-unanswered-start` | [welcome-after-old-start](features/welcome-after-old-start/story.md) | AC3–AC5 | covered (D12–D14) |
| [BRIEF.md:9](../intake-files/BRIEF.md) | A row says whether it asks for a follow (#14) | `operations.list-says-follow-step` | [list-tells-the-truth](features/list-tells-the-truth/story.md) | AC6 | covered (D15) |
| [BRIEF.md:10](../intake-files/BRIEF.md) | The totals say how many are answering (#6) | `operations.answering-count` | [list-tells-the-truth](features/list-tells-the-truth/story.md) | AC7 | covered (D16) |
| [BRIEF.md:38](../intake-files/BRIEF.md) | A live edit cancels only what it removed (#2) | `operations.live-edit-keeps-the-rest` | — (already on `main`) | AC8 | covered (D5: proved, not built) |
| [BRIEF.md:42](../intake-files/BRIEF.md) | Website parts, bug 4, Lane 14 | — | — | — | out-of-scope (D6) |

## Reconciliation

n/a — a brief from scratch: no `PRD.md` or `schema-routes.md`. The brief was read against the code at `9bd38f8`; each bug's evidence is in [D5](decisions.md) and [routes-final.md](routes-final.md).

## Delta

n/a — initial.
