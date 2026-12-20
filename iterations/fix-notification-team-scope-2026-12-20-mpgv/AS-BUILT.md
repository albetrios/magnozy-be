# fix-notification-team-scope-2026-12-20-mpgv — as built

Baseline: none · KICKOFF.md approved 2026-12-20

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | List, unread count and mark-all-read filtered to the open team + no-team notices (routes-final § 1, NT1) | `openTeamCondition` in `notification.repository.ts` (team = `organization_id` matched to the signed `org` claim's public id, or `NULL`; no open team → only `NULL`) used by `findByUser`, `countUnreadForUser`, `markAllReadForUser`; `notification.service.ts` passes `scope.organizationPublicId ?? null`; the 3 exceptions removed from `user-identity-policy-organization-filter.global.test.ts`; route descriptions and `notification.overview.md` updated; 3 integration tests (two-team user) added; repository/service unit tests updated to the new signatures | none — built as routes-final § 1 states | — | D6, D7, D10 | R1 commit (hash in R2 row) | — (no per-row review: the user asked for no stops; reviewed at Close) |

### R1 verification

- `pnpm test:select --run`: fast lane 362 files / 4202 tests passed; unit-db 1048, e2e 371, integration 2163 passed; the first try failed to parse `notification.routes.ts` (apostrophe in a single-quoted description) — fixed, retried green.
- security project: 103/104 files green; `auth-enforcement.security.test.ts` answered 429 under the parallel run (rate-limit state shared between files, no notification route involved) and passed alone 268/268 — the one re-run allowed for a flaky check.
- `pnpm validate`: green after `biome format --write` on the repository file (formatting only).
- `pnpm routes:catalog:check`: in sync.

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

None — Baseline none, and this iteration adds none.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
