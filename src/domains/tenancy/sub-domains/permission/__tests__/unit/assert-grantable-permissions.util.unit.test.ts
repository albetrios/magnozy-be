import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '@/shared/errors/index.js';
import {
  assertCallerCanGrantPermissionCodes,
  assertCallerHoldsMemberPermissionCodes,
  holdsEveryPermissionCode,
  resolveCallerHeldPermissionCodes,
  resolveGrantablePermissionCodes,
} from '@/domains/tenancy/sub-domains/permission/assert-grantable-permissions.util.js';

/** The permission catalog this suite pretends the database holds. */
const CATALOG_CODES = [
  'api-key:manage',
  'api-key:read',
  'organization:delete',
  'organization:read',
];

function buildCollaborators(heldCodes: string[]) {
  const authorizationService = {
    resolveUserOrganizationPermissionsFromDatabase: vi.fn().mockResolvedValue(heldCodes),
  };
  const permissionRepository = {
    findAll: vi.fn().mockResolvedValue(CATALOG_CODES.map((code) => ({ code }))),
  };
  return {
    authorizationService,
    permissionRepository,
    collaborators: {
      authorizationService: authorizationService as never,
      permissionRepository: permissionRepository as never,
    },
  };
}

describe('resolveGrantablePermissionCodes (change-sign-in AK4)', () => {
  it('returns the catalog limited to what the caller holds, sorted and without repeats', async () => {
    const { collaborators, authorizationService } = buildCollaborators([
      'organization:read',
      'api-key:manage',
      'not-in-catalog:anything',
      'api-key:manage',
    ]);

    const grantable = await resolveGrantablePermissionCodes({
      ...collaborators,
      callerUserPublicId: 'usr_caller',
      organizationPublicId: 'org_active',
    });

    expect(grantable).toEqual(['api-key:manage', 'organization:read']);
    // Read straight from the database, never the five-minute permission cache (sec-r5-L3).
    expect(
      authorizationService.resolveUserOrganizationPermissionsFromDatabase,
    ).toHaveBeenCalledWith({ userPublicId: 'usr_caller', organizationPublicId: 'org_active' });
  });

  it('returns an empty list for a caller who holds nothing in the catalog', async () => {
    const { collaborators } = buildCollaborators(['not-in-catalog:anything']);

    await expect(
      resolveGrantablePermissionCodes({
        ...collaborators,
        callerUserPublicId: 'usr_caller',
        organizationPublicId: 'org_active',
      }),
    ).resolves.toEqual([]);
  });
});

describe('assertCallerCanGrantPermissionCodes over the grantable set', () => {
  it('passes a request fully inside the grantable set', async () => {
    const { collaborators } = buildCollaborators(['api-key:read', 'organization:read']);

    await expect(
      assertCallerCanGrantPermissionCodes({
        ...collaborators,
        callerUserPublicId: 'usr_caller',
        organizationPublicId: 'org_active',
        requestedPermissionCodes: ['organization:read'],
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses a held code missing from the catalog and a catalog code the caller lacks', async () => {
    const { collaborators } = buildCollaborators(['organization:read', 'invented:code']);

    for (const requested of ['invented:code', 'organization:delete']) {
      await expect(
        assertCallerCanGrantPermissionCodes({
          ...collaborators,
          callerUserPublicId: 'usr_caller',
          organizationPublicId: 'org_active',
          requestedPermissionCodes: [requested],
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('refuses a caller with no acting user (an API key) without reading anything', async () => {
    const { collaborators, permissionRepository } = buildCollaborators(['organization:read']);

    await expect(
      assertCallerCanGrantPermissionCodes({
        ...collaborators,
        callerUserPublicId: undefined,
        organizationPublicId: 'org_active',
        requestedPermissionCodes: ['organization:read'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(permissionRepository.findAll).not.toHaveBeenCalled();
  });
});

describe('the role-ordering rule (B2-11; one predicate for members and API keys — fix-lane-seven-edge-cases AK1)', () => {
  it('holdsEveryPermissionCode: every required code held, an empty requirement always met', () => {
    const held = new Set(['api-key:manage', 'api-key:read']);
    expect(holdsEveryPermissionCode({ held, required: ['api-key:read'] })).toBe(true);
    expect(
      holdsEveryPermissionCode({ held, required: ['api-key:read', 'organization:delete'] }),
    ).toBe(false);
    expect(holdsEveryPermissionCode({ held: new Set(), required: [] })).toBe(true);
  });

  it("resolveCallerHeldPermissionCodes: an API key's scopes without a read, a user's codes from the database, nothing for neither", async () => {
    const { collaborators, authorizationService } = buildCollaborators(['organization:read']);
    const read = (caller: { callerUserPublicId?: string; callerApiKeyScopes?: string[] }) =>
      resolveCallerHeldPermissionCodes({
        authorizationService: collaborators.authorizationService,
        callerUserPublicId: caller.callerUserPublicId,
        callerApiKeyScopes: caller.callerApiKeyScopes,
        organizationPublicId: 'org_active',
      });

    expect([...(await read({ callerApiKeyScopes: ['api-key:read'] }))]).toEqual(['api-key:read']);
    expect(
      authorizationService.resolveUserOrganizationPermissionsFromDatabase,
    ).not.toHaveBeenCalled();
    expect([...(await read({ callerUserPublicId: 'usr_caller' }))]).toEqual(['organization:read']);
    expect([...(await read({}))]).toEqual([]);
  });

  it('assertCallerHoldsMemberPermissionCodes refuses a member who holds a code the caller lacks', async () => {
    const { collaborators } = buildCollaborators(['api-key:read']);
    const assertOver = (memberPermissionCodes: string[]) =>
      assertCallerHoldsMemberPermissionCodes({
        authorizationService: collaborators.authorizationService,
        callerUserPublicId: 'usr_caller',
        callerApiKeyScopes: undefined,
        organizationPublicId: 'org_active',
        memberPermissionCodes,
      });

    await expect(assertOver(['api-key:read'])).resolves.toBeUndefined();
    await expect(assertOver(['api-key:read', 'organization:delete'])).rejects.toMatchObject({
      messageKey: 'errors:cannotManageMemberWithPermissionsNotHeld',
    });
  });
});
