import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { MessageMonthCountRepository } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import { MessageMonthCountService } from '@/domains/app/sub-domains/instagram-sending/message-month-count.service.js';
import { env } from '@/shared/config/env.config.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createWorkerContainers } from '@/worker-containers.js';

/**
 * The DM count the worker adds to is the one the API's meter reads (fix-lane-fourteen #10): with the
 * billing-period counters on, an organization whose period does not start on the 1st keeps counting
 * after the meter's first read; with them off, both count the calendar month.
 */
describe("the worker's DM count and the API's meter (database)", () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;

  beforeEach(async () => {
    await cleanupDatabase();
  });
  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it.each([true, false])(
    'every DM moves the meter, counters by billing period %s',
    async (isByBillingPeriod) => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = isByBillingPeriod;
      const organization = await createTestOrganization({
        ownerUserId: (await createTestUser()).id,
      });
      // A period that starts on the 15th, never the calendar month's 1st.
      await operatorQuery`
        UPDATE tenancy.organizations
        SET created_at = date_trunc('month', now()) - interval '2 months' + interval '14 days'
        WHERE id = ${organization.id}`;
      const target = {
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        organizationId: organization.id,
      };
      const worker = createWorkerContainers();
      const workerCounts = worker.appDomain.messageMonthCountService;
      // As `registerAppContainer` wires the API's.
      const meter = new MessageMonthCountService(
        new MessageMonthCountRepository(),
        worker.billingDomain.subscriptionService,
      );

      await workerCounts.addMessages({ ...target, channelAccountId: 3, count: 6 });
      expect((await meter.readMonthFromDatabase(target)).used).toBe(6);
      await workerCounts.addMessages({ ...target, channelAccountId: 3, count: 4 });
      const month = await meter.readMonthFromDatabase(target);
      expect(month.used).toBe(10);
      expect(month.monthStart.endsWith(isByBillingPeriod ? '-15' : '-01')).toBe(true);
    },
  );
});
