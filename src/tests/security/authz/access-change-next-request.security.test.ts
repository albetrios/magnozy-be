import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import {
  FREE_PLAN_FEATURES,
  STUDIO_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedAllPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { roles } from '@/domains/tenancy/sub-domains/member-roles/member-role.schema.js';
import { TENANCY_PERMISSIONS } from '@/domains/tenancy/tenancy.permissions.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { generateTestToken, generateTestTokenAndSession } from '@/tests/helpers/test-auth.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';

const OWNER_PERMISSIONS = [
  TENANCY_PERMISSIONS.MEMBERSHIP_READ,
  TENANCY_PERMISSIONS.MEMBERSHIP_UPDATE,
  TENANCY_PERMISSIONS.MEMBERSHIP_DELETE,
  'subscription:read',
];
const MEMBERS_PATH = testApiPath('/tenancy/organization/memberships');
const ENTITLEMENTS_PATH = testApiPath('/billing/entitlements');

/**
 * Access that is taken away or changed holds from the very next request.
 *
 * Every case first calls the route until the session, permission and MFA-policy caches are warm:
 * a cold cache reads the database and would prove nothing. The shared request path reads its rows
 * together and answers a read before its transaction ends, so these are the guarantees it must keep.
 */
describe('Security: an access change holds from the next request', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
  });

  async function createTeam() {
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    const ownerRole = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: OWNER_PERMISSIONS,
    });
    await createMembership({
      userId: owner.id,
      organizationId: organization.id,
      roleId: ownerRole.id,
    });
    const readerRole = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: [TENANCY_PERMISSIONS.MEMBERSHIP_READ],
    });
    const member = await createTestUser();
    const membership = await createMembership({
      userId: member.id,
      organizationId: organization.id,
      roleId: readerRole.id,
    });
    return {
      organization,
      member,
      membership,
      ownerToken: await generateTestToken({
        userId: owner.public_id,
        organizationPublicId: organization.public_id,
        stepUp: true,
      }),
      memberToken: await generateTestToken({
        userId: member.public_id,
        organizationPublicId: organization.public_id,
      }),
    };
  }

  /** Two calls: the first fills the caches, the second is served from them. */
  async function expectAllowedTwice(options: { url: string; token: string }): Promise<void> {
    for (let call = 0; call < 2; call += 1) {
      const response = await injectAuthenticated(app, options);
      expect(response.statusCode, response.body).toBe(200);
    }
  }

  it('refuses a member whose new role lost the permission', async () => {
    const { organization, membership, ownerToken, memberToken } = await createTeam();
    await expectAllowedTwice({ url: MEMBERS_PATH, token: memberToken });
    const emptyRole = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: [],
    });
    // Custom roles are off in this product: only a built-in role can be handed to a member.
    await getOperatorDatabase()
      .update(roles)
      .set({ is_system: true })
      .where(eq(roles.id, emptyRole.id));

    const change = await injectAuthenticated(app, {
      method: 'PATCH',
      url: `${MEMBERS_PATH}/${membership.public_id}`,
      token: ownerToken,
      payload: { role_ids: [emptyRole.public_id] },
    });
    expect(change.statusCode, change.body).toBe(200);

    const next = await injectAuthenticated(app, { url: MEMBERS_PATH, token: memberToken });
    expect(next.statusCode).toBe(403);
  });

  it('refuses a removed member', async () => {
    const { membership, ownerToken, memberToken } = await createTeam();
    await expectAllowedTwice({ url: MEMBERS_PATH, token: memberToken });

    const removal = await injectAuthenticated(app, {
      method: 'DELETE',
      url: `${MEMBERS_PATH}/${membership.public_id}?reason=not_needed`,
      token: ownerToken,
    });
    expect([200, 204], removal.body).toContain(removal.statusCode);

    const next = await injectAuthenticated(app, { url: MEMBERS_PATH, token: memberToken });
    expect([401, 403, 404]).toContain(next.statusCode);
  });

  it('refuses a session revoked from another device', async () => {
    const { member } = await createTeam();
    const current = await generateTestTokenAndSession({ userId: member.public_id });
    await seedRecentStepUpForTestUser(member.public_id, current.sessionPublicId);
    const revoked = await generateTestTokenAndSession({ userId: member.public_id });
    await expectAllowedTwice({ url: testApiPath('/users/me'), token: revoked.token });

    const revocation = await injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath(`/auth/me/sessions/${revoked.sessionPublicId}`),
      token: current.token,
    });
    expect([200, 204], revocation.body).toContain(revocation.statusCode);

    const next = await injectAuthenticated(app, {
      url: testApiPath('/users/me'),
      token: revoked.token,
    });
    expect(next.statusCode).toBe(401);
  });

  it('answers the features of a changed plan', async () => {
    const { organization, ownerToken } = await createTeam();
    const studio = await createTestPlan({ features: STUDIO_PLAN_FEATURES });
    const free = await createTestPlan({ features: FREE_PLAN_FEATURES });
    const subscription = await createTestSubscription({
      organizationId: organization.id,
      planId: studio.id,
    });
    await expectAllowedTwice({ url: ENTITLEMENTS_PATH, token: ownerToken });
    const readPlanId = async () => {
      const response = await injectAuthenticated(app, {
        url: ENTITLEMENTS_PATH,
        token: ownerToken,
      });
      return (response.json() as { data: { plan: { id: string } } }).data.plan.id;
    };
    await expect(readPlanId()).resolves.toBe(studio.public_id);

    await getOperatorDatabase()
      .update(subscriptions)
      .set({ plan_id: free.id })
      .where(eq(subscriptions.id, subscription.id));

    await expect(readPlanId()).resolves.toBe(free.public_id);
  });
});
