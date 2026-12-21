# Background work changes — fix-lane-eight-edge-cases-2026-12-21-vkzv

| Change | Work | Before | After | Decision | Built |
| --- | --- | --- | --- | --- | --- |
| CHANGED | Instagram webhook intake → run engine: her typed DM while a run waits | any waiting run takes it, even on a paused automation | only a run on a `live` automation takes it; else normal matching | [D8](decisions.md) | `answerWaitingRun`: a non-live automation's run takes only a valid answer at its email / phone question (own wait or `any`); every other wait is passed over, nothing re-asked ([AS-BUILT R1](../AS-BUILT.md), [D21](decisions.md)) |
| CHANGED | Run engine: message matching | a story reply / mention / shared post stops after level 3 | it goes on to level 4 (first message) and level 5 (catch-all) | [D9](decisions.md) | `chooseMessageAutomation` no longer stops non-`message` kinds after level 3 — unless a run of hers waits on a live automation (`hasLiveWaitingRun`) ([AS-BUILT R2](../AS-BUILT.md), [D22](decisions.md)) |
| CHANGED | Run engine: once key of a story mention / repost | `mention:any` / `repost:any` with no story id | `mention:<event id>` / `repost:<event id>` | [D10](decisions.md) | `buildOnceKey` keys a story mention / repost with no story id by its event ([AS-BUILT R3](../AS-BUILT.md)) |
| CHANGED | Instagram webhook dispatch: a message with our automation quick-reply payload | a typed DM | a tap on that automation's button (postback) | [D11](decisions.md) | `readMessage` hands our automation quick-reply payload to the shared `tapDispatch` ([AS-BUILT R4](../AS-BUILT.md), [D20](decisions.md)) |
| CHANGED | Every notice emitter (health, token check, reconnect, owner problem, missed comments, weekly summary, contact details, plan change, broadcast end, inbox) | link = `FRONTEND_URL` + bare path | link = `FRONTEND_URL/organization/<slug>` + website page (C1) | [D12](decisions.md), [D13](decisions.md) | — |

NEW 0 · CHANGED 5 · REMOVED 0. No queue, schedule or retry policy changes.
