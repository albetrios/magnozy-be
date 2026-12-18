import { beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { organization_notification_policies } from '@/domains/tenancy/sub-domains/organization/organization-notification-policy/organization-notification-policy.schema.js';
import { OrganizationNotificationPolicyRepository } from '@/domains/tenancy/sub-domains/organization/organization-notification-policy/organization-notification-policy.repository.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const RULE = { notification_type: 'billing.usage_threshold', channel: 'WEB_PUSH' } as const;

/**
 * Bug #20: two saves of the same notification rule at once. A save whose transaction began before
 * the other save's insert committed still changes that new row (READ COMMITTED); its `updated_at`
 * must not fall before the row's `created_at`, or `chk_org_notif_updated` refuses it (a 422).
 * Every statement runs in the organization's request scope (`pnpm test:rls-role` safe).
 */
describe('OrganizationNotificationPolicyRepository (database) — saves racing an insert', () => {
  const repository = new OrganizationNotificationPolicyRepository();
  let organization: { id: number; public_id: string };

  function inUnit<T>(callback: () => Promise<T>): Promise<T> {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.REQUEST({ organizationPublicId: organization.public_id }),
      callback,
    });
  }

  /** Starts a unit, fixes its `now()`, waits for `gate`, then runs `write` in that same unit. */
  function startEarlyUnit<T>(options: {
    gate: Promise<void>;
    started: () => void;
    write: () => Promise<T>;
  }): Promise<T> {
    return inUnit(async () => {
      await getRequestDatabase().execute(sql`select now()`);
      options.started();
      await options.gate;
      return options.write();
    });
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const user = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: user.id });
  });

  async function liveRules() {
    return getOperatorDatabase()
      .select()
      .from(organization_notification_policies)
      .where(
        and(
          eq(organization_notification_policies.organization_id, organization.id),
          isNull(organization_notification_policies.deleted_at),
        ),
      );
  }

  it('a create that began before another create committed updates that row, never before its created_at', async () => {
    let started!: () => void;
    const earlyStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });

    const early = startEarlyUnit({
      gate,
      started,
      write: () =>
        repository.create({ organization_id: organization.id, ...RULE, default_enabled: false }),
    });
    await earlyStarted;
    // A later transaction inserts the rule and commits: its created_at is after the early now().
    await inUnit(() =>
      repository.create({ organization_id: organization.id, ...RULE, default_enabled: true }),
    );
    openGate();

    const saved = await early;
    expect(saved.default_enabled).toBe(false);
    const rows = await liveRules();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.updated_at.getTime()).toBeGreaterThanOrEqual(rows[0]!.created_at.getTime());
  });

  it('an update and a delete that began before the row was created keep updated_at ≥ created_at', async () => {
    const results: string[] = [];
    for (const change of ['update', 'delete'] as const) {
      await cleanupDatabase();
      const user = await createTestUser();
      organization = await createTestOrganization({ ownerUserId: user.id });
      let started!: () => void;
      const earlyStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      let openGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        openGate = resolve;
      });
      let publicId = '';
      const early = startEarlyUnit({
        gate,
        started,
        write: () =>
          change === 'update'
            ? repository.update(publicId, organization.id, { default_enabled: false }, null)
            : repository.softDelete(publicId, organization.id),
      });
      await earlyStarted;
      const created = await inUnit(() =>
        repository.create({ organization_id: organization.id, ...RULE }),
      );
      publicId = created.public_id;
      openGate();

      const changed = await early;
      expect(changed).not.toBeNull();
      results.push(change);
      const [row] = await getOperatorDatabase()
        .select()
        .from(organization_notification_policies)
        .where(eq(organization_notification_policies.public_id, publicId));
      expect(row!.updated_at.getTime()).toBeGreaterThanOrEqual(row!.created_at.getTime());
    }
    expect(results).toEqual(['update', 'delete']);
  });
});
