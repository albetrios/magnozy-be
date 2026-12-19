import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/domains/tenancy/sub-domains/organization/resolve-active-organization.js', () => ({
  resolveDefaultActiveOrganizationPublicId: vi.fn(),
  ensurePersonalOrganizationPublicId: vi.fn(),
  resolvePersonalOrganizationPublicId: vi.fn(),
}));

vi.mock(
  '@/domains/tenancy/sub-domains/organization/organization-settings/organization-mfa-policy.js',
  () => ({ organizationRequiresMfa: vi.fn().mockResolvedValue(false) }),
);

vi.mock('@/shared/utils/security/jwt.util.js', () => ({
  signAccessToken: vi.fn().mockResolvedValue('signed.jwt.token'),
}));

vi.mock('@/shared/utils/auth/global-admin-role.util.js', () => ({
  resolveAccessTokenRoleForUser: vi.fn().mockReturnValue('user'),
  resolveGlobalRoleForEmail: vi.fn().mockReturnValue(undefined),
}));

import { completeFirstFactorAuth } from '@/domains/auth/shared/complete-first-factor-auth.js';
import {
  resolveDefaultActiveOrganizationPublicId,
  ensurePersonalOrganizationPublicId,
  resolvePersonalOrganizationPublicId,
} from '@/domains/tenancy/sub-domains/organization/resolve-active-organization.js';
import { organizationRequiresMfa } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-mfa-policy.js';
import { signAccessToken } from '@/shared/utils/security/jwt.util.js';

const user = {
  id: 42,
  public_id: 'usr_test',
  email: 'test@example.com',
  status: 'ACTIVE',
  is_email_verified: true,
  is_mfa_enabled: false,
};

function buildServices({ organizationRequiringMfa = false } = {}) {
  return {
    organizationSettingsService: {
      userHasOrganizationRequiringMfa: vi.fn().mockResolvedValue(organizationRequiringMfa),
    } as never,
    mfaService: {
      createMfaSession: vi.fn().mockResolvedValue('mfa_session_token'),
      acceptTrustedDevice: vi.fn().mockResolvedValue(true),
    } as never,
    authSessionService: {
      createSessionForUser: vi
        .fn()
        .mockResolvedValue({ public_id: 'ses_test', refresh_secret: 'refresh_secret' }),
    } as never,
  };
}

describe('completeFirstFactorAuth — personal-organization self-heal (item #5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(signAccessToken).mockResolvedValue('signed.jwt.token');
    vi.mocked(organizationRequiresMfa).mockResolvedValue(false);
  });

  it('provisions a personal organization into the token when the user resolves to none and the caller opts in', async () => {
    vi.mocked(resolveDefaultActiveOrganizationPublicId).mockResolvedValue(undefined);
    vi.mocked(ensurePersonalOrganizationPublicId).mockResolvedValue('org_personalnew');

    await completeFirstFactorAuth({
      user,
      ipAddress: '127.0.0.1',
      ...buildServices(),
      ensurePersonalOrganizationOnMiss: true,
    });

    expect(ensurePersonalOrganizationPublicId).toHaveBeenCalledWith(
      expect.objectContaining({ id: user.id, public_id: user.public_id }),
    );
    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: 'org_personalnew' }),
    );
  });

  it('does NOT self-heal when the caller does not opt in (the email-code / pinned paths)', async () => {
    vi.mocked(resolveDefaultActiveOrganizationPublicId).mockResolvedValue(undefined);

    await completeFirstFactorAuth({
      user,
      ipAddress: '127.0.0.1',
      ...buildServices(),
    });

    expect(ensurePersonalOrganizationPublicId).not.toHaveBeenCalled();
    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: undefined }),
    );
  });

  it('does not self-heal when the user already resolves to an organization', async () => {
    vi.mocked(resolveDefaultActiveOrganizationPublicId).mockResolvedValue('org_existing');

    await completeFirstFactorAuth({
      user,
      ipAddress: '127.0.0.1',
      ...buildServices(),
      ensurePersonalOrganizationOnMiss: true,
    });

    expect(ensurePersonalOrganizationPublicId).not.toHaveBeenCalled();
    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: 'org_existing' }),
    );
  });
});

describe('completeFirstFactorAuth — a team that requires 2FA (#28 ACC-4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(signAccessToken).mockResolvedValue('signed.jwt.token');
    vi.mocked(resolveDefaultActiveOrganizationPublicId).mockResolvedValue('org_teamrequiresmfa');
    vi.mocked(organizationRequiresMfa).mockImplementation(
      async (organizationPublicId: string) => organizationPublicId === 'org_teamrequiresmfa',
    );
  });

  it('signs a person without 2FA in, with their personal organization in the token instead of the team', async () => {
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue('org_personal');
    const services = buildServices({ organizationRequiringMfa: true });

    const result = await completeFirstFactorAuth({ user, ipAddress: '127.0.0.1', ...services });

    expect(result).toMatchObject({
      access_token: 'signed.jwt.token',
      session_public_id: 'ses_test',
    });
    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: 'org_personal' }),
    );
    const mfaService = services.mfaService as unknown as {
      createMfaSession: ReturnType<typeof vi.fn>;
    };
    expect(mfaService.createMfaSession).not.toHaveBeenCalled();
  });

  it('leaves the token without an organization when the person has no personal organization', async () => {
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue(undefined);

    await completeFirstFactorAuth({ user, ipAddress: '127.0.0.1', ...buildServices() });

    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: undefined }),
    );
  });

  it('leaves the token without an organization when their personal organization requires 2FA too', async () => {
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue('org_personalmfa');
    vi.mocked(organizationRequiresMfa).mockResolvedValue(true);

    await completeFirstFactorAuth({ user, ipAddress: '127.0.0.1', ...buildServices() });

    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: undefined }),
    );
  });

  // Review of #28: the self-heal runs after the 2FA filter, so a person whose personal
  // organization was never made, and whose only organization is a 2FA team, gets the personal one.
  it('self-heals the personal organization when the 2FA filter left none (a passkey sign-in)', async () => {
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue(undefined);
    vi.mocked(ensurePersonalOrganizationPublicId).mockResolvedValue('org_personalnew');

    await completeFirstFactorAuth({
      user,
      ipAddress: '127.0.0.1',
      ...buildServices(),
      ensurePersonalOrganizationOnMiss: true,
    });

    expect(ensurePersonalOrganizationPublicId).toHaveBeenCalledTimes(1);
    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: 'org_personalnew' }),
    );
  });

  it('keeps a self-healed personal organization that itself requires 2FA out of the token', async () => {
    vi.mocked(resolvePersonalOrganizationPublicId).mockResolvedValue(undefined);
    vi.mocked(ensurePersonalOrganizationPublicId).mockResolvedValue('org_personalmfa');
    vi.mocked(organizationRequiresMfa).mockResolvedValue(true);

    await completeFirstFactorAuth({
      user,
      ipAddress: '127.0.0.1',
      ...buildServices(),
      ensurePersonalOrganizationOnMiss: true,
    });

    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: undefined }),
    );
  });

  it('still asks a person with 2FA for the code, even on a trusted device', async () => {
    const services = buildServices({ organizationRequiringMfa: true });

    const result = await completeFirstFactorAuth({
      user: { ...user, is_mfa_enabled: true },
      ipAddress: '127.0.0.1',
      trustedDeviceToken: 'trusted-device-token',
      ...services,
    });

    expect(result).toEqual({ mfa_required: true, mfa_session_token: 'mfa_session_token' });
    expect(signAccessToken).not.toHaveBeenCalled();
  });

  it('lets a person with 2FA skip the code on a trusted device when no organization requires it', async () => {
    vi.mocked(resolveDefaultActiveOrganizationPublicId).mockResolvedValue('org_existing');
    const services = buildServices({ organizationRequiringMfa: false });

    const result = await completeFirstFactorAuth({
      user: { ...user, is_mfa_enabled: true },
      ipAddress: '127.0.0.1',
      trustedDeviceToken: 'trusted-device-token',
      ...services,
    });

    expect(result).toMatchObject({ access_token: 'signed.jwt.token' });
    expect(signAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: 'org_existing' }),
    );
  });
});
