# Quality requirements — fix-lane-eleven-edge-cases-2026-12-21-xehz

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.plan-refusal-names-feature` | CHANGED | The go-live / live-save problem `plan_lacks_feature` names the feature in words, in the request's language, through i18next keys (en, then every other server locale); `field` and `reason` unchanged | [plan-refusal-in-words](../features/plan-refusal-in-words/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.plan-refusal-names-feature` | the raw feature key in quotes | the feature's name | D15 |
