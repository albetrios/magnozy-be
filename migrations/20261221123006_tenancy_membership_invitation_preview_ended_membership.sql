-- Migration: tenancy_membership_invitation_preview_ended_membership
-- Created: 2026-12-21T12:30:06.840Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-eleven-edge-cases-2026-12-21-xehz, ROUTE R2 (routes-final.md § 2, MI1; Round 2 #80): the
-- invitation page's preview (`POST /tenancy/membership-invitations/{membership_invitation_id}/preview`)
-- answered `accepted` for an accepted invitation whose membership had since ended — the person left or
-- was removed — so the page said "You've already joined" and its button opened a workspace they can no
-- longer reach. `revoked` already covers "the invited membership ended" (membership-invitation.types.ts),
-- but the CASE tested `accepted_at` before `membership_row.deleted_at`.
--
--   tenancy.resolve_membership_invitation_preview(public_id, token_hash) — state, in this order:
--     membership_row.deleted_at set        → revoked    (ended: left, removed or declined — accepted or not)
--     invitation_row.accepted_at set       → accepted   (the membership is still there)
--     invitation_row.revoked_at set        → revoked
--     invitation_row.expires_at <= now()   → expired
--     otherwise                            → valid
--
-- For an invitation that was never accepted the answer is as before (`revoked_at` or an ended
-- membership → revoked). Everything else is as 20261213100200 wrote it: the same signature and output
-- columns (so CREATE OR REPLACE, no DROP), the same token-hash match and the same
-- `organization_row.deleted_at IS NULL` filter (a wrong token, an unknown id or a deleted organization
-- still returns no row — the route's 404). CREATE OR REPLACE keeps the owner (the migration role, like
-- every resolver — docs/reference/security/rls-architecture.md) and the grants; they are restated below
-- unchanged: EXECUTE for the two runtime roles only (20261010135529). No table, column, index or policy
-- changes.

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
      WHEN membership_row.deleted_at IS NOT NULL THEN 'revoked'
      WHEN invitation_row.accepted_at IS NOT NULL THEN 'accepted'
      WHEN invitation_row.revoked_at IS NOT NULL THEN 'revoked'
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
