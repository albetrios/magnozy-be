# Background requirements — fix-lane-six-edge-cases-2026-12-17-piwf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.follow-ask-capped` | CHANGED | The follow ask is sent at most four times in one run; later taps still check | [follow-ask-limit](../features/follow-ask-limit/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.follow-ask-capped` | every not-following check sent a new ask | the first ask plus three asks again, then wait for the tap | D11 |
