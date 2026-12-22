import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError } from '@/shared/errors/index.js';
import {
  assertCallerCanGrantPermissionCodes,
  resolveGrantablePermissionCodes,
} from '@/domains/tenancy/sub-domains/permission/assert-grantable-permissions.util.js';

/** What the creator may grant now — the default a create without `scopes` gets (AK4). */
const GRANTABLE_CODES = ['api-key:manage', 'api-key:read', 'organization:read'];

// The grant guard has its own tests; here it is a no-op so we focus on lifecycle flow (and on
// which guard runs with what). The role-ordering predicate runs for real — it is the rule behind
// both the 403 and `can_manage` (fix-lane-seven-edge-cases AK1–AK2).
vi.mock(
  '@/domains/tenancy/sub-domains/permission/assert-grantable-permissions.util.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    assertCallerCanGrantPermissionCodes: vi.fn().mockResolvedValue(undefined),
    resolveGrantablePermissionCodes: vi.fn(),
  }),
);

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // Blanket maintenance passthrough: services this suite touches (directly or via
    // cross-domain imports) may enter maintenance contexts (tombstoning, admin reads) —
    // the real wrapper opens a database.transaction() and CI's unit lane has no Postgres.
    withMaintenanceDatabaseContext: vi.fn(
      async ({ scope: _scope, callback }: { scope: unknown; callback: () => Promise<unknown> }) =>
        callback(),
    ),
    withAppDatabaseContext: vi.fn(
      async ({ scope: _scope, callback }: { scope: unknown; callback: () => Promise<unknown> }) =>
        callback(),
    ),
  };
});

// Passthrough serializer (its own no-secret unit test covers shaping); keep the focus on the service.
vi.mock(
  '@/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.serializer.js',
  () => ({
    serializeOrganizationApiKey: ({
      row,
      can_manage,
    }: {
      row: { public_id: string };
      can_manage: boolean;
    }) => ({
      id: row.public_id,
      ...row,
      can_manage,
    }),
  }),
);

import { OrganizationApiKeyService } from '@/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.service.js';
import {
  PRINCIPAL_SCOPE,
  type OrganizationPrincipalDatabaseScope,
} from '@/infrastructure/database/contexts/database-context.js';

const ORG = { id: 1, public_id: 'org_public' };
const KEY_ROW = {
  public_id: 'apikey_public',
  name: 'CI Key',
  key_prefix: 'ak_12345',
  scopes: ['api-key:read'],
  status: 'ACTIVE',
  created_by_user_id: 7,
};

/** What the key's creator (user 7) holds in the organization now. */
const CREATOR_CODES = ['api-key:read', 'api-key:manage', 'organization:delete'];

function buildService() {
  const organizationRepository = {
    findByPublicId: vi.fn().mockResolvedValue(ORG),
    resolveUserIdByPublicId: vi.fn().mockResolvedValue(42),
    resolveUserPublicIdByInternalId: vi.fn().mockResolvedValue('creator_public'),
  };
  const apiKeyRepository = {
    findByOrganizationId: vi.fn().mockResolvedValue({ items: [KEY_ROW], next_cursor: null }),
    findByPublicId: vi.fn().mockResolvedValue(KEY_ROW),
    findByPublicIdForUpdate: vi.fn().mockResolvedValue(KEY_ROW),
    // sec-r5-followup-ratelimit-dos-1: create() now consults this guard
    // before insert. Default to 0 so existing tests still reach the create
    // path; the cap regression lives in `per-organization-row-caps.unit.test.ts`.
    countActiveByOrganization: vi.fn().mockResolvedValue(0),
    // audit-#8: per-organization creation quota advisory lock (no-op in unit tests).
    acquireCreationQuotaLock: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue(KEY_ROW),
    update: vi.fn().mockResolvedValue({ ...KEY_ROW, name: 'Renamed' }),
    softDelete: vi.fn().mockResolvedValue(KEY_ROW),
  };
  const authorizationService = {
    resolveUserOrganizationPermissions: vi.fn().mockResolvedValue([]),
    resolveUserOrganizationPermissionsFromDatabase: vi.fn().mockResolvedValue(CREATOR_CODES),
  };
  const service = new OrganizationApiKeyService(
    organizationRepository as never,
    apiKeyRepository as never,
    authorizationService as never,
    { findAll: vi.fn().mockResolvedValue([]) } as never,
  );
  return { service, organizationRepository, apiKeyRepository, authorizationService };
}

const asScope = (organizationPublicId: string) =>
  PRINCIPAL_SCOPE.REQUEST({
    organizationPublicId,
  }) as OrganizationPrincipalDatabaseScope;

describe('OrganizationApiKeyService lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveGrantablePermissionCodes).mockResolvedValue(GRANTABLE_CODES);
  });

  describe('list', () => {
    it('throws NotFoundError when the organization is missing', async () => {
      const { service, organizationRepository } = buildService();
      organizationRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.list({ scope: asScope('org_public'), query: {} }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('returns serialized items for the organization', async () => {
      const { service, apiKeyRepository } = buildService();
      const result = await service.list({ scope: asScope('org_public'), query: {} });
      expect(apiKeyRepository.findByOrganizationId).toHaveBeenCalledWith(ORG.id, expect.anything());
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({ id: 'apikey_public' });
    });

    it("sets can_manage per key from the role ordering, reading each creator and the caller's codes once (AK1)", async () => {
      const { service, apiKeyRepository, organizationRepository, authorizationService } =
        buildService();
      apiKeyRepository.findByOrganizationId.mockResolvedValueOnce({
        items: [
          { ...KEY_ROW, public_id: 'owner_key_one', created_by_user_id: 7 },
          { ...KEY_ROW, public_id: 'owner_key_two', created_by_user_id: 7 },
          { ...KEY_ROW, public_id: 'own_key', created_by_user_id: 8 },
          { ...KEY_ROW, public_id: 'orphan_key', created_by_user_id: null },
        ],
        next_cursor: null,
      });
      organizationRepository.resolveUserPublicIdByInternalId.mockImplementation(
        async (userId: number) => (userId === 7 ? 'creator_public' : 'caller_public'),
      );
      // The creator holds CREATOR_CODES; the caller (a manager) only the two key codes.
      authorizationService.resolveUserOrganizationPermissionsFromDatabase.mockImplementation(
        async ({ userPublicId }: { userPublicId: string }) =>
          userPublicId === 'creator_public' ? CREATOR_CODES : ['api-key:read', 'api-key:manage'],
      );

      const result = await service.list({
        scope: PRINCIPAL_SCOPE.REQUEST({
          organizationPublicId: 'org_public',
          userPublicId: 'caller_public',
        }) as OrganizationPrincipalDatabaseScope,
        query: {},
      });

      expect(result.items.map((item) => [(item as { id: string }).id, item.can_manage])).toEqual([
        ['owner_key_one', false],
        ['owner_key_two', false],
        ['own_key', true],
        ['orphan_key', true],
      ]);
      // Creator 7 once, creator 8 once; the caller's own codes once.
      expect(organizationRepository.resolveUserPublicIdByInternalId).toHaveBeenCalledTimes(2);
      expect(
        authorizationService.resolveUserOrganizationPermissionsFromDatabase,
      ).toHaveBeenCalledTimes(2);
    });
  });

  describe('getByPublicId', () => {
    it('throws NotFoundError when the organization is missing', async () => {
      const { service, organizationRepository } = buildService();
      organizationRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.getByPublicId({ scope: asScope('org_public'), api_key_public_id: 'apikey_public' }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('throws NotFoundError when the key is missing', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.getByPublicId({ scope: asScope('org_public'), api_key_public_id: 'missing' }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('returns the serialized key', async () => {
      const { service } = buildService();
      const result = await service.getByPublicId({
        scope: asScope('org_public'),
        api_key_public_id: 'apikey_public',
      });
      expect(result).toMatchObject({ id: 'apikey_public' });
    });

    it("answers can_manage true for an API key caller whose scopes hold every code of the key's creator, false otherwise (AK1)", async () => {
      const { service } = buildService();
      const read = (callerApiKeyScopes: readonly string[]) =>
        service.getByPublicId({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          options: { callerApiKeyScopes },
        });
      expect((await read(CREATOR_CODES)).can_manage).toBe(true);
      expect((await read(['api-key:manage'])).can_manage).toBe(false);
    });
  });

  describe('create', () => {
    const body = { name: 'CI Key', scopes: ['api-key:read'] };

    it('throws NotFoundError when the organization is missing', async () => {
      const { service, organizationRepository } = buildService();
      organizationRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.create({
          scope: asScope('org_public'),
          body,
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('sec-T1: blocks create (and mints no key) when the scope-grant guard denies escalation', async () => {
      // An api key is a bearer credential: scopes exceeding the caller's own permissions must be
      // refused BEFORE the key is minted. The guard runs first; when it throws, create must abort
      // and never persist a key. (The lifecycle mock normally no-ops the guard — make it deny here.)
      const { service, apiKeyRepository } = buildService();
      vi.mocked(assertCallerCanGrantPermissionCodes).mockRejectedValueOnce(
        new ForbiddenError('errors:cannotGrantPermissionNotHeld'),
      );

      await expect(
        service.create({
          scope: asScope('org_public'),
          body: { name: 'Escalation Key', scopes: ['organization:delete'] },
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(apiKeyRepository.create).not.toHaveBeenCalled();
    });

    it('generates a one-time raw key, hashes it, and persists hash+prefix (no expiry by default)', async () => {
      const { service, apiKeyRepository } = buildService();
      const result = await service.create({
        scope: asScope('org_public'),
        body,
        created_by_user_public_id: 'user_public',
      });

      expect(result.raw_key).toMatch(/^ak_[0-9a-f]+$/);
      const createArg = apiKeyRepository.create.mock.calls[0]![0] as Record<string, unknown>;
      expect(createArg.expires_at).toBeNull();
      // Persisted hash is the sha256 of the raw key, never the raw key itself.
      expect(createArg.key_hash).not.toBe(result.raw_key);
      expect(createArg.key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(result.raw_key.startsWith(createArg.key_prefix as string)).toBe(true);
    });

    it('sets an expiry roughly expires_in_days in the future when provided', async () => {
      const { service, apiKeyRepository } = buildService();
      await service.create({
        scope: asScope('org_public'),
        body: { ...body, expires_in_days: 30 },
        created_by_user_public_id: 'user_public',
      });
      const createArg = apiKeyRepository.create.mock.calls[0]![0] as { expires_at: Date | null };
      expect(createArg.expires_at).toBeInstanceOf(Date);
      const daysOut = (createArg.expires_at!.getTime() - Date.now()) / 86_400_000;
      expect(daysOut).toBeGreaterThan(29);
      expect(daysOut).toBeLessThan(31);
    });

    describe('scopes left out (change-sign-in AK4)', () => {
      it('stores everything the creator may grant, runs the grant check on it, and says it defaulted', async () => {
        const { service, apiKeyRepository } = buildService();
        const result = await service.create({
          scope: asScope('org_public'),
          body: { name: 'Default Key' },
          created_by_user_public_id: 'user_public',
        });

        expect(resolveGrantablePermissionCodes).toHaveBeenCalledWith(
          expect.objectContaining({
            callerUserPublicId: 'user_public',
            organizationPublicId: 'org_public',
          }),
        );
        const createArg = apiKeyRepository.create.mock.calls[0]![0] as { scopes: string[] };
        expect(createArg.scopes).toEqual(GRANTABLE_CODES);
        // The grant check still runs on the final list.
        expect(assertCallerCanGrantPermissionCodes).toHaveBeenCalledWith(
          expect.objectContaining({ requestedPermissionCodes: GRANTABLE_CODES }),
        );
        expect(result.scopes_defaulted).toBe(true);
      });

      it('refuses (403, no key) when the default comes out empty — never a key without scopes', async () => {
        const { service, apiKeyRepository } = buildService();
        vi.mocked(resolveGrantablePermissionCodes).mockResolvedValueOnce([]);

        const attempt = service.create({
          scope: asScope('org_public'),
          body: { name: 'Empty Default Key' },
          created_by_user_public_id: 'user_public',
        });
        await expect(attempt).rejects.toBeInstanceOf(ForbiddenError);
        await expect(attempt).rejects.toMatchObject({
          messageKey: 'errors:cannotGrantPermissionNotHeld',
        });
        expect(apiKeyRepository.create).not.toHaveBeenCalled();
      });

      it('does not resolve a default when scopes are sent', async () => {
        const { service, apiKeyRepository } = buildService();
        const result = await service.create({
          scope: asScope('org_public'),
          body,
          created_by_user_public_id: 'user_public',
        });

        expect(resolveGrantablePermissionCodes).not.toHaveBeenCalled();
        const createArg = apiKeyRepository.create.mock.calls[0]![0] as { scopes: string[] };
        expect(createArg.scopes).toEqual(['api-key:read']);
        expect(result.scopes_defaulted).toBe(false);
      });
    });
  });

  describe('update', () => {
    it('throws NotFoundError when the organization is missing', async () => {
      const { service, organizationRepository } = buildService();
      organizationRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { name: 'X' },
          updated_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('throws NotFoundError when the key does not exist', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(null);
      await expect(
        service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'missing',
          body: { name: 'X' },
          updated_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('throws NotFoundError when the update writes no row', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.update.mockResolvedValueOnce(null);
      await expect(
        service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { name: 'X' },
          updated_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('returns the serialized updated key', async () => {
      const { service } = buildService();
      const result = await service.update({
        scope: asScope('org_public'),
        api_key_public_id: 'apikey_public',
        body: { name: 'X' },
        updated_by_user_public_id: 'user_pub',
      });
      // It passed the role ordering, so the caller may manage it (AK1).
      expect(result).toMatchObject({ name: 'Renamed', can_manage: true });
    });

    describe('reactivating a revoked key is a fresh grant of its scopes', () => {
      const REVOKED_ROW = { ...KEY_ROW, status: 'REVOKED', scopes: ['organization:delete'] };

      it('runs the grant guard over the key scopes for the acting user', async () => {
        const { service, apiKeyRepository } = buildService();
        apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(REVOKED_ROW);
        vi.mocked(assertCallerCanGrantPermissionCodes).mockClear();

        await service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { status: 'ACTIVE' },
          updated_by_user_public_id: 'user_pub',
        });

        expect(assertCallerCanGrantPermissionCodes).toHaveBeenCalledWith(
          expect.objectContaining({
            callerUserPublicId: 'user_pub',
            organizationPublicId: 'org_public',
            requestedPermissionCodes: ['organization:delete'],
          }),
        );
        expect(apiKeyRepository.update).toHaveBeenCalled();
      });

      it('refuses (and writes nothing) when the caller cannot grant every scope on the key', async () => {
        const { service, apiKeyRepository } = buildService();
        apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(REVOKED_ROW);
        vi.mocked(assertCallerCanGrantPermissionCodes).mockRejectedValueOnce(
          new ForbiddenError('errors:cannotGrantPermissionNotHeld'),
        );

        await expect(
          service.update({
            scope: asScope('org_public'),
            api_key_public_id: 'apikey_public',
            body: { status: 'ACTIVE' },
            updated_by_user_public_id: 'user_pub',
          }),
        ).rejects.toBeInstanceOf(ForbiddenError);
        expect(apiKeyRepository.update).not.toHaveBeenCalled();
      });

      it('passes no acting user for an API-key principal, so the guard refuses it', async () => {
        const { service, apiKeyRepository } = buildService();
        apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(REVOKED_ROW);
        vi.mocked(assertCallerCanGrantPermissionCodes).mockClear();

        await service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { status: 'ACTIVE' },
          updated_by_user_public_id: undefined,
          // Its scopes cover the key's creator, so the role ordering lets it reach the grant guard.
          options: { callerApiKeyScopes: CREATOR_CODES },
        });

        expect(assertCallerCanGrantPermissionCodes).toHaveBeenCalledWith(
          expect.objectContaining({ callerUserPublicId: undefined }),
        );
      });

      it('does not guard a rename, a revoke, or an already-active key', async () => {
        const { service, apiKeyRepository } = buildService();
        vi.mocked(assertCallerCanGrantPermissionCodes).mockClear();

        apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(REVOKED_ROW);
        await service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { name: 'X' },
          updated_by_user_public_id: 'user_pub',
        });
        apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(KEY_ROW);
        await service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { status: 'REVOKED' },
          updated_by_user_public_id: 'user_pub',
        });
        apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(KEY_ROW);
        await service.update({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          body: { status: 'ACTIVE' },
          updated_by_user_public_id: 'user_pub',
        });

        expect(assertCallerCanGrantPermissionCodes).not.toHaveBeenCalled();
      });
    });
  });

  describe('delete', () => {
    it('throws NotFoundError when the organization is missing', async () => {
      const { service, organizationRepository } = buildService();
      organizationRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.delete({ scope: asScope('org_public'), api_key_public_id: 'apikey_public' }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('throws NotFoundError when the soft-delete matches no row', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.softDelete.mockResolvedValueOnce(null);
      await expect(
        service.delete({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          options: { callerApiKeyScopes: CREATOR_CODES },
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('soft-deletes the key', async () => {
      const { service, apiKeyRepository } = buildService();
      await expect(
        service.delete({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          options: { callerApiKeyScopes: CREATOR_CODES },
        }),
      ).resolves.toBeUndefined();
      expect(apiKeyRepository.softDelete).toHaveBeenCalledWith('apikey_public', ORG.id);
    });

    it("holds the caller to role ordering over the key's creator before deleting: 403 api_key_creator_outranks_caller (B2-11, AK2)", async () => {
      const { service, apiKeyRepository, authorizationService } = buildService();
      await expect(
        service.delete({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          options: { callerApiKeyScopes: ['api-key:manage'] },
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        messageKey: 'errors:apiKeyCreatorOutranksCaller',
        reason: 'api_key_creator_outranks_caller',
      });
      expect(
        authorizationService.resolveUserOrganizationPermissionsFromDatabase,
      ).toHaveBeenCalledWith({
        userPublicId: 'creator_public',
        organizationPublicId: 'org_public',
      });
      expect(apiKeyRepository.softDelete).not.toHaveBeenCalled();
    });

    it("deletes when the caller's scopes hold every code of the key's creator (B2-11)", async () => {
      const { service, apiKeyRepository } = buildService();
      await service.delete({
        scope: asScope('org_public'),
        api_key_public_id: 'apikey_public',
        options: { callerApiKeyScopes: CREATOR_CODES },
      });
      expect(apiKeyRepository.softDelete).toHaveBeenCalled();
    });

    it('skips role ordering for a key whose creator is gone', async () => {
      const { service, apiKeyRepository, organizationRepository } = buildService();
      apiKeyRepository.findByPublicId.mockResolvedValueOnce({
        ...KEY_ROW,
        created_by_user_id: null,
      });
      await service.delete({ scope: asScope('org_public'), api_key_public_id: 'apikey_public' });
      expect(organizationRepository.resolveUserPublicIdByInternalId).not.toHaveBeenCalled();
      expect(apiKeyRepository.softDelete).toHaveBeenCalled();
    });
  });

  describe('rotate', () => {
    it('throws NotFoundError when the organization is missing', async () => {
      const { service, organizationRepository } = buildService();
      organizationRepository.findByPublicId.mockResolvedValueOnce(null);
      await expect(
        service.rotate({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('throws NotFoundError when the key to rotate is missing', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce(null);
      await expect(
        service.rotate({
          scope: asScope('org_public'),
          api_key_public_id: 'missing',
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it('throws ConflictError when a concurrent rotate already retired the key', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.softDelete.mockResolvedValueOnce(null);
      await expect(
        service.rotate({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(apiKeyRepository.create).not.toHaveBeenCalled();
    });

    it('retires the old key and mints exactly one replacement', async () => {
      const { service, apiKeyRepository } = buildService();
      const result = await service.rotate({
        scope: asScope('org_public'),
        api_key_public_id: 'apikey_public',
        created_by_user_public_id: 'user_public',
      });
      expect(apiKeyRepository.softDelete).toHaveBeenCalledWith('apikey_public', ORG.id);
      expect(apiKeyRepository.create).toHaveBeenCalledTimes(1);
      expect(result.raw_key).toMatch(/^ak_/);
      // Rotation copies the old key's scopes (AK6); it never falls back to the default.
      const createArg = apiKeyRepository.create.mock.calls[0]![0] as { scopes: string[] };
      expect(createArg.scopes).toEqual(KEY_ROW.scopes);
      expect(resolveGrantablePermissionCodes).not.toHaveBeenCalled();
      expect(result.scopes_defaulted).toBe(false);
    });

    it('carries the replaced key expiry forward so a time-boxed key stays time-boxed', async () => {
      const { service, apiKeyRepository } = buildService();
      // Still in the future whenever the suite runs: an expired key is not rotated (AK3).
      const originalExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce({
        ...KEY_ROW,
        expires_at: originalExpiry,
      });

      await service.rotate({
        scope: asScope('org_public'),
        api_key_public_id: 'apikey_public',
        created_by_user_public_id: 'user_public',
      });

      const createArg = apiKeyRepository.create.mock.calls[0]![0] as { expires_at: Date | null };
      expect(createArg.expires_at).toEqual(originalExpiry);
    });

    it('refuses an expired key with 409 api_key_expired after the role ordering and retires nothing (#22, AK3)', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce({
        ...KEY_ROW,
        expires_at: new Date(Date.now() - 1000),
      });

      await expect(
        service.rotate({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        messageKey: 'errors:apiKeyExpired',
        reason: 'api_key_expired',
      });
      expect(apiKeyRepository.softDelete).not.toHaveBeenCalled();
      expect(apiKeyRepository.create).not.toHaveBeenCalled();
    });

    it('refuses a turned-off key with 409 api_key_revoked and retires nothing (bug 34, AK1)', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce({
        ...KEY_ROW,
        status: 'REVOKED',
      });

      await expect(
        service.rotate({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        messageKey: 'errors:apiKeyRevoked',
        reason: 'api_key_revoked',
      });
      expect(apiKeyRepository.softDelete).not.toHaveBeenCalled();
      expect(apiKeyRepository.create).not.toHaveBeenCalled();
    });

    it('answers api_key_expired for a key both expired and turned off: turning it on would not help (AK1)', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce({
        ...KEY_ROW,
        status: 'REVOKED',
        expires_at: new Date(Date.now() - 1000),
      });

      await expect(
        service.rotate({
          scope: asScope('org_public'),
          api_key_public_id: 'apikey_public',
          created_by_user_public_id: 'user_public',
        }),
      ).rejects.toMatchObject({ statusCode: 409, reason: 'api_key_expired' });
      expect(apiKeyRepository.softDelete).not.toHaveBeenCalled();
    });

    it('rotates a non-expiring key into another non-expiring key', async () => {
      const { service, apiKeyRepository } = buildService();
      apiKeyRepository.findByPublicIdForUpdate.mockResolvedValueOnce({
        ...KEY_ROW,
        expires_at: null,
      });

      await service.rotate({
        scope: asScope('org_public'),
        api_key_public_id: 'apikey_public',
        created_by_user_public_id: 'user_public',
      });

      const createArg = apiKeyRepository.create.mock.calls[0]![0] as { expires_at: Date | null };
      expect(createArg.expires_at).toBeNull();
    });
  });
});
