# fix-notification-team-scope-2026-12-20-mpgv — as built

Baseline: none · KICKOFF.md approved 2026-12-20

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | List, unread count and mark-all-read filtered to the open team + no-team notices (routes-final § 1, NT1) | `openTeamCondition` in `notification.repository.ts` (team = `organization_id` matched to the signed `org` claim's public id, or `NULL`; no open team → only `NULL`) used by `findByUser`, `countUnreadForUser`, `markAllReadForUser`; `notification.service.ts` passes `scope.organizationPublicId ?? null`; the 3 exceptions removed from `user-identity-policy-organization-filter.global.test.ts`; route descriptions and `notification.overview.md` updated; 3 integration tests (two-team user) added; repository/service unit tests updated to the new signatures | none — built as routes-final § 1 states | — | D6, D7, D10 | `315e79d` | — (no per-row review: the user asked for no stops; reviewed at Close) |
| R2 | The unread-count cache serves a count only to the team it was counted in (routes-final § 1, NT2) | `notification-unread-count.cache.ts`: one key per user as before; the value is `<team public id>:<count>` (`-` = no open team); `getCachedUnreadNotificationCount` / `setCachedUnreadNotificationCount` take the open team and a value from another team, an old team-less value or a non-whole count is a miss; `notification.service.ts` passes `scope.organizationPublicId ?? null`; invalidation by user unchanged; 2 cache unit cases + 1 integration test (count cached in Team A, read in Team B); the cache integration test's stored-value expectation moved to the new format; `notification.overview.md` and `docs/reference/runtime/read-caching.md` updated | none — built as D8 states | — | D8 | `dafa208` | — (reviewed at Close) |
| R3 | Acceptance: `plans/acceptance.md`, the live repro after the fix | the same repro as BEFORE, run against the API restarted on `dafa208`: Team B list 0, badge 0, mark-all 0, Team A still 3 unread; the 4 bug-31 tests green; AC1–AC6 filled with evidence; proof files in `plans/proof/` | none | — | — | R3 commit | — (reviewed at Close) |

### R1 verification

- `pnpm test:select --run`: fast lane 362 files / 4202 tests passed; unit-db 1048, e2e 371, integration 2163 passed; the first try failed to parse `notification.routes.ts` (apostrophe in a single-quoted description) — fixed, retried green.
- security project: 103/104 files green; `auth-enforcement.security.test.ts` answered 429 under the parallel run (rate-limit state shared between files, no notification route involved) and passed alone 268/268 — the one re-run allowed for a flaky check.
- `pnpm validate`: green after `biome format --write` on the repository file (formatting only).
- `pnpm routes:catalog:check`: in sync.

### R2 verification

- Targeted first: 2 failures — an empty count (`org_x:`) decoded as 0 (`Number('')` is 0) and the cache integration test expected the old value; fixed (whole-number check, new expected value), then unit 14/14 and integration 18/18.
- Red before: the new integration test on the R1 code failed `expected 4 to be 2` (Team B got Team A's cached count); green with R2.
- `pnpm test:select --run` (803 files): fast 4205, unit-db 1048, e2e 371, integration 2164, security 1813, performance 17 — all passed, EXIT 0.
- `pnpm validate`: green.

### Close — pre-merge review fix round

- [plans/pre-merge-review.md](plans/pre-merge-review.md): no critical or major finding; two minor test gaps fixed — a no-open-team HTTP test, and an unknown / soft-deleted team test; the team lookup now also requires `deleted_at IS NULL` (fails closed in the query, not only through RLS). Selection rerun on the fix; the re-review's two test nits fixed and the selection rerun green again.

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): none — R1, R2, R3 done.
- Built, not planned: from the pre-merge review — the team lookup also requires `deleted_at IS NULL` (an unknown or soft-deleted team fails closed in the query, not only through the organizations RLS policy), a no-open-team HTTP test and an unknown / soft-deleted team repository test ([plans/pre-merge-review.md](plans/pre-merge-review.md)). Same files, same rule (NT1); no scope change.
- Follow-ups for the next iteration: none required. The by-id routes stay keyed by user on purpose (D9).

## Standing deviations

None — Baseline none, and this iteration adds none.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
