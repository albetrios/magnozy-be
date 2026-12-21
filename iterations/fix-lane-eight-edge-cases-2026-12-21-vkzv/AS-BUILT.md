# fix-lane-eight-edge-cases-2026-12-21-vkzv — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation run: a paused automation's waiting run passes her DM on ([routes-final § 1](plans/routes-final.md), AR1, #36) | `answerWaitingRun` (`automation-run.service.ts`): beside the deleted and other-account skips, a candidate waiting for `opening_message_button` or `any` whose automation is not `live` is passed over before `markMovedByEvent` — the run is untouched (still `waiting`, its `last_instagram_event_key` unchanged) and her DM goes on to `chooseMessageAutomation`. TSDoc on the method and an `automation-run.overview.md` bullet ("A paused automation leaves her DM to the live ones"). Test: `automation-run.service.db.unit.test.ts` › "a run waiting on a paused automation (keep) leaves her DM to the live ones…" (K1 paused at its hello; `beta` starts K2, whose hello is saved; K1's run still waiting, no `hello_tapped`) — it fails without the fix (`run_continued`). Verified (AC1): that file, `automation-run-wait-expiry-duty.db.unit`, `automation-run.service.unit`, e2e `instagram-acceptance-gaps`, `instagram-comment-to-dm`, `instagram-other-starts` — 197 passed; `pnpm typecheck`, `biome check` clean | A paused automation's `email` / `phone` question still takes her answer (D8 said every wait) | D8 as written broke launch AU14 / AC-5.24 (a turned-off automation's open runs finish) | [D8](plans/decisions.md), [D19](plans/decisions.md) | `263f596` | — |
| R2 | Automation run: story reply / mention / shared post reach levels 4 and 5 ([routes-final § 1](plans/routes-final.md), AR2, #46 #47) | `chooseMessageAutomation` (`automation-run-matching.util.ts`): the `if (input.kind !== 'message') return null` after level 3 is gone, so a `story_reply`, `story_mention` or `shared_post` no level-3 automation takes goes on to level 4 (`first_message`, when `isFirstMessage` — intake already counts these kinds as her first message, `INBOUND_CHAT_MESSAGE_KINDS`) and level 5 (`default_reply`, not while the owner chats). Once keys unchanged (`first`, `default:<date>` / the event). TSDoc and an `automation-run.overview.md` bullet. Tests: `automation-run-matching.util.unit.test.ts` › "a story reply, story mention or shared post level 3 does not take reaches levels 4 and 5…" (each kind: welcome on her first, catch-all after, `null` while the owner chats; level 3 still beats level 4); e2e `instagram-other-starts.e2e.test.ts` › "a story reply, story mention or shared post nothing else takes gets the welcome first, then the catch-all once a day…" (three people, three events each: `Welcome!`, `We will answer soon`, then nothing) — it fails without the fix. Verified (AC2): matching unit, `automation-run.service.db.unit`, `automation-run.service.unit`, `automation-test.service.unit`, `instagram-webhook-intake.processor.db.unit`, e2e `instagram-other-starts`, `instagram-ignored-reason`, `instagram-comment-to-dm`, `instagram-broadcast-flow` — 300 passed; `pnpm typecheck`, `biome check` clean | none | — | [D9](plans/decisions.md) | `ef881d2` | — |
| R3 | Automation run: once key per event when no story id ([routes-final § 1](plans/routes-final.md), AR3, #45) | `buildOnceKey` (`automation-run-step.util.ts`): `story_mention` / `story_repost` with no story id → `mention:<event id>` / `repost:<event id>` (the event's own id, so "every time" adds nothing more); with a story id unchanged (`mention:<story id>`, plus the event under "every time"). The ignore reason stays `once_per_story`. A story share (a repost) never carries a story id, so each repost is its own key. TSDoc `@remarks` and the overview's once-rule bullet. Tests: `automation-run-step.util.unit.test.ts` › "a story mention or repost whose event names no story is kept once per event…"; `automation-run.service.db.unit.test.ts` › "each story mention or repost with no story id starts its own run; the same event again is kept once…" (two events each → two completed runs keyed by their mids; the first event again starts nothing) — it fails without the fix (`ignored`). Verified (AC3): step util unit, `automation-run.service.db.unit`, `automation-test.service.unit`, e2e `instagram-other-starts`, `instagram-ignored-reason` — 192 passed; `pnpm typecheck`, `biome check` clean | none | — | [D10](plans/decisions.md) | — | — |

## Revisions to upcoming rows

- —

## Summary

- Planned, not built: —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| A paused automation's waiting run and her typed DM | her next typed DM is no longer taken as that run's answer ([BRIEF 1](intake-files/BRIEF.md)) | not taken by a wait for the hello's tap or `any`; a paused automation's email / phone question still takes her answer (AU14) | fix-lane-eight-edge-cases-2026-12-21-vkzv | [D19](plans/decisions.md) |
