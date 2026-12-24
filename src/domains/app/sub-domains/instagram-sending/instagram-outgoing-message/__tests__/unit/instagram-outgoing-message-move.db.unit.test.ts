import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { ChannelMovedMessageSelection } from '@/domains/app/app.channel-ports.js';
import {
  type AutomationFixtureRow,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  type AutomationRunFixtureRow,
  insertAutomationRun,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** The tickets and the number checks of a live edit's moved list messages (R4 #2). */
describe('InstagramOutgoingMessageService.moveListMessages (database)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let automation: AutomationFixtureRow;
  let run: AutomationRunFixtureRow;
  const tickets: Array<{ instagramMessagePublicId: string; delayMilliseconds: number }> = [];
  const messages = new InstagramOutgoingMessageService({
    recordRunMessageResult: async () => undefined,
    recordBroadcastMessageResult: async () => undefined,
    enqueueFastMessage: async (ticket) => {
      tickets.push(ticket as (typeof tickets)[number]);
    },
  });

  beforeEach(async () => {
    tickets.length = 0;
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'waits.for.second',
    });
    run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      status: 'running',
      current_step: 'messages',
      waiting_for: null,
      waiting_since_at: null,
      last_message_number: 1,
    });
  });

  const inUnit = <Result>(callback: (databaseHandle: WorkerDatabaseHandle) => Promise<Result>) =>
    withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      callback: (databaseHandle) => callback(databaseHandle as WorkerDatabaseHandle),
    });
  const move = (places: ChannelMovedMessageSelection['places']) =>
    inUnit((databaseHandle) =>
      messages.moveListMessages({
        databaseHandle,
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        organizationId: organization.id,
        automationId: automation.id,
        places,
      }),
    );
  const insertRow = (
    columns: Partial<Parameters<typeof insertInstagramOutgoingMessage>[0]> & {
      message_number: number;
    },
  ) =>
    insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      ...columns,
    });

  it('a next message with a picture: both get a ticket at the planned time, the picture first', async () => {
    const at = new Date(Date.now() + 10 * 60_000);
    await insertRow({ message_number: 2, status: 'waiting', reason: null, not_before: at });

    const moved = await move({
      numbers: [1, null, 2],
      messages: [
        { kind: 'text', hasPicture: false },
        { kind: 'text', hasPicture: true },
      ],
    });

    expect(moved).toEqual([{ heldAtNumber: 2, messageNumber: 2, automationRunIds: [run.id] }]);
    const waiting = (await readInstagramOutgoingMessages(organization.id)).filter(
      (row) => row.status === 'waiting',
    );
    expect(waiting.map((row) => row.message_kind)).toEqual(['image', 'text']);
    expect(tickets.map((ticket) => ticket.instagramMessagePublicId)).toEqual(
      waiting.map((row) => row.public_id),
    );
    for (const { delayMilliseconds } of tickets) {
      expect(delayMilliseconds).toBeGreaterThan(9 * 60_000);
      expect(delayMilliseconds).toBeLessThanOrEqual(10 * 60_000 + 1000);
    }
  });

  it('a message that only changes its place keeps its row and its ticket', async () => {
    const row = await insertRow({ message_number: 2, status: 'waiting', reason: null });
    await insertRow({ message_number: 1, status: 'sent', reason: null, sent_at: new Date() });

    await move({ numbers: [null, 1], messages: [{ kind: 'text', hasPicture: false }] });

    const rows = await readInstagramOutgoingMessages(organization.id);
    expect(rows.find(({ id }) => id === row.id)).toMatchObject({
      message_number: 1,
      status: 'waiting',
    });
    expect(tickets).toEqual([]);
  });

  it('a list number is passed once it went or she had answered; not while anything of it is open', async () => {
    const isPassed = (messageNumber: number) =>
      inUnit((databaseHandle) =>
        messages.isListMessagePassed({
          databaseHandle,
          organizationId: organization.id,
          automationRunId: run.id,
          automationRunStartedAt: run.started_at,
          messageNumber,
        }),
      );
    const sent = { status: 'sent', reason: null, sent_at: new Date() };
    await insertRow({ message_number: 1, ...sent });
    await insertRow({ message_number: 2, status: 'skipped', reason: 'replied' });
    await insertRow({ message_number: 3, status: 'failed' });
    // A text's picture went, whether the text did is unclear.
    await insertRow({ message_number: 4, message_kind: 'image', ...sent });
    await insertRow({ message_number: 4, status: 'unknown', reason: null });

    const passed: boolean[] = [];
    for (const number of [1, 2, 3, 4, 5]) passed.push(await isPassed(number));
    expect(passed).toEqual([true, true, false, false, false]);
  });

  it('a removed message holds its run while it is being sent or put back to wait, not once unclear', async () => {
    const isHeld = () =>
      inUnit((databaseHandle) =>
        messages.hasUnsettledRunMessage({
          databaseHandle,
          organizationId: organization.id,
          automationRunId: run.id,
          automationRunStartedAt: run.started_at,
          steps: ['messages'],
          messageNumber: 2,
        }),
      );
    expect(await isHeld()).toBe(false);
    // An earlier removal's: its result moves nothing any more.
    await insertRow({ message_number: 11, status: 'unknown', reason: null });
    expect(await isHeld()).toBe(false);
    const removed = await insertRow({
      message_number: 12,
      status: 'sending',
      reason: null,
      sending_at: new Date(),
    });
    expect(await isHeld()).toBe(true);
    await operatorQuery`
      UPDATE app.instagram_outgoing_messages SET status = 'waiting', sending_at = NULL
      WHERE id = ${removed.id}`;
    expect(await isHeld()).toBe(true);
  });

  it('a removed message may have any number above ten, and none is zero', async () => {
    await expect(insertRow({ message_number: 32_000 })).resolves.toMatchObject({
      message_number: 32_000,
    });
    await expect(insertRow({ message_number: 0 })).rejects.toThrow();
  });
});
