import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import { INSTAGRAM_SENDING_REPAIR_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type { MessageMonthCountService } from '@/domains/app/sub-domains/instagram-sending/message-month-count.service.js';
import { env } from '@/shared/config/env.config.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createWorkerContainers } from '@/worker-containers.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** A team whose stored count stopped before its DMs did. */
interface Team {
  organizationId: number;
  organizationPublicId: string;
}

/**
 * The once-only month recount (bug R4 #10) as the worker runs it: listed across organizations, then
 * written in each one's own scope. Here, not only in the `unit-db` tier, because
 * `pnpm test:rls-role` runs this lane as the role row-level security applies to: a lost context
 * would read zero rows and leave every team short with a green duty.
 */
describe("the repair-counts duty's month recount", () => {
  const isEnabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  let counts: MessageMonthCountService;

  /** A team with `sent` DMs really sent and `stored` of them counted. */
  async function stoppedTeam({ sent, stored }: { sent: number; stored: number }): Promise<Team> {
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
    });
    for (let index = 0; index < sent; index += 1) {
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: index + 1,
        status: 'sent',
        reason: null,
        sent_at: new Date(),
      });
    }
    const team = { organizationId: organization.id, organizationPublicId: organization.public_id };
    await counts.addMessages({
      scope: scopeOf(team),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      count: stored,
    });
    return team;
  }

  const scopeOf = (team: Team) =>
    PRINCIPAL_SCOPE.JOB({ organizationPublicId: team.organizationPublicId });

  /** What Billing shows. */
  const shown = async (team: Team) =>
    (
      await counts.readMonthFromDatabase({
        scope: scopeOf(team),
        organizationId: team.organizationId,
      })
    ).used;

  /** One round of the duty, by a worker that has been up long enough. */
  const runDuty = () =>
    new InstagramSendingRepairService({
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      messageService: new InstagramOutgoingMessageService({
        recordRunMessageResult: async () => undefined,
        recordBroadcastMessageResult: async () => undefined,
      }),
      gateService: { readGateOneCount: async () => 0 },
      addLaneTurns: async () => ({ added: 0 }),
      addFastMessages: async () => ({ added: 0 }),
      runInDatabaseSlot: (callback) => callback(),
      processUptimeMilliseconds: () =>
        INSTAGRAM_SENDING_REPAIR_SETTINGS.monthRecountMinimumUptimeMilliseconds,
      monthCountService: counts,
    }).keepSendCounts({ now: new Date(), isBudgetSpent: () => false, isDailyCheck: false });

  beforeEach(async () => {
    await cleanupDatabase();
    counts = createWorkerContainers().appDomain.messageMonthCountService;
  });

  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = isEnabled;
  });

  it.each([true, false])(
    "gives each team its own DMs really sent, once, on the worker's own connection (billing periods %s)",
    async (isByBillingPeriod) => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = isByBillingPeriod;
      const first = await stoppedTeam({ sent: 6, stored: 2 });
      const second = await stoppedTeam({ sent: 3, stored: 1 });
      expect([await shown(first), await shown(second)]).toEqual([2, 1]);

      expect((await runDuty()).done).toBe(2);
      expect([await shown(first), await shown(second)]).toEqual([6, 3]);

      expect((await runDuty()).done).toBe(0);
      expect([await shown(first), await shown(second)]).toEqual([6, 3]);
    },
  );
});
