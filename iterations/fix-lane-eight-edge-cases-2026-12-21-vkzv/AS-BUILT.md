# fix-lane-eight-edge-cases-2026-12-21-vkzv — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation run: a paused automation's waiting run passes her DM on ([routes-final § 1](plans/routes-final.md), AR1, #36) | `answerWaitingRun` (`automation-run.service.ts`): beside the deleted and other-account skips, a candidate waiting for `opening_message_button` or `any` whose automation is not `live` is passed over before `markMovedByEvent` — the run is untouched (still `waiting`, its `last_instagram_event_key` unchanged) and her DM goes on to `chooseMessageAutomation`. TSDoc on the method and an `automation-run.overview.md` bullet ("A paused automation leaves her DM to the live ones"). Test: `automation-run.service.db.unit.test.ts` › "a run waiting on a paused automation (keep) leaves her DM to the live ones…" (K1 paused at its hello; `beta` starts K2, whose hello is saved; K1's run still waiting, no `hello_tapped`) — it fails without the fix (`run_continued`). Verified (AC1): that file, `automation-run-wait-expiry-duty.db.unit`, `automation-run.service.unit`, e2e `instagram-acceptance-gaps`, `instagram-comment-to-dm`, `instagram-other-starts` — 197 passed; `pnpm typecheck`, `biome check` clean | A paused automation's `email` / `phone` question still takes her answer (D8 said every wait) | D8 as written broke launch AU14 / AC-5.24 (a turned-off automation's open runs finish) | [D8](plans/decisions.md), [D19](plans/decisions.md) | — | — |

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
