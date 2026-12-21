-- Migration: tenancy_resolve_main_roles_for_user_any_live_status
-- Created: 2026-12-21T13:01:39.263Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-eleven-edge-cases-2026-12-21-xehz, lead review of ROUTE R1 (decisions.md D22; Round 2 #33):
-- the person's data export now names their main role in each team through this reader, but the export
-- lists every membership that has not ended — invited and suspended ones too — while the reader
-- answered only `status = 'active'` ones, so a suspended member's export said `role: null` for a team
-- where they still hold a role. The `membership_row.status = 'active'` line is removed: the reader
-- answers the caller's own main role in every membership that has not ended (`deleted_at IS NULL`).
--
--   tenancy.resolve_main_roles_for_user(user_public_id, organization_ids)
--     organization_id, role_public_id, role_name
--
-- The organization chooser (`OrganizationService.listForUser` → `findAllForUser`) passes only the
-- organizations of the caller's ACTIVE memberships plus the ones they own, and an owner's membership is
-- active, so its answer does not change. Everything else is byte-identical to 20261124221626: the same
-- signature and columns, SECURITY DEFINER, search_path, `deleted_at IS NULL`, the user join, and
-- EXECUTE for the two runtime roles only. No table, index or policy change.

CREATE OR REPLACE FUNCTION tenancy.resolve_main_roles_for_user (
  user_public_id_param TEXT,
  organization_ids_param BIGINT[]
) RETURNS TABLE (
  organization_id BIGINT,
  role_public_id TEXT,
  role_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = tenancy, auth, public
AS $$
  SELECT
    membership_row.organization_id,
    role_row.public_id::text AS role_public_id,
    role_row.name::text AS role_name
  FROM tenancy.memberships AS membership_row
  INNER JOIN auth.users AS user_row
    ON user_row.id = membership_row.user_id
   AND user_row.public_id = user_public_id_param
   AND user_row.deleted_at IS NULL
  INNER JOIN tenancy.roles AS role_row ON role_row.id = membership_row.role_id
  WHERE membership_row.organization_id = ANY (organization_ids_param)
    AND membership_row.deleted_at IS NULL;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tenancy.resolve_main_roles_for_user (TEXT, BIGINT[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION tenancy.resolve_main_roles_for_user (TEXT, BIGINT[]) TO magnozy_be_app, magnozy_be_maintenance;
