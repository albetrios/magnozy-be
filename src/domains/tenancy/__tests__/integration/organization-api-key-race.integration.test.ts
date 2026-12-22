import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createMembership,
  createRoleWithPermissions,
  seedAllPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { api_keys } from '@/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.schema.js';
import { TENANCY_PERMISSIONS } from '@/domains/tenancy/tenancy.permissions.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import {
  getOperatorDatabase,
  operatorQuery,
  waitForLockWait,
  withOperatorTransaction,
} from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { generateTestTokenAndSession } from '@/tests/helpers/test-auth.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';

type HttpResponse = Awaited<ReturnType<typeof injectAuthenticated>>;

/**
 * The API-key races of bug 34 (AK1), over HTTP on the real database: another unit holds the key's
 * row, the request queues behind it, and the holder commits only then. Rotate and PATCH must decide
 * on the row the holder left, not on the one that stood when the request arrived.
 */
describe('API key rotate and turn-on races — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
  });

  /** A key its maker may manage, stored with `scopes` as an earlier, wider role could leave them. */
  async function createKey({ scopes }: { scopes: string[] }) {
    const user = await createTestUser({ isEmailVerified: true });
    const organization = await createTestOrganization({ ownerUserId: user.id });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: [TENANCY_PERMISSIONS.API_KEY_READ, TENANCY_PERMISSIONS.API_KEY_MANAGE],
    });
    await createMembership({ userId: user.id, organizationId: organization.id, roleId: role.id });
    const { token, sessionPublicId } = await generateTestTokenAndSession({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');
    const created = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/tenancy/organization/api-keys'),
      token,
      payload: { name: 'Raced Key', scopes: [TENANCY_PERMISSIONS.API_KEY_READ] },
    });
    expect(created.statusCode, created.body).toBe(200);
    const apiKeyPublicId = (created.json() as { data: { api_key: { id: string } } }).data.api_key
      .id;
    await getOperatorDatabase()
      .update(api_keys)
      .set({ scopes })
      .where(eq(api_keys.public_id, apiKeyPublicId));
    const path = testApiPath(`/tenancy/organization/api-keys/${apiKeyPublicId}`);
    return {
      apiKeyPublicId,
      rotate: () => injectAuthenticated(app, { method: 'POST', url: `${path}/rotate`, token }),
      turnOn: () =>
        injectAuthenticated(app, {
          method: 'PATCH',
          url: path,
          token,
          payload: { status: 'ACTIVE' },
        }),
    };
  }

  /** Every stored key, retired ones included. */
  async function storedKeys() {
    const rows = await getOperatorDatabase()
      .select({
        public_id: api_keys.public_id,
        status: api_keys.status,
        deleted_at: api_keys.deleted_at,
      })
      .from(api_keys);
    return rows.map((row) => ({
      public_id: row.public_id,
      status: row.status,
      isRetired: row.deleted_at !== null,
    }));
  }

  /**
   * Turns the key off in an open transaction, sends the requests one after the other so each queues
   * on the row, then commits and answers their responses. `isTurnedOff: false` only holds the row.
   */
  async function sendWhileRowIsHeld({
    apiKeyPublicId,
    isTurnedOff,
    requests,
  }: {
    apiKeyPublicId: string;
    isTurnedOff: boolean;
    requests: Array<() => Promise<HttpResponse>>;
  }): Promise<HttpResponse[]> {
    const sent: Array<Promise<HttpResponse>> = [];
    await withOperatorTransaction(async (transaction) => {
      await transaction`SELECT id FROM tenancy.api_keys WHERE public_id = ${apiKeyPublicId} FOR UPDATE`;
      if (isTurnedOff) {
        await transaction`UPDATE tenancy.api_keys SET status = 'REVOKED' WHERE public_id = ${apiKeyPublicId}`;
      }
      for (const request of requests) sent.push(request());
      await waitForLockWait({
        tableName: 'api_keys',
        failureMessage: 'no request waited on the API key row',
      });
      await expect
        .poll(
          async () => {
            const [row] = await operatorQuery<Array<{ waiting: number }>>`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND query LIKE '%api_keys%'`;
            return row?.waiting;
          },
          { timeout: 5_000 },
        )
        .toBe(requests.length);
    });
    return Promise.all(sent);
  }

  it('a rotate that waited behind a turn-off is refused (409 api_key_revoked) and makes no key', async () => {
    const { apiKeyPublicId, rotate } = await createKey({
      scopes: [TENANCY_PERMISSIONS.API_KEY_READ],
    });

    const [response] = await sendWhileRowIsHeld({
      apiKeyPublicId,
      isTurnedOff: true,
      requests: [rotate],
    });

    expect(response!.statusCode, response!.body).toBe(409);
    expect((response!.json() as { error: { reason?: string } }).error.reason).toBe(
      'api_key_revoked',
    );
    expect(await storedKeys()).toEqual([
      { public_id: apiKeyPublicId, status: 'REVOKED', isRetired: false },
    ]);
  });

  it('a turn-on that waited behind a turn-off still passes the grant check: 403, the key stays off', async () => {
    // The key holds a code its maker cannot grant now, so only the check stands in the way.
    const { apiKeyPublicId, turnOn } = await createKey({
      scopes: [TENANCY_PERMISSIONS.API_KEY_READ, TENANCY_PERMISSIONS.ORGANIZATION_DELETE],
    });

    const [response] = await sendWhileRowIsHeld({
      apiKeyPublicId,
      isTurnedOff: true,
      requests: [turnOn],
    });

    expect(response!.statusCode, response!.body).toBe(403);
    expect(await storedKeys()).toEqual([
      { public_id: apiKeyPublicId, status: 'REVOKED', isRetired: false },
    ]);
  });

  it('two rotates queued on the same key make exactly one new key', async () => {
    const { apiKeyPublicId, rotate } = await createKey({
      scopes: [TENANCY_PERMISSIONS.API_KEY_READ],
    });

    const responses = await sendWhileRowIsHeld({
      apiKeyPublicId,
      isTurnedOff: false,
      requests: [rotate, rotate],
    });

    const statuses = responses.map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    // The loser finds the key retired: gone (404), or a lost retire (409).
    expect(statuses.filter((status) => status === 404 || status === 409)).toHaveLength(1);
    const keys = await storedKeys();
    expect(keys).toHaveLength(2);
    expect(keys.filter((key) => !key.isRetired)).toEqual([
      { public_id: expect.not.stringMatching(apiKeyPublicId), status: 'ACTIVE', isRetired: false },
    ]);
  });
});
