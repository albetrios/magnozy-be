# Quality requirements — fix-lane-six-edge-cases-2026-12-17-piwf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `quality.messages-show-values-as-written` | CHANGED | Translated API messages show interpolated values as written, not HTML-escaped | [messages-as-written](../features/messages-as-written/story.md) |
| `quality.no-server-error-on-invite-race` | CHANGED | A concurrent invite never answers 500 | [invite-race](../features/invite-race/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.messages-show-values-as-written` | `image&#x2F;png` | `image/png` | D9 |
| `quality.no-server-error-on-invite-race` | 500 | 200 / 409 as today | D7 |
