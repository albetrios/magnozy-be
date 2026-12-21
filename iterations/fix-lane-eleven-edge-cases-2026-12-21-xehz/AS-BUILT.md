# fix-lane-eleven-edge-cases-2026-12-21-xehz — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | User data export: the main role in `role`, the status in `status` (UE1–UE2, C1, #33) | Cause: `buildExportPayload` wrote `role: membership.status`, and `MembershipRepository.listOrganizationsForUserDataExport` selected only the status — no role. The read now also selects `memberships.organization_id` (`MembershipOrganizationUserDataExportRow.organization_id`, never exported); `MembershipService.listOrganizationsForUserDataExport` (TSDoc) reads, in the same user-scoped unit of work, the person's main roles of those organizations through the new thin `OrganizationService.resolveMainRolesForUser` (TSDoc; a read in the caller's context over the existing `OrganizationRepository.resolveMainRolesForUser` → SECURITY DEFINER `tenancy.resolve_main_roles_for_user`, the chooser's reader — no new SQL, no migration) and answers `MembershipOrganizationUserDataExport` (`membership.types.ts`: `name`, `slug`, `status`, `role_name: string \| null`, `created_at`). The export writes `role: membership.role_name` and `status: membership.status`; `UserDataExport.organizations[]` gains `status` and `role: string \| null` (TSDoc). Docs: `user-data-export.overview.md` › Each team names the role, `organization.overview.md` › the chooser's reader serves the export too. Tests: `user-data-export.service.payload.unit.test.ts` (the test that copied the mistake — `role: 'ACTIVE'` — now Owner / Viewer / `null`, each with `status`); `membership.service.directory-and-lifecycle.unit.test.ts` › "lists the user's memberships … each with its main role by name (#33)" (Owner, Viewer, an invited one → `null`; the reader called once with every organization id); `user-data-export.integration.test.ts` › "names the Owner and the Viewer role by name, with the membership status beside each" (two provisioned teams, the export built in the person's user scope). Verified: `npx vitest run --project unit --project unit-db --project integration --project e2e` over the user-data-export folder + the membership and organization unit folders — 48 files, 525 tests green; the integration file again as the application role (`TEST_DATABASE_ROLE=magnozy_be_app`) — 10/10 green (the role name read under RLS); `pnpm typecheck`, `pnpm validate`, `pnpm tsdoc:check` (0/0) | a team the reader answers no role for (no active membership) has `role: null` | the reader answers active memberships only; under the user-scope policies the export lists only teams the person owns or actively belongs to | [D9](plans/decisions.md), [D10](plans/decisions.md) | this commit | — |

## Revisions to upcoming rows

None.

## Summary

- Planned, not built: —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
