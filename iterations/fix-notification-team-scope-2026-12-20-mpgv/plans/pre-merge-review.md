# Pre-merge review — fix-notification-team-scope-2026-12-20-mpgv

`/be-pre-merge-review` over `git diff main...HEAD` at `03c615a` (2026-12-20). Reviewers run (by `pipelines.json` › `when`): be-rls-reviewer (a repository changed), be-idempotency-reviewer (a routes file changed), be-verifier (always). Not needed: be-sql-design-reviewer, be-production-hardening-reviewer (no schema, migration, infrastructure, auth or billing file).

## Findings

- **minor** · `src/domains/notify/sub-domains/notification/__tests__/integration/notification.integration.test.ts:168` · test coverage — no HTTP test for a session with no open team → fixed: `answers only for the no-team notices when no team is open` (be-verifier).
- **minor** · `src/domains/notify/sub-domains/notification/notification.repository.ts:45` · test coverage — fail-closed for an unknown or soft-deleted open team was not pinned, and held only through the organizations RLS policy → fixed: the team lookup now also requires `deleted_at IS NULL`, and the repository test `counts only the no-team rows for an unknown or soft-deleted open team` pins both (it fails `expected 2 to be 1` without the clause) (be-verifier).
- **nit** · `notification.repository.ts` (`findByPublicIdForUser`, `markRead`, `deleteByPublicIdForUser`) · tenant consistency, not a leak — the by-id routes stay keyed by user → kept by decision D9 (out of the bug's scope), the reviewer's own alternative (be-rls-reviewer).
- **nit** · `plans/frontend-route-map.md` · untracked → committed with the Close (be-verifier).

No critical or major finding.

## Verifier

PASS — wiring end to end, other callers (only invalidation, user-keyed), cache misses for another team / old value / bad count, D9 routes unchanged, the global exception removal tightens the gate. Targeted runs: unit 255, integration 37, rls-role integration 37, unit-db 15, global 6, notify-isolation security 11; typecheck, biome, tsdoc 0/0, routes catalog and docs in sync.

## Satisfied

- RLS — the open team comes only from the signed `org` claim; every path inside `withAppDatabaseContext`; the subselect is visible to the app role for the GUC's organization; the filter only narrows; cache key user-only, value per team, `NX` can only cause misses.
- Idempotency — `idempotencyRequired` set unchanged; mark-all-read stays a safe retry; the replay key carries the organization, so no team's answer is replayed for another; no Stripe path touched.

## Re-review of the fix round (`03c615a..ee3480b`)

- be-rls-reviewer: no findings — the lookup fails closed in the query; at most one row (unique `public_id`); all three callers share it; contexts unchanged.
- be-verifier: PASS (unit-db 16/16, integration 12/12), two nits, both fixed:
  - **nit** · `notification.integration.test.ts:274` · test strength — no status check before reading Team A's count → fixed: `expect(teamACount.statusCode, teamACount.body).toBe(200)`.
  - **nit** · `notification.repository.db.unit.test.ts:83` · test coverage — mark-all-read after the soft-delete not asserted → fixed: `markAllReadForUser(…)` on the soft-deleted team marks only the no-team row (1).
- The selection reran green on the fixes (804 files, EXIT 0).

Final: no critical, major, minor or nit finding open.
