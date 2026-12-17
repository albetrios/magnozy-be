# fix-lane-six-edge-cases-2026-12-17-piwf — as built

Baseline: none · KICKOFF.md approved 2026-12-17

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R5 | Automation run: cap the follow ask (RUN1, #47) | `applyFollowCheckResult` (`automation-run.service.ts`): on a `not_following` result it saves a new follow ask only while `version_numbers.follow_asks` (the first ask counted) is at most `AUTOMATION_RUN_ASK_MAX_COUNT` (3) — so 4 asks in all, the email/phone cap; past it no message is sent and the run goes back to `waitFor({ waitingFor: 'follow', logChanges: { follow_status: 'waiting' } })`, so a later tap still runs the check and a late follow still goes on. TSDoc of the constant and the method say so; `automation-run.overview.md` notes it. Test: `automation-run.service.db.unit.test.ts` (cap reached → no new ask, run waiting; a later tap checks again; following after the cap goes on). Verified on the iteration branch: the automation-run unit and DB-unit tests, 12 files, 230 tests green | as planned | — | [D11](plans/decisions.md) | `f9ecf58` | 2026-12-17 Claude (D4) |

## Revisions to upcoming rows

none

## Summary

Written at Close.

## Standing deviations

Written at Close.
