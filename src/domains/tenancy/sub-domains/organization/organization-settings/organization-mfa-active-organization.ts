import { resolvePersonalOrganizationPublicId } from '@/domains/tenancy/sub-domains/organization/resolve-active-organization.js';
import { organizationRequiresMfa } from './organization-mfa-policy.js';

/**
 * The organization a new access token may carry for a session that has or has not proved a second
 * factor: an organization whose security policy requires 2FA is left out until the session proves
 * one.
 *
 * @remarks
 * - **Algorithm:** keeps `organizationPublicId` when there is none, when the session proved 2FA
 *   (`mfa_verified_at`), or when that organization does not require 2FA
 *   ({@link organizationRequiresMfa}); otherwise swaps in the person's personal organization when
 *   that one does not require 2FA, else no organization.
 * - **Failure modes:** a database error of the policy or personal-organization read propagates.
 * - **Side effects:** may populate the MFA-policy Redis cache; writes nothing else.
 * - **Used by:** refresh (the case of an invitation accepted after a first-factor sign-in, or a
 *   policy turned on later) and the first-factor sign-in of a person without 2FA
 *   (`completeFirstFactorAuth`, #28 ACC-4) — the person signs in, and the team that requires 2FA
 *   stays closed (switch and every team route answer `403 mfa_required`) until they set up 2FA,
 *   whose confirmation marks the session as having proved it.
 */
export async function withoutUnmetOrganizationMfa(options: {
  userId: number;
  organizationPublicId: string | undefined;
  sessionMfaVerified: boolean;
}): Promise<string | undefined> {
  const { organizationPublicId } = options;
  if (
    !organizationPublicId ||
    options.sessionMfaVerified ||
    !(await organizationRequiresMfa(organizationPublicId))
  ) {
    return organizationPublicId;
  }
  const personalOrganizationPublicId = await resolvePersonalOrganizationPublicId({
    ownerUserInternalId: options.userId,
  });
  if (
    personalOrganizationPublicId &&
    personalOrganizationPublicId !== organizationPublicId &&
    !(await organizationRequiresMfa(personalOrganizationPublicId))
  ) {
    return personalOrganizationPublicId;
  }
  return undefined;
}
