-- Migration: tenancy_membership_invitation_preview_slug
-- Created: 2026-12-13T10:02:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R2 (routes-final.md § 2, 2-D2 / 2-D3; B14): the
-- invitation page's preview (`POST /tenancy/membership-invitations/{membership_invitation_id}/preview`)
-- names the organization's slug. Its SECURITY DEFINER resolver gains one output column:
--
--   tenancy.resolve_membership_invitation_preview(public_id, token_hash)
--     + organization_slug   tenancy.organizations.slug (varchar(100), nullable — NULL only for a
--                           personal organization, which never invites)
--
-- Everything else is as 20261124091500 wrote it: the same token-hash match, the same four states, the
-- same `organization_row.deleted_at IS NULL` filter, so a wrong token, an unknown id or a deleted
-- organization still returns no row (the route's 404).
--
-- Postgres refuses a new output column on CREATE OR REPLACE, so the function is dropped and created
-- again in this one transaction. The previous release names the columns it reads and keeps working
-- while this file applies. It stays owned by the migration role, like every resolver
-- (docs/reference/security/rls-architecture.md — SECURITY DEFINER nuance), and EXECUTE goes to the two
-- runtime roles only (20261010135529). No table, column, index or policy changes.

DROP FUNCTION IF EXISTS tenancy.resolve_membership_invitation_preview (TEXT, TEXT);
--> statement-breakpoint

CREATE OR REPLACE FUNCTION tenancy.resolve_membership_invitation_preview (
  invitation_public_id_param TEXT,
  token_hash_param TEXT
) RETURNS TABLE (
  state TEXT,
  organization_name TEXT,
  organization_logo_color TEXT,
  organization_slug TEXT,
  role_name TEXT,
  inviter_first_name TEXT,
  expires_at TIMESTAMPTZ,
  invitee_email TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = tenancy, public
AS $$
  SELECT
    CASE
      WHEN invitation_row.accepted_at IS NOT NULL THEN 'accepted'
      WHEN invitation_row.revoked_at IS NOT NULL OR membership_row.deleted_at IS NOT NULL THEN 'revoked'
      WHEN invitation_row.expires_at <= now() THEN 'expired'
      ELSE 'valid'
    END AS state,
    organization_row.name::text AS organization_name,
    organization_row.logo_color::text AS organization_logo_color,
    organization_row.slug::text AS organization_slug,
    role_row.name::text AS role_name,
    inviter_row.first_name::text AS inviter_first_name,
    invitation_row.expires_at AS expires_at,
    invitation_row.email::text AS invitee_email
  FROM tenancy.membership_invitations AS invitation_row
  INNER JOIN tenancy.memberships AS membership_row ON membership_row.id = invitation_row.membership_id
  INNER JOIN tenancy.organizations AS organization_row ON organization_row.id = membership_row.organization_id
  INNER JOIN tenancy.roles AS role_row ON role_row.id = membership_row.role_id
  LEFT JOIN auth.users AS inviter_row
    ON inviter_row.id = invitation_row.invited_by_user_id
   AND inviter_row.deleted_at IS NULL
  WHERE invitation_row.public_id = invitation_public_id_param
    AND invitation_row.token_hash = token_hash_param
    AND organization_row.deleted_at IS NULL
  LIMIT 1;
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION tenancy.resolve_membership_invitation_preview (TEXT, TEXT) FROM PUBLIC;
--> statement-breakpoint

GRANT EXECUTE ON FUNCTION tenancy.resolve_membership_invitation_preview (TEXT, TEXT) TO magnozy_be_app, magnozy_be_maintenance;
