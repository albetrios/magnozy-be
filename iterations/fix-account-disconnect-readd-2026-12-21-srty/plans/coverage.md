# Coverage — fix-account-disconnect-readd-2026-12-21-srty

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:5](../intake-files/BRIEF.md) | bug 7 server: `connected` after a revoked connection | `operations.readd-answers-connected` | [readd-after-disconnect](features/readd-after-disconnect/story.md) | AC1, AC2 | covered |
| [intake-files/BRIEF.md:11](../intake-files/BRIEF.md) | bug 10: disconnect pauses live automations; re-add never resumes | `operations.disconnect-pauses-automations` | [disconnect-pauses-automations](features/disconnect-pauses-automations/story.md) | AC3, AC4 | covered |
| [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | callback route behaviour | `operations.readd-answers-connected` | [readd-after-disconnect](features/readd-after-disconnect/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | disconnect route description | `quality.route-docs-match` | [disconnect-pauses-automations](features/disconnect-pauses-automations/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | revoked row counts as first connect; row reused | `operations.readd-answers-connected` | [readd-after-disconnect](features/readd-after-disconnect/story.md) | AC1, AC2 | covered |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | only live automations; normal pause; both disconnect paths; repeat 404; re-add keeps status | `operations.disconnect-pauses-automations`, `data.only-live-automations-change` | [disconnect-pauses-automations](features/disconnect-pauses-automations/story.md) | AC3, AC4 | covered |
| [intake-files/BRIEF.md:49](../intake-files/BRIEF.md) | AC1 | `operations.readd-answers-connected` | [readd-after-disconnect](features/readd-after-disconnect/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:52](../intake-files/BRIEF.md) | AC2 | `operations.readd-answers-connected` | [readd-after-disconnect](features/readd-after-disconnect/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:53](../intake-files/BRIEF.md) | AC3 | `operations.disconnect-pauses-automations` | [disconnect-pauses-automations](features/disconnect-pauses-automations/story.md) | AC3 | covered |
| [intake-files/BRIEF.md:56](../intake-files/BRIEF.md) | AC4 | `operations.disconnect-pauses-automations` | [disconnect-pauses-automations](features/disconnect-pauses-automations/story.md) | AC4 | covered |
| [intake-files/BRIEF.md:58](../intake-files/BRIEF.md) | AC5 | `quality.route-docs-match` | [disconnect-pauses-automations](features/disconnect-pauses-automations/story.md) | AC5 | covered |
| [intake-files/BRIEF.md:62](../intake-files/BRIEF.md) | the website side of bug 7 | magnozy-fe iteration of the same name | — | — | out-of-scope ([D4](decisions.md)) |
| [intake-files/BRIEF.md:63](../intake-files/BRIEF.md) | other bugs | — | — | — | out-of-scope |
| [intake-files/BRIEF.md:65](../intake-files/BRIEF.md) | no route, table or migration | `quality.route-docs-match` | — | AC6 | covered |

## Reconciliation

n/a — brief mode from scratch: no `PRD.md` or `schema-routes.md`. The brief was read against the current code (the callback's commit, the account and business disconnects, the automation pause) and the launch design (magnozy-fe `iterations/launch-2026-12-12-ntwn/intake-files/settings-connected-accounts.md:91–93`); it agrees with them except the two gaps it fixes.

## Delta

n/a — initial (Baseline none).
