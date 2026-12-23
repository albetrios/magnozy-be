import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { ChannelPortDatabaseHandle } from '@/domains/app/app.channel-ports.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import { broadcastRecipientReportFingerprint } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient-report-cursor.util.js';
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

/**
 * The recipient report's persistence against the database (feat-launch-ui-api-gaps routes-final
 * § 11.B-D2, D3, D7): a made recipient carries a `brr_` public id, the tap stamp is set once and the
 * broadcast's `taps` moves only with it — a button tap (`recordBroadcastTap`) or a link opening
 * (`recordLinkTap`), so `taps` is people (fix-broadcasts-tell-the-truth R5) — and the report reads
 * only its own broadcast's rows. Every statement runs in the organization's job scope
 * (`pnpm test:rls-role` safe).
 */
describe('BroadcastRecipientRepository — the report and the tap (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;

  const inUnit = <T>(callback: (databaseHandle: ChannelPortDatabaseHandle) => Promise<T>) =>
    withAppDatabaseContext({ scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }), callback });

  const repositoryOf = (databaseHandle: ChannelPortDatabaseHandle) =>
    new BroadcastRecipientRepository(databaseHandle as RequestScopedPostgresDatabase);

  async function insertBroadcast(): Promise<{ id: number; public_id: string }> {
    const [row] = await getOperatorDatabase()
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
      .returning({ id: broadcasts.id, public_id: broadcasts.public_id });
    return row!;
  }

  async function insertWaiting(broadcastId: number, contactId: number) {
    const [row] = await inUnit((databaseHandle) =>
      repositoryOf(databaseHandle).insertWaiting({
        organizationId,
        channelAccountId,
        broadcastId,
        contactIds: [contactId],
      }),
    );
    return row!;
  }

  async function readRecipient(publicId: string) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(eq(broadcast_recipients.public_id, publicId));
    return row!;
  }

  async function readTaps(broadcastId: number): Promise<number> {
    const [row] = await getOperatorDatabase()
      .select({ taps: broadcasts.taps })
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcastId));
    return row!.taps;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({
      ownerUserId: (await createTestUser({ email: 'recipient-report@example.com' })).id,
    });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
  });

  it('makes each recipient with a brr_ public id (11.B-D2)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await insertContact({ organizationId, instagramAccountId });

    const row = await insertWaiting(broadcast.id, contact.id);

    expect(row.public_id).toMatch(/^brr_[a-z0-9]{21}$/);
    expect(row.tapped_at).toBeNull();
  });

  const service = new BroadcastRecipientService({ sendingPorts: {} });
  const buttonTap = (broadcastId: number, contactId: number) =>
    inUnit((databaseHandle) =>
      service.recordBroadcastTap({ databaseHandle, organizationId, broadcastId, contactId }),
    );
  const linkTap = (broadcastId: number, contactId: number) =>
    inUnit((databaseHandle) =>
      service.recordLinkTap({ databaseHandle, organizationId, broadcastId, contactId }),
    );

  it('counts each person once in taps, however often she taps, and stamps her first tap (bug 23)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await insertContact({ organizationId, instagramAccountId });
    const other = await insertContact({ organizationId, instagramAccountId });
    const row = await insertWaiting(broadcast.id, contact.id);
    await insertWaiting(broadcast.id, other.id);

    await buttonTap(broadcast.id, contact.id);
    const first = (await readRecipient(row.public_id)).tapped_at;
    expect(first).not.toBeNull();
    await buttonTap(broadcast.id, contact.id);
    await buttonTap(broadcast.id, contact.id);
    await buttonTap(broadcast.id, other.id);

    const after = await readRecipient(row.public_id);
    expect(after.tapped_at?.getTime()).toBe(first?.getTime());
    expect(after.updated_at.getTime()).toBe(row.updated_at.getTime());
    expect(await readTaps(broadcast.id)).toBe(2);
  });

  it('counts two taps of hers at once as one person (bug 23)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await insertContact({ organizationId, instagramAccountId });
    await insertWaiting(broadcast.id, contact.id);

    await Promise.all([
      buttonTap(broadcast.id, contact.id),
      buttonTap(broadcast.id, contact.id),
      linkTap(broadcast.id, contact.id),
    ]);

    expect(await readTaps(broadcast.id)).toBe(1);
  });

  it('counts a link opening once, a button tap after it adds nothing (bug 23)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await insertContact({ organizationId, instagramAccountId });
    const row = await insertWaiting(broadcast.id, contact.id);

    await linkTap(broadcast.id, contact.id);
    expect((await readRecipient(row.public_id)).tapped_at).not.toBeNull();
    expect(await readTaps(broadcast.id)).toBe(1);

    await linkTap(broadcast.id, contact.id);
    await buttonTap(broadcast.id, contact.id);
    expect(await readTaps(broadcast.id)).toBe(1);
  });

  it('counts nothing for a contact with no row — a broadcast past its 90 days (bug 23)', async () => {
    const broadcast = await insertBroadcast();
    const stranger = await insertContact({ organizationId, instagramAccountId });

    await buttonTap(broadcast.id, stranger.id);
    await linkTap(broadcast.id, stranger.id);

    expect(await readTaps(broadcast.id)).toBe(0);
  });

  it("reads only its own broadcast's rows, through the broadcast's split key (11.B-D7)", async () => {
    const broadcast = await insertBroadcast();
    const other = await insertBroadcast();
    const contact = await insertContact({ organizationId, instagramAccountId });
    const mine = await insertWaiting(broadcast.id, contact.id);
    await insertWaiting(other.id, contact.id);

    const page = await inUnit(async (databaseHandle) => {
      const repository = repositoryOf(databaseHandle);
      const target = await repository.findReportBroadcast({
        organizationId,
        broadcastPublicId: broadcast.public_id,
      });
      return repository.listReport({
        organizationId,
        broadcast: target!,
        limit: 25,
        cursor: null,
        filterFingerprint: broadcastRecipientReportFingerprint({
          broadcastPublicId: broadcast.public_id,
          status: undefined,
        }),
      });
    });

    expect(page.items.map((item) => item.public_id)).toEqual([mine.public_id]);
    expect(page.items[0]).toMatchObject({ is_waiting: true, status: 'waiting' });
    expect(page.has_more).toBe(false);
  });
});
