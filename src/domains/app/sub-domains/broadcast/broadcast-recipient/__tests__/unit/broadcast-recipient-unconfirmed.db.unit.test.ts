import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { ChannelPortDatabaseHandle } from '@/domains/app/app.channel-ports.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { BroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

type MessageResult = 'sent' | 'skipped' | 'failed' | 'unknown';

/**
 * The people whose message Instagram took without a clear answer (fix-broadcasts-tell-the-truth R4,
 * bug 22): an `unknown` result counts in `sent` and in `unconfirmed`; its late proof takes it out of
 * `unconfirmed` only; a repeat changes nothing, two proofs at once included.
 */
describe('BroadcastRecipientService — the not confirmed (bug 22, database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;
  let broadcastId: number;

  const service = new BroadcastRecipientService({ sendingPorts: {} });
  const inUnit = <T>(callback: (databaseHandle: ChannelPortDatabaseHandle) => Promise<T>) =>
    withAppDatabaseContext({ scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }), callback });

  /** `count` waiting recipients, counted in `matched` as the audience piece does. */
  async function insertWaiting(count: number): Promise<number[]> {
    const contactIds: number[] = [];
    for (let index = 0; index < count; index += 1) {
      contactIds.push((await insertContact({ organizationId, instagramAccountId })).id);
    }
    await inUnit(async (databaseHandle) => {
      const repository = new BroadcastRecipientRepository(
        databaseHandle as RequestScopedPostgresDatabase,
      );
      await repository.insertWaiting({ organizationId, channelAccountId, broadcastId, contactIds });
      await repository.addToBroadcastNumbers({
        organizationId,
        broadcastId,
        change: { matched: count },
      });
    });
    return contactIds;
  }

  const settle = (contactId: number, result: MessageResult) =>
    inUnit((databaseHandle) =>
      service.recordMessageResult({
        databaseHandle,
        organizationId,
        broadcastId,
        contactId,
        messagePublicId: 'igm_000000000000000000001',
        messageNumber: 1,
        result,
        reason: result === 'skipped' || result === 'failed' ? 'window_closed' : null,
        occurredAt: new Date(),
      }),
    );

  async function readNumbers() {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcastId));
    const { matched, sent, unconfirmed, skipped, failed } = row!;
    return { matched, sent, unconfirmed, skipped, failed };
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    const [broadcast] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        name: 'Drop',
        status: 'sending',
        mode: 'now',
        conditions: { op: 'and', items: [] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: new Date(),
      })
      .returning({ id: broadcasts.id });
    broadcastId = broadcast!.id;
  });

  it('every matched person is in sent, skipped or failed once all are settled, the unknown one in sent and unconfirmed', async () => {
    const [sent, unknown, skipped, failed] = await insertWaiting(4);
    await settle(sent!, 'sent');
    await settle(unknown!, 'unknown');
    await settle(skipped!, 'skipped');
    await settle(failed!, 'failed');

    const numbers = await readNumbers();
    expect(numbers).toEqual({ matched: 4, sent: 2, unconfirmed: 1, skipped: 1, failed: 1 });
    expect(numbers.sent + numbers.skipped + numbers.failed).toBe(numbers.matched);
  });

  it('a late proof takes her out of unconfirmed only; a repeat of any result changes nothing', async () => {
    const [contactId, other] = await insertWaiting(2);
    await settle(contactId!, 'unknown');
    await settle(contactId!, 'unknown');
    await settle(other!, 'unknown');
    expect(await readNumbers()).toMatchObject({ sent: 2, unconfirmed: 2 });

    await settle(contactId!, 'sent');
    expect(await readNumbers()).toMatchObject({ sent: 2, unconfirmed: 1 });

    await settle(contactId!, 'sent');
    await settle(contactId!, 'unknown');
    await settle(contactId!, 'failed');
    expect(await readNumbers()).toEqual({
      matched: 2,
      sent: 2,
      unconfirmed: 1,
      skipped: 0,
      failed: 0,
    });
  });

  it('two late proofs at once count once', async () => {
    const [contactId, other] = await insertWaiting(2);
    await settle(contactId!, 'unknown');
    await settle(other!, 'unknown');

    await Promise.all([settle(contactId!, 'sent'), settle(contactId!, 'sent')]);

    expect(await readNumbers()).toMatchObject({ sent: 2, unconfirmed: 1 });
  });

  it('a proof that waits behind the unknown result it proves takes her out of unconfirmed', async () => {
    const [contactId] = await insertWaiting(1);
    let proof: Promise<void> | undefined;
    await inUnit(async (databaseHandle) => {
      await service.recordMessageResult({
        databaseHandle,
        organizationId,
        broadcastId,
        contactId: contactId!,
        messagePublicId: 'igm_000000000000000000001',
        messageNumber: 1,
        result: 'unknown',
        reason: null,
        occurredAt: new Date(),
      });
      // Her row is locked by this unit: the proof reads it `waiting`, then waits for the commit.
      proof = settle(contactId!, 'sent');
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await proof;

    expect(await readNumbers()).toMatchObject({ sent: 1, unconfirmed: 0 });
  });

  it('a proof of an unknown result the previous release never counted does not fail', async () => {
    const [contactId] = await insertWaiting(1);
    await settle(contactId!, 'unknown');
    await getOperatorDatabase()
      .update(broadcasts)
      .set({ sent: 0, unconfirmed: 0 })
      .where(eq(broadcasts.id, broadcastId));

    await settle(contactId!, 'sent');

    expect(await readNumbers()).toMatchObject({ unconfirmed: 0 });
  });

  describe('a result that comes after the broadcast ended (cancel or disconnect)', () => {
    /** The end duty's piece: every waiting recipient `skipped` with `reason`. */
    const endBroadcast = (reason: 'broadcast_cancelled' | 'plan_feature_off') =>
      inUnit((databaseHandle) =>
        service.skipBroadcastWaitingRecipients({
          databaseHandle,
          organizationId,
          broadcastId,
          reason,
          limit: 10,
        }),
      );

    it('counts the person who got it: out of skipped, into sent, and unconfirmed when unsure', async () => {
      const [sent, unknown, waiting] = await insertWaiting(3);
      await endBroadcast('broadcast_cancelled');
      expect(await readNumbers()).toMatchObject({ sent: 0, skipped: 3 });

      await settle(sent!, 'sent');
      await settle(sent!, 'sent');
      await settle(unknown!, 'unknown');
      expect(await readNumbers()).toEqual({
        matched: 3,
        sent: 2,
        unconfirmed: 1,
        skipped: 1,
        failed: 0,
      });

      await settle(unknown!, 'sent');
      await settle(waiting!, 'failed');
      expect(await readNumbers()).toEqual({
        matched: 3,
        sent: 2,
        unconfirmed: 0,
        skipped: 1,
        failed: 0,
      });
    });

    it("counts her after the plan's cancel too", async () => {
      const [contactId] = await insertWaiting(1);
      await endBroadcast('plan_feature_off');
      await settle(contactId!, 'sent');
      expect(await readNumbers()).toMatchObject({ sent: 1, skipped: 0 });
    });

    it('leaves every other skip as it is', async () => {
      const [contactId] = await insertWaiting(1);
      await inUnit((databaseHandle) =>
        service.skipContactWaitingRecipients({
          databaseHandle,
          organizationId,
          contactId: contactId!,
          reason: 'opted_out',
        }),
      );
      await settle(contactId!, 'sent');
      await settle(contactId!, 'unknown');
      expect(await readNumbers()).toMatchObject({ sent: 0, unconfirmed: 0, skipped: 1 });
    });
  });

  it('a reply of an unknown person counts once and leaves the time her message is shown with', async () => {
    const [contactId] = await insertWaiting(1);
    await settle(contactId!, 'unknown');
    const key = { organizationId, broadcastId, contactId: contactId! };
    const readRow = () =>
      inUnit((databaseHandle) =>
        new BroadcastRecipientRepository(databaseHandle as RequestScopedPostgresDatabase).find(key),
      );
    const settled = await readRow();
    const reply = (repliedAt: Date) =>
      inUnit((databaseHandle) =>
        service.recordContactReply({
          databaseHandle,
          organizationId,
          contactId: contactId!,
          repliedAt,
        }),
      );

    expect(await reply(new Date(settled!.updated_at.getTime() - 60_000))).toBe(0);
    const repliedAt = new Date(settled!.updated_at.getTime() + 60_000);
    expect(await reply(repliedAt)).toBe(1);
    expect(await reply(repliedAt)).toBe(0);
    expect(await readRow()).toMatchObject({
      status: 'unknown',
      replied_at: repliedAt,
      updated_at: settled!.updated_at,
    });
  });
});
