import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import type { AutomationTriggerType } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * A hello or nudge saved to wait by an older release (bug 35): on a way to start whose builder shows
 * no hello step it is skipped at the last moment, never sent; on one that shows it, it goes.
 */
describe('InstagramSendComposeService — a hidden hello still waiting (bug 35, database)', () => {
  let organization: { id: number; public_id: string };

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  });

  async function composeWaiting({
    triggerType,
    messageType,
  }: {
    triggerType: AutomationTriggerType;
    messageType: 'opening_message' | 'nudge';
  }) {
    const account = await insertInstagramAccount({ organizationId: organization.id });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'paused',
      trigger_type: triggerType,
      keywords: triggerType === 'dm_keyword' ? ['guide'] : [],
      steps: {
        hello: {
          on: true,
          nudge: true,
          versions: [
            { text: 'Tap below', buttons: [{ title: 'Send me the link', action: 'next' }] },
          ],
        },
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
      },
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      last_direct_message_received_at: new Date(),
    });
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      isOpenKeyLeftOut: true,
      trigger_type: triggerType,
      trigger_occurred_at: new Date(),
      status: 'running',
      current_step: 'comment_reply',
      waiting_for: null,
      waiting_since_at: null,
    });
    const message = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: messageType,
      message_number: null,
      version_number: 1,
      lane: 'fast',
      channel: 'direct',
      status: 'waiting',
      reason: null,
    });
    return new InstagramSendComposeService({ translate: (key) => `t:${key}` }).composeDirectMessage(
      {
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        message,
      },
    );
  }

  it.each(['opening_message', 'nudge'] as const)(
    'skips a waiting %s of a welcome automation',
    async (messageType) => {
      expect(await composeWaiting({ triggerType: 'first_message', messageType })).toEqual({
        kind: 'skip',
        reason: 'cancelled_by_owner',
      });
    },
  );

  it.each(['opening_message', 'nudge'] as const)(
    'still sends a waiting %s of a DM keyword automation',
    async (messageType) => {
      expect(await composeWaiting({ triggerType: 'dm_keyword', messageType })).toMatchObject({
        kind: 'send',
      });
    },
  );
});
