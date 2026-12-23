-- Migration: app_member_organization_counts_stopped_automations
-- Created: 2026-12-23T07:15:28.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-fifteen-edge-cases-2026-12-23-ayen, ROUTE R2 (routes-final.md § 2, AU-B; bug 25): the organization
-- chooser's "N live automations" counted an automation that is stopped, beside a list that says Stopped.
--
--   app.list_organization_counts_for_user(user_public_id, organization_public_ids)
--     live_automations_count   automations live, not deleted, and not stopped: no automatic stop
--                              (`stopped_reason`) and no stopped health (`health_status`)
--
-- Everything else is as 20261124221625 wrote it: the same signature and output columns (so CREATE OR REPLACE,
-- no DROP), SECURITY DEFINER with the pinned search_path, and the grants, restated below unchanged: EXECUTE for
-- the two runtime roles only. No table, column, index or policy changes.

CREATE OR REPLACE FUNCTION app.list_organization_counts_for_user (
  user_public_id_param TEXT,
  organization_public_ids_param TEXT[]
) RETURNS TABLE (
  organization_public_id TEXT,
  members_count INTEGER,
  channel_accounts_count INTEGER,
  live_automations_count INTEGER
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, tenancy, auth, public
AS $$
  WITH member_organizations AS (
    SELECT organization_row.id, organization_row.public_id
    FROM tenancy.organizations AS organization_row
    INNER JOIN tenancy.memberships AS membership_row
      ON membership_row.organization_id = organization_row.id
     AND membership_row.status = 'active'
     AND membership_row.deleted_at IS NULL
    INNER JOIN auth.users AS user_row
      ON user_row.id = membership_row.user_id
     AND user_row.public_id = user_public_id_param
     AND user_row.deleted_at IS NULL
    WHERE organization_row.public_id = ANY (organization_public_ids_param)
      AND organization_row.deleted_at IS NULL
  )
  SELECT
    member_organizations.public_id::text AS organization_public_id,
    (
      SELECT count(*)::int FROM tenancy.memberships AS counted_membership
      WHERE counted_membership.organization_id = member_organizations.id
        AND counted_membership.status = 'active'
        AND counted_membership.deleted_at IS NULL
    ) AS members_count,
    (
      SELECT count(*)::int FROM app.channel_accounts AS counted_account
      WHERE counted_account.organization_id = member_organizations.id
        AND counted_account.connection_status <> 'revoked'
    ) AS channel_accounts_count,
    (
      SELECT count(*)::int FROM app.automations AS counted_automation
      WHERE counted_automation.organization_id = member_organizations.id
        AND counted_automation.status = 'live'
        AND counted_automation.deleted_at IS NULL
        AND counted_automation.stopped_reason IS NULL
        AND counted_automation.health_status IS DISTINCT FROM 'stopped'
    ) AS live_automations_count
  FROM member_organizations;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.list_organization_counts_for_user (TEXT, TEXT[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.list_organization_counts_for_user (TEXT, TEXT[]) TO magnozy_be_app, magnozy_be_maintenance;
