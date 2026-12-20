import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { generateTestToken, generateTestTokenAndSession } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { users } from '@/domains/user/user.schema.js';
import { eq } from 'drizzle-orm';
import { MFA_AUTHENTICATION_METHOD } from '@/shared/utils/security/jwt.util.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import {
  seedPermissions,
  createRoleWithPermissions,
  createMembership,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { TENANCY_PERMISSIONS } from '@/domains/tenancy/tenancy.permissions.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import type { FastifyInstance } from 'fastify';

const TENANCY_PERMISSION_CODES = Object.values(TENANCY_PERMISSIONS);

describe('Tenancy Organization Settings Sub-Domain — Integration', () => {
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
    await seedPermissions(TENANCY_PERMISSION_CODES);
  });

  async function createAuthorizedOrganizationContext(
    permissionCodes: string[],
    options: { authenticationMethods?: string[]; stepUp?: boolean } = {},
  ) {
    const user = await createTestUser();
    // A session that proved 2FA belongs to a person who holds it (#28 review: the account is read).
    if (options.authenticationMethods?.includes(MFA_AUTHENTICATION_METHOD)) {
      await setAccountTwoFactor({ userId: user.id, isMfaEnabled: true });
    }
    const organization = await createTestOrganization({ ownerUserId: user.id });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes,
    });
    await createMembership({
      userId: user.id,
      organizationId: organization.id,
      roleId: role.id,
    });
    // Flat tenancy routes resolve the organization from the JWT `org` claim.
    const token = await generateTestToken({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
      ...omitUndefined({
        authenticationMethods: options.authenticationMethods,
        stepUp: options.stepUp,
      }),
    });
    return { user, organization, role, token };
  }

  /** Sets the account's own 2FA flag (`auth.users.is_mfa_enabled`). */
  async function setAccountTwoFactor({
    userId,
    isMfaEnabled,
  }: {
    userId: number;
    isMfaEnabled: boolean;
  }): Promise<void> {
    await getOperatorDatabase()
      .update(users)
      .set({ is_mfa_enabled: isMfaEnabled })
      .where(eq(users.id, userId));
  }

  const ORGANIZATION_SETTINGS_PATH = '/api/v1/tenancy/organization/settings';

  describe('GET /api/v1/tenancy/organization/settings', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        url: ORGANIZATION_SETTINGS_PATH,
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without organization read permission', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
      ]);

      const response = await injectAuthenticated(app, {
        url: ORGANIZATION_SETTINGS_PATH,
        token,
      });
      expect(response.statusCode).toBe(403);
    });

    it('should return settings with organization read permission', async () => {
      const { organization, token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.ORGANIZATION_READ,
      ]);

      const response = await injectAuthenticated(app, {
        url: ORGANIZATION_SETTINGS_PATH,
        token,
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: {
          organization_id: string;
          is_email_notifications_enabled: boolean;
          security_policy: unknown;
        };
      };
      expect(body.data).toHaveProperty('organization_id', organization.public_id);
      expect(body.data).toHaveProperty('is_email_notifications_enabled');
      expect(body.data).toHaveProperty('security_policy');
    });
  });

  describe('PATCH /api/v1/tenancy/organization/settings', () => {
    it('should return 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        payload: { is_email_notifications_enabled: false },
      });
      expect(response.statusCode).toBe(401);
    });

    it('should return 403 without organization update permission', async () => {
      const updateContext = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.ORGANIZATION_READ,
        TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
      ]);
      const readOnlyUser = await createTestUser({
        email: 'organization-settings-read-only@test.com',
      });
      const readOnlyRole = await createRoleWithPermissions({
        organizationId: updateContext.organization.id,
        permissionCodes: [TENANCY_PERMISSIONS.ORGANIZATION_READ],
      });
      await createMembership({
        userId: readOnlyUser.id,
        organizationId: updateContext.organization.id,
        roleId: readOnlyRole.id,
      });
      const readOnlyToken = await generateTestToken({
        userId: readOnlyUser.public_id,
        organizationPublicId: updateContext.organization.public_id,
      });

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token: readOnlyToken,
        payload: { is_email_notifications_enabled: false },
      });
      expect(response.statusCode).toBe(403);
    });

    it('should return 400 when body contains unknown keys', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.ORGANIZATION_READ,
        TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { is_email_notifications_enabled: true, unknown_field: true },
      });
      expect(response.statusCode).toBe(400);
    });

    it('should return 400 when is_email_notifications_enabled has wrong type', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.ORGANIZATION_READ,
        TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { is_email_notifications_enabled: 'not-a-boolean' },
      });
      expect(response.statusCode).toBe(400);
    });

    it('should update settings with organization update permission (no step-up without security_policy)', async () => {
      const { token } = await createAuthorizedOrganizationContext([
        TENANCY_PERMISSIONS.ORGANIZATION_READ,
        TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
      ]);

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { is_email_notifications_enabled: false, default_locale: 'es' },
      });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as {
        data: { is_email_notifications_enabled: boolean; default_locale: string };
      };
      expect(body.data.is_email_notifications_enabled).toBe(false);
      expect(body.data.default_locale).toBe('es');
    });

    it('lets the Owner with a strong step-up and 2FA on this session turn mfa_required on', async () => {
      const { token } = await createAuthorizedOrganizationContext(
        [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
        { authenticationMethods: [MFA_AUTHENTICATION_METHOD], stepUp: true },
      );

      const response = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { is_email_notifications_enabled: false, security_policy: { mfa_required: true } },
      });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as {
        data: {
          is_email_notifications_enabled: boolean;
          security_policy: { mfa_required: boolean };
        };
      };
      expect(body.data.is_email_notifications_enabled).toBe(false);
      expect(body.data.security_policy).toMatchObject({ mfa_required: true });
    });

    describe('security_policy — the Owner only, never locking anyone out (#28 ACC-4)', () => {
      function errorOf(response: { json: () => unknown }) {
        return (response.json() as { error?: { reason?: string } }).error;
      }

      async function readPolicy(token: string): Promise<Record<string, unknown>> {
        const response = await injectAuthenticated(app, { url: ORGANIZATION_SETTINGS_PATH, token });
        return (response.json() as { data: { security_policy: Record<string, unknown> } }).data
          .security_policy;
      }

      it('asks for a recent strong step-up first (403 strong_step_up_required) and saves nothing', async () => {
        const { token } = await createAuthorizedOrganizationContext(
          [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
          { authenticationMethods: [MFA_AUTHENTICATION_METHOD] },
        );

        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          token,
          payload: { security_policy: { mfa_required: true } },
        });
        expect(response.statusCode).toBe(403);
        expect(errorOf(response)?.reason).toBe('strong_step_up_required');
        expect(await readPolicy(token)).not.toHaveProperty('mfa_required');
      });

      it('refuses an Admin who is not the Owner with 403 owner_only and saves nothing', async () => {
        const ownerContext = await createAuthorizedOrganizationContext([
          TENANCY_PERMISSIONS.ORGANIZATION_READ,
          TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
        ]);
        const admin = await createTestUser({ email: 'organization-settings-admin@test.com' });
        await createMembership({
          userId: admin.id,
          organizationId: ownerContext.organization.id,
          roleId: ownerContext.role.id,
        });
        const adminToken = await generateTestToken({
          userId: admin.public_id,
          organizationPublicId: ownerContext.organization.public_id,
          authenticationMethods: [MFA_AUTHENTICATION_METHOD],
          stepUp: true,
        });

        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          token: adminToken,
          payload: { security_policy: { mfa_required: true } },
        });
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response)?.reason).toBe('owner_only');
        expect(await readPolicy(ownerContext.token)).not.toHaveProperty('mfa_required');
      });

      it('refuses the Owner turning mfa_required on without 2FA on this session (403 mfa_required)', async () => {
        const { token } = await createAuthorizedOrganizationContext(
          [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
          { stepUp: true },
        );

        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          token,
          payload: { security_policy: { mfa_required: true } },
        });
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response)?.reason).toBe('mfa_required');
        // The Owner is not locked out: the team still answers this session.
        expect(await readPolicy(token)).not.toHaveProperty('mfa_required');
      });

      it('refuses the Owner whose token says 2FA but whose account no longer holds it (403 mfa_required)', async () => {
        const { user, token } = await createAuthorizedOrganizationContext(
          [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
          { authenticationMethods: [MFA_AUTHENTICATION_METHOD], stepUp: true },
        );
        // The last 2FA method was removed after this token was minted.
        await setAccountTwoFactor({ userId: user.id, isMfaEnabled: false });

        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          token,
          payload: { security_policy: { mfa_required: true } },
        });
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response)?.reason).toBe('mfa_required');
        expect(await readPolicy(token)).not.toHaveProperty('mfa_required');
      });

      it('refuses an API key holding organization:update with 403 strong_step_up_required and saves nothing', async () => {
        const { token } = await createAuthorizedOrganizationContext(
          [
            TENANCY_PERMISSIONS.ORGANIZATION_READ,
            TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
            TENANCY_PERMISSIONS.API_KEY_MANAGE,
          ],
          { authenticationMethods: [MFA_AUTHENTICATION_METHOD], stepUp: true },
        );
        const created = await injectAuthenticated(app, {
          method: 'POST',
          url: testApiPath('/tenancy/organization/api-keys'),
          token,
          payload: {
            name: 'Settings Key',
            scopes: [
              TENANCY_PERMISSIONS.ORGANIZATION_READ,
              TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
            ],
          },
        });
        expect(created.statusCode, created.body).toBe(200);
        const rawKey = (created.json() as { data: { raw_key: string } }).data.raw_key;

        const routine = await app.inject({
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          headers: { 'x-api-key': rawKey },
          payload: { default_locale: 'es' },
        });
        expect(routine.statusCode, routine.body).toBe(200);

        const response = await app.inject({
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          headers: { 'x-api-key': rawKey },
          payload: { security_policy: { mfa_required: true } },
        });
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response)?.reason).toBe('strong_step_up_required');
        expect(await readPolicy(token)).not.toHaveProperty('mfa_required');
      });

      it('asks for the email code after a provisional 2FA step-up (403 email_code_step_up_required)', async () => {
        const { user, organization } = await createAuthorizedOrganizationContext([
          TENANCY_PERMISSIONS.ORGANIZATION_READ,
          TENANCY_PERMISSIONS.ORGANIZATION_UPDATE,
        ]);
        const { token, sessionPublicId } = await generateTestTokenAndSession({
          userId: user.public_id,
          organizationPublicId: organization.public_id,
        });
        await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'provisional_mfa');

        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          token,
          payload: { security_policy: { session_timeout_minutes: 30 } },
        });
        expect(response.statusCode, response.body).toBe(403);
        expect(errorOf(response)?.reason).toBe('email_code_step_up_required');
        expect(await readPolicy(token)).not.toHaveProperty('session_timeout_minutes');
      });

      it('lets the Owner without 2FA change another key of the policy', async () => {
        const { token } = await createAuthorizedOrganizationContext(
          [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
          { stepUp: true },
        );

        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: ORGANIZATION_SETTINGS_PATH,
          token,
          payload: { security_policy: { session_timeout_minutes: 30 } },
        });
        expect(response.statusCode, response.body).toBe(200);
      });
    });

    // audit #11: security_policy is MERGED, not whole-object replaced — so a second PATCH editing a
    // different key cannot silently revert the first (e.g. an admin enabling organization-mandated MFA).
    // The admin's session has proved MFA: once the first PATCH turns `mfa_required` on, organization
    // routes refuse a session without it (403 `mfa_required`, organization-mfa-enforcement suite).
    it('merges security_policy keys across sequential PATCHes (no lost update)', async () => {
      const { token } = await createAuthorizedOrganizationContext(
        [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
        { authenticationMethods: [MFA_AUTHENTICATION_METHOD], stepUp: true },
      );

      const first = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { security_policy: { mfa_required: true } },
      });
      expect(first.statusCode).toBe(200);

      const second = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { security_policy: { sso_enforced: true } },
      });
      expect(second.statusCode).toBe(200);

      const body = second.json() as {
        data: { security_policy: Record<string, unknown> };
      };
      // Both keys survive — the second PATCH did NOT clobber the first admin's mfa_required toggle.
      expect(body.data.security_policy).toMatchObject({ mfa_required: true, sso_enforced: true });
    });

    // #23 (D11): sign-in enforces only `mfa_required === true`, so a look-alike value ("true", 1,
    // "yes") used to be saved and shown as on while nothing was enforced. It is now a 400 naming
    // `security_policy` (route validation prefixes the body location), and nothing is saved.
    it('refuses a non-boolean security_policy.mfa_required with 400 and saves nothing; true saves (#23)', async () => {
      const { token } = await createAuthorizedOrganizationContext(
        [TENANCY_PERMISSIONS.ORGANIZATION_READ, TENANCY_PERMISSIONS.ORGANIZATION_UPDATE],
        { authenticationMethods: [MFA_AUTHENTICATION_METHOD], stepUp: true },
      );

      const refused = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { security_policy: { mfa_required: 'true' } },
      });
      expect(refused.statusCode, refused.body).toBe(400);
      const refusedErrors =
        (refused.json() as { error: { errors?: Array<{ field: string; message: string }> } }).error
          .errors ?? [];
      expect(refusedErrors).toEqual([expect.objectContaining({ field: 'body.security_policy' })]);
      // The test app may or may not have initialized i18next resources in this worker: accept the
      // English copy or the raw key — either way it is this rule's message.
      expect([
        'errors:validation.mfaRequiredNotBoolean',
        enErrors.validation.mfaRequiredNotBoolean,
      ]).toContain(refusedErrors[0]?.message);

      const afterRefusal = await injectAuthenticated(app, {
        url: ORGANIZATION_SETTINGS_PATH,
        token,
      });
      expect(afterRefusal.statusCode).toBe(200);
      const afterRefusalBody = afterRefusal.json() as {
        data: { security_policy: Record<string, unknown> };
      };
      expect(afterRefusalBody.data.security_policy).not.toHaveProperty('mfa_required');

      const saved = await injectAuthenticated(app, {
        method: 'PATCH',
        url: ORGANIZATION_SETTINGS_PATH,
        token,
        payload: { security_policy: { mfa_required: true } },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const savedBody = saved.json() as { data: { security_policy: Record<string, unknown> } };
      expect(savedBody.data.security_policy).toMatchObject({ mfa_required: true });
    });
  });
});
