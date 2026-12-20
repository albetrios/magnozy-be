import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@/domains/tenancy/sub-domains/organization/organization-settings/organization-mfa-policy.js',
  () => ({ organizationRequiresMfa: vi.fn() }),
);

vi.mock('@/domains/tenancy/sub-domains/organization/resolve-active-organization.js', () => ({
  resolvePersonalOrganizationPublicId: vi.fn(),
}));

import { withoutUnmetOrganizationMfa } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-mfa-active-organization.js';
import { organizationRequiresMfa } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-mfa-policy.js';
import { resolvePersonalOrganizationPublicId } from '@/domains/tenancy/sub-domains/organization/resolve-active-organization.js';

const TEAM = 'org_teamrequiresmfa0000';
const PERSONAL = 'org_personal00000000000';

/** The organizations whose security policy requires 2FA in this test. */
function requiring(...organizationPublicIds: string[]) {
  vi.mocked(organizationRequiresMfa).mockImplementation(async (organizationPublicId: string) =>
    organizationPublicIds.includes(organizationPublicId),
  );
}

/**
 * The organization a token may carry for a session with or without a proved second factor — the
 * rule refresh and the sign-in of a person without 2FA share (fix-lane-seven-edge-cases #28).
 */
describe('withoutUnmetOrganizationMfa', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue(PERSONAL);
    requiring(TEAM);
  });

  it('keeps no organization as none, without reading any policy', async () => {
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: undefined,
        sessionMfaVerified: false,
      }),
    ).resolves.toBeUndefined();
    expect(organizationRequiresMfa).not.toHaveBeenCalled();
  });

  it('keeps a team that requires 2FA for a session that proved it', async () => {
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: TEAM,
        sessionMfaVerified: true,
      }),
    ).resolves.toBe(TEAM);
    expect(organizationRequiresMfa).not.toHaveBeenCalled();
  });

  it('keeps an organization that does not require 2FA', async () => {
    requiring();
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: TEAM,
        sessionMfaVerified: false,
      }),
    ).resolves.toBe(TEAM);
    expect(resolvePersonalOrganizationPublicId).not.toHaveBeenCalled();
  });

  it('swaps a team that requires 2FA for the personal organization', async () => {
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: TEAM,
        sessionMfaVerified: false,
      }),
    ).resolves.toBe(PERSONAL);
    expect(resolvePersonalOrganizationPublicId).toHaveBeenCalledWith({ ownerUserInternalId: 1 });
  });

  it('answers no organization when the personal organization requires 2FA too', async () => {
    requiring(TEAM, PERSONAL);
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: TEAM,
        sessionMfaVerified: false,
      }),
    ).resolves.toBeUndefined();
  });

  it('answers no organization when the personal organization is the one that requires 2FA', async () => {
    requiring(PERSONAL);
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: PERSONAL,
        sessionMfaVerified: false,
      }),
    ).resolves.toBeUndefined();
  });

  it('answers no organization when the person has no personal organization', async () => {
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue(undefined);
    await expect(
      withoutUnmetOrganizationMfa({
        userId: 1,
        organizationPublicId: TEAM,
        sessionMfaVerified: false,
      }),
    ).resolves.toBeUndefined();
  });
});
