# fix-partly-fixed-bugs-2026-12-22-gsei — as built

What was actually built, ROUTE row by ROUTE row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Started 2026-12-22.

## Rows

| # | ROUTE row | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation list row: the post scope (bug 20) | `target_scope`, `target_starts_at`, `target_ends_at` on every row, as the one-automation read (AL1, [D11](plans/decisions.md)) | As planned: the list's query already read the columns (every column but `steps`), so `AutomationListRowOutput` and `serializeAutomationListRow` add the three fields through `storedAutomationTargetScopeOf` and `toIso`; the route's description names them (and loses a stale sentence about list rows' steps). Tests: `automation.serializer.unit.test.ts` › "the list row post scope" +4 (red before: `target_scope` undefined), `automation.integration.test.ts` › "route 27 — which posts a row answers" (next, between with dates, any); the serializer file and the whole automation integration file 94/94 green; `pnpm typecheck` green | The route description's stale "Each row's steps return…" sentence removed | List rows carry no steps; its `target_scope` half is now the new field's text | [D11](plans/decisions.md) | this row's commit | 2026-12-22 · user prompt (D4) |

## Summary

## Standing deviations
