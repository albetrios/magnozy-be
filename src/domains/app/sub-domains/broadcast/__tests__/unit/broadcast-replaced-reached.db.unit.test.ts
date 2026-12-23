import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { ChannelPortDatabaseHandle } from '@/domains/app/app.channel-ports.js';
import { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { BroadcastService } from '@/domains/app/sub-domains/broadcast/broadcast.service.js';
import type { BroadcastSendInput } from '@/domains/app/sub-domains/broadcast/broadcast.types.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { BroadcastSegmentRepository } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import { runBroadcastStartDuty } from '@/domains/app/sub-domains/broadcast/workers/broadcast-start.processor.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { instagram_outgoing_messages } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.schema.js';
import {
  eraseContactRow,
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HOUR = 60 * 60 * 1000;
const REACHED = ['skipped', 'already_received'];

/**
 * An edit of a "when her chat opens" broadcast never sends twice to one person
 * (fix-broadcasts-tell-the-truth BT1): whoever the replaced broadcast reached — `sent`, `unknown` or
 * on its way — is `skipped` · `already_received` in the one that takes its place, in every send mode
 * and through a chain of edits, and the numbers count each person once. The 24-hour gap between
 * broadcasts is over in every case, so only these rows keep her out.
 */
describe('the people a replaced broadcast reached (database)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let service: BroadcastService;
  let recipientService: BroadcastRecipientService;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const inUnit = <T>(callback: (databaseHandle: ChannelPortDatabaseHandle) => Promise<T>) =>
    withAppDatabaseContext({ scope: scope(), callback });

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    recipientService = new BroadcastRecipientService({
      sendingPorts: {
        instagram: new InstagramOutgoingMessageService({
          recordRunMessageResult: async () => undefined,
          recordBroadcastMessageResult: async () => undefined,
        }),
      },
    });
    service = new BroadcastService(
      new BroadcastRepository(),
      new BroadcastSegmentRepository(),
      new BroadcastSegmentConditionService(),
      {
        requireOrganizationByPublicId: async () => ({ id: organization.id, type: 'TEAM' }),
        resolveUserInternalIdByPublicId: async () => null,
        resolveUserPublicIdsByInternalIds: async () => new Map(),
      } as unknown as OrganizationService,
      (async () => ({
        id: account.channel_account_id,
        public_id: account.public_id,
        channel: 'instagram',
        connection_status: 'connected',
        channel_connection_status: 'connected',
      })) as never,
      async () => ({ isAllowed: true as const }),
    );
  });

  /** A contact of the audience, her chat open. */
  async function lead(): Promise<number> {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['lead'],
      last_direct_message_received_at: new Date(Date.now() - HOUR),
    });
    return contact.id;
  }

  async function insertDraft(): Promise<{ id: number; public_id: string }> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        // Older than the parts kept: the split key is never the draft's own age.
        created_at: new Date(Date.now() - 200 * 24 * HOUR),
      })
      .returning();
    return row!;
  }

  /** Sends a new draft, in place of `replaced` when given. */
  async function send(
    input: Pick<BroadcastSendInput, 'mode'> & Record<string, unknown>,
    replaced?: { public_id: string },
  ) {
    const draft = await insertDraft();
    await service.sendBroadcast({
      caller: { scope: scope(), userPublicId: 'usr_aaaaaaaaaaaaaaaaaaaaa' },
      broadcastPublicId: draft.public_id,
      input: {
        ...input,
        ...(replaced === undefined ? {} : { replacesBroadcastPublicId: replaced.public_id }),
      } as BroadcastSendInput,
    });
    return draft;
  }

  const waitForChats = (replaced?: { public_id: string }) =>
    send({ mode: 'when_chat_opens', openWaitDays: 3 }, replaced);
  const scheduleSoon = (replaced: { public_id: string }) =>
    send({ mode: 'scheduled', scheduledAt: new Date(Date.now() + HOUR) }, replaced);

  /** Her chat opens; answers how many recipient rows it made. */
  const openChat = (contactId: number) =>
    inUnit((databaseHandle) =>
      recipientService.handleChatOpened({
        databaseHandle,
        scope: scope(),
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        contactId,
        isOwnerChatting: false,
      }),
    );

  const settle = ({
    broadcast,
    contactId,
    result,
  }: {
    broadcast: { id: number };
    contactId: number;
    result: 'sent' | 'unknown' | 'failed';
  }) =>
    inUnit((databaseHandle) =>
      recipientService.recordMessageResult({
        databaseHandle,
        organizationId: organization.id,
        broadcastId: broadcast.id,
        contactId,
        messagePublicId: 'igm_000000000000000000001',
        messageNumber: 1,
        result,
        reason: result === 'failed' ? 'person_error' : null,
        occurredAt: new Date(),
      }),
    );

  const buildAudience = (broadcast: { public_id: string }) =>
    inUnit((databaseHandle) =>
      recipientService.buildAudiencePiece({
        databaseHandle,
        scope: scope(),
        broadcastPublicId: broadcast.public_id,
        afterContactPublicId: null,
      }),
    );

  async function recipientsOf(broadcast: { id: number }): Promise<Record<number, unknown[]>> {
    const rows = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(eq(broadcast_recipients.broadcast_id, broadcast.id));
    // One row per person: a second one would hide behind the first here.
    expect(new Set(rows.map((row) => row.contact_id)).size).toBe(rows.length);
    return Object.fromEntries(rows.map((row) => [row.contact_id, [row.status, row.reason]]));
  }

  async function readBroadcast(broadcast: { id: number }) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcast.id));
    return row!;
  }

  async function numbersOf(broadcast: { id: number }) {
    const { matched, sent, skipped, failed } = await readBroadcast(broadcast);
    return { matched, sent, skipped, failed };
  }

  /** A waiting broadcast that reached one person surely, one not surely, and failed for one. */
  async function reachedBroadcast() {
    const waiting = await waitForChats();
    const people = { sent: await lead(), unknown: await lead(), failed: await lead() };
    for (const result of ['sent', 'unknown', 'failed'] as const) {
      expect(await openChat(people[result])).toBe(1);
      await settle({ broadcast: waiting, contactId: people[result], result });
    }
    return { waiting, people };
  }

  it('sent now: the audience build leaves them out and every matched person is sent, skipped or failed', async () => {
    const { waiting, people } = await reachedBroadcast();
    const fresh = await lead();

    const next = await send({ mode: 'now' }, waiting);
    expect(await numbersOf(next)).toEqual({ matched: 2, sent: 0, skipped: 2, failed: 0 });
    await buildAudience(next);

    expect(await recipientsOf(next)).toEqual({
      [people.sent]: REACHED,
      [people.unknown]: REACHED,
      [people.failed]: ['waiting', null],
      [fresh]: ['waiting', null],
    });
    await settle({ broadcast: next, contactId: people.failed, result: 'sent' });
    await settle({ broadcast: next, contactId: fresh, result: 'failed' });
    expect(await numbersOf(next)).toEqual({ matched: 4, sent: 1, skipped: 2, failed: 1 });
  });

  it('waiting for chats again: her next message brings her nothing, and the matched count takes her once', async () => {
    const { waiting, people } = await reachedBroadcast();
    await lead();

    const next = await waitForChats(waiting);
    expect(await openChat(people.sent)).toBe(0);
    expect(await openChat(people.unknown)).toBe(0);
    expect(await openChat(people.failed)).toBe(1);

    expect(
      await service.countWaitingBroadcastMatched({
        scope: scope(),
        broadcastPublicId: next.public_id,
      }),
    ).toBe(4);
    expect(await numbersOf(next)).toEqual({ matched: 4, sent: 0, skipped: 2, failed: 0 });
  });

  it('scheduled: they stay out after the start gives the broadcast its split key, and count from the start', async () => {
    const { waiting, people } = await reachedBroadcast();
    const next = await scheduleSoon(waiting);
    expect(await numbersOf(next)).toEqual({ matched: 0, sent: 0, skipped: 0, failed: 0 });

    await getOperatorDatabase()
      .update(broadcasts)
      .set({ scheduled_at: new Date(Date.now() - 1000) })
      .where(eq(broadcasts.id, next.id));
    await runBroadcastStartDuty({
      context: { now: new Date(), isBudgetSpent: () => false },
      sendQueue: {
        enqueueBroadcastAudience: async () => undefined,
        enqueueBroadcastMatchedCount: async () => undefined,
      },
      runInDatabaseSlot: (callback) => callback(),
    });
    const { started_at: startedAt } = await readBroadcast(next);
    const rows = await getOperatorDatabase()
      .select({ key: broadcast_recipients.broadcast_started_at })
      .from(broadcast_recipients)
      .where(eq(broadcast_recipients.broadcast_id, next.id));
    expect(rows).toEqual([{ key: startedAt }, { key: startedAt }]);

    await buildAudience(next);
    expect(await recipientsOf(next)).toEqual({
      [people.sent]: REACHED,
      [people.unknown]: REACHED,
      [people.failed]: ['waiting', null],
    });
    await settle({ broadcast: next, contactId: people.failed, result: 'sent' });
    expect(await numbersOf(next)).toEqual({ matched: 3, sent: 1, skipped: 2, failed: 0 });
  });

  it('a chain of edits keeps out everyone any of them reached', async () => {
    const { waiting, people } = await reachedBroadcast();
    const second = await waitForChats(waiting);
    await openChat(people.failed);
    await settle({ broadcast: second, contactId: people.failed, result: 'unknown' });

    const third = await scheduleSoon(second);
    const last = await send({ mode: 'now' }, third);
    await buildAudience(last);

    expect(await recipientsOf(last)).toEqual({
      [people.sent]: REACHED,
      [people.unknown]: REACHED,
      [people.failed]: REACHED,
    });
    expect(await numbersOf(last)).toEqual({ matched: 3, sent: 0, skipped: 3, failed: 0 });
  });

  it('a person whose message is on its way is left out; one still waiting for hers and an erased one are not recorded', async () => {
    const waiting = await waitForChats();
    const [onItsWay, stillWaiting, erased] = [await lead(), await lead(), await lead()];
    for (const contactId of [onItsWay, stillWaiting, erased]) await openChat(contactId);
    await getOperatorDatabase()
      .update(instagram_outgoing_messages)
      .set({ status: 'sending', sending_at: new Date() })
      .where(eq(instagram_outgoing_messages.contact_id, onItsWay));
    await settle({ broadcast: waiting, contactId: erased, result: 'sent' });
    await eraseContactRow({
      organizationPublicId: organization.public_id,
      organizationId: organization.id,
      contactId: erased,
    });

    const next = await waitForChats(waiting);

    expect(await recipientsOf(next)).toEqual({ [onItsWay]: REACHED });
  });

  it('the resume duty still finds a replaced broadcast whose first audience piece was lost', async () => {
    const { waiting } = await reachedBroadcast();
    const next = await send({ mode: 'now' }, waiting);
    const stalled = await inUnit((databaseHandle) =>
      new BroadcastRepository(databaseHandle).listAudienceToResume({
        resumeAfterSeconds: -60,
        afterBroadcastId: 0,
        limit: 10,
        isFirstPieceOnly: true,
      }),
    );
    expect(stalled.map((row) => row.broadcast_public_id)).toEqual([next.public_id]);
  });
});
