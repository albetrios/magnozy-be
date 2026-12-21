import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestNotification } from '@/tests/factories/notification.factory.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import {
  seedPermissions,
  createRoleWithPermissions,
  createMembership,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';

const PERMISSIONS = ['notify:read'];

describe('Notification Sub-Domain — Integration', () => {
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
    await seedPermissions(PERMISSIONS);
  });

  async function createAuthorizedContext() {
    const user = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: user.id });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: PERMISSIONS,
    });
    await createMembership({
      userId: user.id,
      organizationId: organization.id,
      roleId: role.id,
    });
    const token = await generateTestToken({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    return { user, organization, token };
  }

  it('returns 401 without authentication', async () => {
    const response = await injectUnauthenticated(app, {
      method: 'GET',
      url: testApiPath('/notify/notifications'),
    });
    expect(response.statusCode).toBe(401);
  });

  it('returns 200 for authorized notification list', async () => {
    const { token } = await createAuthorizedContext();
    const response = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath('/notify/notifications'),
      token,
    });
    expect(response.statusCode).toBe(200);
  });

  /**
   * `POST /notify/notifications/mark-all-read` was the worst-covered route in the domain: it
   * declares 200, and the only HTTP case anywhere was a 401. The `updated_count` payload was
   * proven in the controller unit and again in the repository DB unit — but nothing proved the
   * route wiring between the two, which is exactly where a status-policy or serializer
   * regression would land.
   */
  describe('POST /api/v1/notify/notifications/mark-all-read', () => {
    it('returns 200 with updated_count matching the rows marked', async () => {
      const { user, organization, token } = await createAuthorizedContext();
      for (let index = 0; index < 3; index += 1) {
        await createTestNotification({
          userId: user.id,
          organizationId: organization.id,
          title: `Unread ${String(index)}`,
        });
      }

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token,
      });

      // 200 is the method→status policy for POST, enforced by the middleware rewrite — this is
      // the only place it is observed for this route.
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data?: { updated_count?: number } };
      expect(body.data?.updated_count).toBe(3);
    });

    it('returns 200 with updated_count 0 when nothing is unread', async () => {
      const { token } = await createAuthorizedContext();

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token,
      });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data?: { updated_count?: number } };
      expect(body.data?.updated_count).toBe(0);
    });

    it('counts only the caller-owned notifications', async () => {
      // markAllReadForUser is user-scoped. A count that leaked another user's rows would be a
      // cross-tenant read surfacing as a number.
      const { user, organization, token } = await createAuthorizedContext();
      const otherUser = await createTestUser({ email: `other-${Date.now()}@test.com` });
      await createTestNotification({ userId: user.id, organizationId: organization.id });
      await createTestNotification({ userId: otherUser.id, organizationId: organization.id });
      await createTestNotification({ userId: otherUser.id, organizationId: organization.id });

      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token,
      });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data?: { updated_count?: number } };
      expect(body.data?.updated_count).toBe(1);
    });

    it('is effectively idempotent — a second call reports nothing left to mark', async () => {
      const { user, organization, token } = await createAuthorizedContext();
      await createTestNotification({ userId: user.id, organizationId: organization.id });

      const first = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token,
      });
      const second = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token,
      });

      expect((first.json() as { data?: { updated_count?: number } }).data?.updated_count).toBe(1);
      expect((second.json() as { data?: { updated_count?: number } }).data?.updated_count).toBe(0);
    });

    it('returns 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
      });
      expect(response.statusCode).toBe(401);
    });
  });

  /**
   * Bug 31 (QA round 2, INS-3): the bell answered for the person in every team. The list, the
   * unread count and mark-all-read now take the open team from the signed `org` claim and keep
   * only that team's notices plus the person's notices with no team.
   */
  describe('the bell answers only for the open team (bug 31)', () => {
    async function createTwoTeamContext() {
      const { user, organization: teamA, token: tokenA } = await createAuthorizedContext();
      const teamB = await createTestOrganization({ ownerUserId: user.id });
      const roleB = await createRoleWithPermissions({
        organizationId: teamB.id,
        permissionCodes: PERMISSIONS,
      });
      await createMembership({ userId: user.id, organizationId: teamB.id, roleId: roleB.id });
      const tokenB = await generateTestToken({
        userId: user.public_id,
        organizationPublicId: teamB.public_id,
      });
      for (const title of ['Team A one', 'Team A two', 'Team A three']) {
        await createTestNotification({ userId: user.id, organizationId: teamA.id, title });
      }
      await createTestNotification({ userId: user.id, organizationId: teamB.id, title: 'Team B' });
      await createTestNotification({ userId: user.id, organizationId: null, title: 'No team' });
      const tokenNoTeam = await generateTestToken({ userId: user.public_id });
      return { tokenA, tokenB, tokenNoTeam };
    }

    it('lists only the open team and the no-team notices', async () => {
      const { tokenB } = await createTwoTeamContext();

      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/notify/notifications'),
        token: tokenB,
      });

      expect(response.statusCode, response.body).toBe(200);
      const titles = (response.json() as { data: { title: string }[] }).data.map(
        (notification) => notification.title,
      );
      expect(titles.sort()).toEqual(['No team', 'Team B']);
    });

    it('counts only the open team and the no-team unread notices', async () => {
      const { tokenB } = await createTwoTeamContext();

      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/notify/notifications/unread-count'),
        token: tokenB,
      });

      expect(response.statusCode, response.body).toBe(200);
      expect((response.json() as { data: { count: number } }).data.count).toBe(2);
    });

    it('never serves the count cached in one team to another team', async () => {
      // Team A's count (3 + the no-team one) is read first and cached for the user; switching to
      // Team B must recount, not hand Team B the cached 4.
      const { tokenA, tokenB } = await createTwoTeamContext();
      const readCount = async (token: string) => {
        const response = await injectAuthenticated(app, {
          method: 'GET',
          url: testApiPath('/notify/notifications/unread-count'),
          token,
        });
        expect(response.statusCode, response.body).toBe(200);
        return (response.json() as { data: { count: number } }).data.count;
      };

      expect(await readCount(tokenA)).toBe(4);
      expect(await readCount(tokenB)).toBe(2);
    });

    it('answers only for the no-team notices when no team is open', async () => {
      const { tokenA, tokenNoTeam } = await createTwoTeamContext();

      const list = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/notify/notifications'),
        token: tokenNoTeam,
      });
      expect(list.statusCode, list.body).toBe(200);
      expect(
        (list.json() as { data: { title: string }[] }).data.map(
          (notification) => notification.title,
        ),
      ).toEqual(['No team']);

      const count = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/notify/notifications/unread-count'),
        token: tokenNoTeam,
      });
      expect(count.statusCode, count.body).toBe(200);
      expect((count.json() as { data: { count: number } }).data.count).toBe(1);

      const markAll = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token: tokenNoTeam,
      });
      expect(markAll.statusCode, markAll.body).toBe(200);
      expect((markAll.json() as { data: { updated_count: number } }).data.updated_count).toBe(1);

      const teamACount = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/notify/notifications/unread-count'),
        token: tokenA,
      });
      expect(teamACount.statusCode, teamACount.body).toBe(200);
      expect((teamACount.json() as { data: { count: number } }).data.count).toBe(3);
    });

    it('marks only the open team and the no-team notices read, leaving the other team unread', async () => {
      const { tokenA, tokenB } = await createTwoTeamContext();

      const markAll = await injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath('/notify/notifications/mark-all-read'),
        token: tokenB,
      });
      expect(markAll.statusCode, markAll.body).toBe(200);
      expect((markAll.json() as { data: { updated_count: number } }).data.updated_count).toBe(2);

      const teamAList = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/notify/notifications'),
        token: tokenA,
      });
      const teamANotifications = (
        teamAList.json() as { data: { title: string; is_read: boolean }[] }
      ).data.filter((notification) => notification.title.startsWith('Team A'));
      expect(teamANotifications).toHaveLength(3);
      expect(teamANotifications.every((notification) => !notification.is_read)).toBe(true);
    });
  });
});
