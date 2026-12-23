-- Migration: tenancy_membership_invitation_preview_invited_again
-- Created: 2026-12-22T13:04:34.450Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-inbox-keys-audit-and-invites-2026-12-22-iorf, ROUTE R4 (routes-final.md § 4, MI1; bug 38): a person
-- who accepted an invitation, left or was removed, and was invited again gets the same membership row back
-- (`deleted_at` cleared, status `invited`). The first invitation's preview then answered `accepted` again
-- — "You've already joined" — while they are not in the team. An accepted invitation whose membership is
-- waiting for an answer again was made obsolete by the new invitation: it now answers `revoked`.
--
--   tenancy.resolve_membership_invitation_preview(public_id, token_hash) — state, in this order:
--     membership_row.deleted_at set                          → revoked   (ended: left, removed or declined)
--     invitation_row.accepted_at set, membership `invited`   → revoked   (invited again since — new)
--     invitation_row.accepted_at set                         → accepted  (active or suspended)
--     invitation_row.revoked_at set                          → revoked
--     invitation_row.expires_at <= now()                     → expired
--     otherwise                                              → valid
--
-- Everything else is as 20261221123006 wrote it: the same signature and output columns (so CREATE OR
-- REPLACE, no DROP), the same token-hash match and organization filter, SECURITY DEFINER with the pinned
-- search_path, the owner, and the grants, restated below unchanged: EXECUTE for the two runtime roles only
-- (20261010135529). No table, column, index or policy changes.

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
      WHEN invitation_row.accepted_at IS NOT NULL AND membership_row.status = 'invited' THEN 'revoked'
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
