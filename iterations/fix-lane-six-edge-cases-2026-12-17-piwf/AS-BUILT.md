# fix-lane-six-edge-cases-2026-12-17-piwf — as built

Baseline: none · KICKOFF.md approved 2026-12-17

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | User: the invited-user create converges on the email unique violation (INV1, #10) | `UserService.findOrCreateInvitedByEmail` (`user.service.ts`): the create is wrapped; a Postgres unique violation on `idx_users_email_unique` (`isPostgresUniqueViolation` + `getPostgresConstraintName`, the email-login pattern) re-reads with `findByEmail` and returns the live user the winner created; any other error, or a re-read that finds none, is rethrown. TSDoc `@remarks` and `user.overview.md` updated; `membership.service.ts` untouched (Lanes 2 and 4). Tests: `user.service.unit.test.ts` (unique violation → the re-read user; another error → rethrown), `membership.integration.test.ts` (two concurrent invites of one new email into two teams → both 200, one user, both memberships; into one team → no 500), and the comment in `unique-violation-conflict.security.test.ts` updated. Verified on the iteration branch with R4: 6 files, 250 tests green | the constraint name is checked too, not only the SQLSTATE | a unique violation on another index (e.g. `public_id`) is not this race | [D7](plans/decisions.md) | `4e3ec0c` | 2026-12-17 Claude (D4) |
| R4 | Automation: the keyword warning follows the engine; disjoint targets skipped (AUT1–AUT2, #45) | `automation-run-matching.util.ts`: `isTargetSpecificAutomation` (comment / story reply / shared post: `target_scope ≠ any`; Live comment: `next_live`; ad comment: `ad_id` set) is now read by the engine itself — `commentCandidateGroup`, the ad rank `commentTargetRank` and the level-three exact-target rank — and by the warning, so the two cannot drift (engine order unchanged); `automationExactTargetOf` names the one post / story / ad / locked Live an automation answers on alone. `listKeywordWarnings` (`automation.service.ts`): one targeted and one broad → new key `errors:automationWarnings.keywordSharedOnTarget` (en + es; `name`, `winner` = the targeted one, `broad`, `keyword`); every other case keeps today's keys. `listOtherLiveSharingKeywords` (`automation.repository.ts`) selects `trigger_type`, `target_scope`, `ad_id` and leaves out, in SQL (`exactTargetMayMeetCondition`, the twin of `automationExactTargetOf`), an automation on a different exact target of the same kind, so the limit counts real clashes. Tests: matching-util unit (both helpers, every trigger type), service unit (wording, winner, disjoint), `automation.integration.test.ts` (one post + any post → targeted names; two different single posts → no warning; two any-post → old message). Verified on the iteration branch with R1: 6 files, 250 tests green | the exact-target helper is also exported (`automationExactTargetOf`, type `AutomationExactTarget` in `automation.types.ts`) | the warning and the SQL filter share one definition of "the same target" | [D10](plans/decisions.md) | `8415203` | 2026-12-17 Claude (D4) |
| R5 | Automation run: cap the follow ask (RUN1, #47) | `applyFollowCheckResult` (`automation-run.service.ts`): on a `not_following` result it saves a new follow ask only while `version_numbers.follow_asks` (the first ask counted) is at most `AUTOMATION_RUN_ASK_MAX_COUNT` (3) — so 4 asks in all, the email/phone cap; past it no message is sent and the run goes back to `waitFor({ waitingFor: 'follow', logChanges: { follow_status: 'waiting' } })`, so a later tap still runs the check and a late follow still goes on. TSDoc of the constant and the method say so; `automation-run.overview.md` notes it. Test: `automation-run.service.db.unit.test.ts` (cap reached → no new ask, run waiting; a later tap checks again; following after the cap goes on). Verified on the iteration branch: the automation-run unit and DB-unit tests, 12 files, 230 tests green | as planned | — | [D11](plans/decisions.md) | `f9ecf58` | 2026-12-17 Claude (D4) |

## Revisions to upcoming rows

none

## Summary

Written at Close.

## Standing deviations

Written at Close.
