# fix-partly-fixed-bugs-2026-12-22-gsei — as built

What was actually built, ROUTE row by ROUTE row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Started 2026-12-22.

## Rows

| # | ROUTE row | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation list row: the post scope (bug 20) | `target_scope`, `target_starts_at`, `target_ends_at` on every row, as the one-automation read (AL1, [D11](plans/decisions.md)) | As planned: the list's query already read the columns (every column but `steps`), so `AutomationListRowOutput` and `serializeAutomationListRow` add the three fields through `storedAutomationTargetScopeOf` and `toIso`; the route's description names them (and loses a stale sentence about list rows' steps). Tests: `automation.serializer.unit.test.ts` › "the list row post scope" +4 (red before: `target_scope` undefined), `automation.integration.test.ts` › "route 27 — which posts a row answers" (next, between with dates, any); the serializer file and the whole automation integration file 94/94 green; `pnpm typecheck` green | The route description's stale "Each row's steps return…" sentence removed | List rows carry no steps; its `target_scope` half is now the new field's text | [D11](plans/decisions.md) | this row's commit | 2026-12-22 · user prompt (D4) |
| R2 | Automation run: no hello for link, starter and story starts (bug 35) | The run engine sends no stored hello for `ref_link`, `starter_question`, `story_reply`, `story_mention`, `story_repost` (AR1, [D5](plans/decisions.md), [D6](plans/decisions.md), [D8](plans/decisions.md)); 0 stored rows changed ([D7](plans/decisions.md)) | As planned: `AUTOMATION_NO_HELLO_TRIGGER_TYPES` (automation.constants.ts) and `helloStepOf({ steps, triggerType })` return no hello for those starts; both callers in `automation-run.service.ts` (version pick, hello stage) pass the automation's own `trigger_type`. Also the list summary's `HELLO_ON` (automation.repository.ts) skips that hello, so the row shows the real first message. Tests: `automation-run.service.db.unit.test.ts` › "no hidden hello on a link, starter or story start" (ref_link, starter, story_reply, story_mention red before: `hello` sent; dm_keyword still sends it), `automation-run-step.util.unit.test.ts` › "helloStepOf" +9, `automation.integration.test.ts` › "skips the stored hello of a link, starter or story start" (red before: the hello's text and count); `pnpm typecheck` green | The list summary also skips the hidden hello | Without it the list row would still name "Say hello" as the first message | [D17](plans/decisions.md) | this row's commit | 2026-12-22 · user prompt (D4) |

## Summary

## Standing deviations
