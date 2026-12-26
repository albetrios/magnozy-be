import { faker } from '@faker-js/faker';
import type { Logger } from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationRepository } from '@/domains/notify/sub-domains/notification/notification.repository.js';
import { seedNotificationsBulk } from '@/domains/notify/sub-domains/notification/seed/notification.bulk.seed.js';
import { seedOrganizationsBulk } from '@/domains/tenancy/seed/tenancy.bulk.seed.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { PROFILES } from '@/scripts/seed/bulk-config.js';
import type { SeedContext } from '@/scripts/seed/seed-contract.js';
import { createSeedRegistry } from '@/scripts/seed/seed-registry.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { eq, like } from 'drizzle-orm';

const ORGANIZATIONS = 3;
const MEMBERS_PER_ORGANIZATION = 2;

/** Runs the bulk team seed: three organizations with two members each, every member in one team. */
async function seedTeams(): Promise<SeedContext> {
  const registry = createSeedRegistry();
  for (let index = 0; index < ORGANIZATIONS * MEMBERS_PER_ORGANIZATION; index += 1) {
    const user = await createTestUser();
    registry.addUser({ id: user.id, public_id: user.public_id });
  }
  const context: SeedContext = {
    counts: {
      ...PROFILES.demo,
      organizations: ORGANIZATIONS,
      usersPerOrg: { min: MEMBERS_PER_ORGANIZATION, max: MEMBERS_PER_ORGANIZATION },
    },
    faker,
    registry,
    logger: { info: vi.fn(), warn: vi.fn() } as unknown as Logger,
  };
  await seedOrganizationsBulk(context);
  return context;
}

/** Every seeded membership as the pair the bell reads: the person and their open team. */
async function membersWithTheirTeam(): Promise<{ userId: number; organizationPublicId: string }[]> {
  return getOperatorDatabase()
    .select({ userId: memberships.user_id, organizationPublicId: organizations.public_id })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organization_id))
    .where(like(organizations.slug, 'bulk-organization-%'));
}

describe('Notification bulk seed (database)', () => {
  const repository = new NotificationRepository();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('gives every member an unread notice in their own team, where the bell shows it', async () => {
    const context = await seedTeams();

    await seedNotificationsBulk(context);

    const members = await membersWithTheirTeam();
    expect(members).toHaveLength(ORGANIZATIONS * MEMBERS_PER_ORGANIZATION);
    for (const { userId, organizationPublicId } of members) {
      const { items } = await repository.findByUser(userId, { limit: 100 }, organizationPublicId);
      expect(items).toHaveLength(context.counts.notificationsPerUser);
      expect(items.some((item) => !item.is_read)).toBe(true);
    }
  });

  it('gives a user who is in no team notices with no team', async () => {
    const context = await seedTeams();
    const loner = await createTestUser();
    context.registry.addUser({ id: loner.id, public_id: loner.public_id });

    await seedNotificationsBulk(context);

    const { items } = await repository.findByUser(loner.id, { limit: 100 }, null);
    expect(items).toHaveLength(context.counts.notificationsPerUser);
  });

  it('writes nothing new on a second run', async () => {
    const context = await seedTeams();
    await seedNotificationsBulk(context);

    await seedNotificationsBulk(context);

    expect(context.logger.info).toHaveBeenLastCalledWith(
      expect.objectContaining({ inserted: 0 }),
      'seed.bulk.notification: notifications seeded',
    );
  });
});
