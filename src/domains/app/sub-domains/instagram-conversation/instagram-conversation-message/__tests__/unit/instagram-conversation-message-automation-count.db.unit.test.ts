import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { automation_counts } from '@/domains/app/sub-domains/automation/automation-count.schema.js';
import type { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import type { InstagramConversationAutomationMessageCountPort } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.types.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * feat-launch-ui-api-gaps D11 (routes-final 12-D3, 12-C3, A-9): the sender's result save counts an
 * automation's DM to its `messages_sent` through the late-bound count port — once per Meta id, only
 * for a DM an automation sent, never for a broadcast's.
 */
describe('InstagramConversationMessageService — the automation messages_sent count (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;
  let automationId: number;
  const handle = () => getOperatorDatabase() as unknown as WorkerDatabaseHandle;

  function serviceWith(
    automationMessageCountPort: InstagramConversationAutomationMessageCountPort | undefined,
  ) {
    return new InstagramConversationMessageService({
      automationMessageCountPort,
    } as InstagramConversationMessageServiceDependencies);
  }

  function recordSent({
    service,
    metaMessageId,
    senderType = 'automation',
    automationRunId = 901,
  }: {
    service: InstagramConversationMessageService;
    metaMessageId: string;
    senderType?: 'automation' | 'broadcast';
    automationRunId?: number | null;
  }) {
    const isAutomation = senderType === 'automation';
    return service.recordSentMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactId,
      senderType,
      kind: 'text',
      text: 'Here is the guide',
      uploadPublicId: null,
      sentContent: null,
      metaMessageId,
      automationId: isAutomation ? automationId : null,
      automationRunId: isAutomation ? automationRunId : null,
      broadcastId: null,
      instagramOutgoingMessageId: 1,
      sentAt: new Date(),
    });
  }

  async function messagesSentOf(id: number) {
    const rows = await getOperatorDatabase()
      .select({ messagesSent: automation_counts.messages_sent })
      .from(automation_counts)
      .where(eq(automation_counts.automation_id, id));
    return rows.reduce((total, row) => total + Number(row.messagesSent), 0);
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
    automationId = (await insertAutomation({ organizationId, channelAccountId, status: 'live' }))
      .id;
  });

  it('calls the count port once per Meta id for an automation DM, on the save’s own handle', async () => {
    const port = vi.fn<InstagramConversationAutomationMessageCountPort>(async () => undefined);
    const service = serviceWith(port);

    await recordSent({ service, metaMessageId: 'm_counted' });
    await recordSent({ service, metaMessageId: 'm_counted' });

    expect(port).toHaveBeenCalledTimes(1);
    expect(port).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId, automationId, automationRunId: 901 }),
    );
  });

  it('never counts a broadcast’s DM or an automation DM without its run (12-Q3)', async () => {
    const port = vi.fn<InstagramConversationAutomationMessageCountPort>(async () => undefined);
    const service = serviceWith(port);

    await recordSent({ service, metaMessageId: 'm_broadcast', senderType: 'broadcast' });
    await recordSent({ service, metaMessageId: 'm_no_run', automationRunId: null });

    expect(port).not.toHaveBeenCalled();
  });

  it('adds one to the automation’s messages_sent per new Meta id through the real count service (A-9)', async () => {
    const counts = new AutomationCountService({} as AutomationCountRepository);
    const service = serviceWith((input) => counts.countMessageSent(input));

    await recordSent({ service, metaMessageId: 'm_first' });
    await recordSent({ service, metaMessageId: 'm_first' });
    await recordSent({ service, metaMessageId: 'm_second', automationRunId: 902 });

    expect(await messagesSentOf(automationId)).toBe(2);
  });

  it('saves the message without a count port wired', async () => {
    await expect(
      recordSent({ service: serviceWith(undefined), metaMessageId: 'm_unwired' }),
    ).resolves.toBeUndefined();
    expect(await messagesSentOf(automationId)).toBe(0);
  });
});
