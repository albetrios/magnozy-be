import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  eraseContactRow,
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { insertTrackedLink } from '@/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';

const BROADCASTS_PATH = testApiPath('/app/broadcasts');
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const BROWSER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 350.0';

/** The Broadcast recipient object (11.B.6). */
interface RecipientAnswer {
  id: string;
  contact_id: string | null;
  username: string | null;
  full_name: string | null;
  profile_picture_url: string | null;
  status: string;
  reason: string | null;
  replied: boolean;
  tapped: boolean;
  sent_at: string | null;
  conversation_id: string | null;
}

/** One answered page of the report. */
interface RecipientPage {
  data: RecipientAnswer[];
  meta: {
    recipients_kept_until: string | null;
    pagination: { per_page: number; next: string | null; has_more: boolean };
  };
}

/** The broadcast a test lists: its ids and its start (the recipients' split key). */
interface BroadcastFixture {
  id: number;
  publicId: string;
  startedAt: Date | null;
}

/**
 * The broadcast recipient report `GET /app/broadcasts/{broadcast_id}/recipients`
 * (feat-launch-ui-api-gaps routes-final § 11.B, ROUTE row R12, acceptance A-6): one row per recipient
 * with the listed fields, each status filter (`sent` takes `unknown`; `replied` and `tapped` whatever
 * the status), `waiting` last then the newest `sent_at` first, paging with `after`, an erased
 * contact's row with its contact fields `null`, a draft's empty page, `recipients_kept_until`, the
 * refusals of 11.B.9, and a counted click on one of the broadcast's tracked links stamping her
 * `tapped` once (11.B-D3, D20).
 */
describe('Broadcast recipient report (GET /app/broadcasts/{broadcast_id}/recipients)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  const startedAt = new Date(Date.now() - DAY);

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
  });

  /** Inserts one broadcast as the operator: `sending` since `startedAt`, or a draft never started. */
  async function insertBroadcast({
    organizationId = team.organization.id,
    channelAccountId = account.channel_account_id,
    isDraft = false,
    isDeleted = false,
  }: {
    organizationId?: number;
    channelAccountId?: number;
    isDraft?: boolean;
    isDeleted?: boolean;
  } = {}): Promise<BroadcastFixture> {
    const publicId = generatePublicId('broadcast');
    const status = isDraft ? 'draft' : isDeleted ? 'done' : 'sending';
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: publicId,
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        name: 'Drop',
        status,
        mode: 'now',
        conditions: isDraft ? null : { op: 'and', items: [] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: isDraft ? null : startedAt,
        deleted_at: isDeleted ? new Date() : null,
      })
      .returning({ id: broadcasts.id, started_at: broadcasts.started_at });
    if (row === undefined) throw new Error('broadcast fixture insert returned no row');
    return { id: row.id, publicId, startedAt: row.started_at };
  }

  /** One live contact of the account with display fields. */
  async function newContact(username: string): Promise<{ id: number; public_id: string }> {
    return insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      username,
      full_name: `Full ${username}`,
      profile_picture_url: `https://cdn.example.com/${username}.jpg`,
    });
  }

  /** Inserts one recipient row as the operator, in the broadcast's week part; answers its `brr_` id. */
  async function insertRecipient({
    broadcast,
    contactId,
    status,
    reason = null,
    sentAt = null,
    updatedAt = startedAt,
    repliedAt = null,
    tappedAt = null,
  }: {
    broadcast: BroadcastFixture;
    contactId: number;
    status: 'waiting' | 'sent' | 'skipped' | 'failed' | 'unknown';
    reason?: string | null;
    sentAt?: Date | null;
    updatedAt?: Date;
    repliedAt?: Date | null;
    tappedAt?: Date | null;
  }): Promise<string> {
    const publicId = generatePublicId('broadcastRecipient');
    await getOperatorDatabase()
      .insert(broadcast_recipients)
      .values({
        public_id: publicId,
        organization_id: team.organization.id,
        channel_account_id: account.channel_account_id,
        broadcast_id: broadcast.id,
        contact_id: contactId,
        broadcast_started_at: broadcast.startedAt ?? new Date(),
        status,
        reason,
        sent_at: sentAt,
        replied_at: repliedAt,
        tapped_at: tappedAt,
        created_at: startedAt,
        updated_at: updatedAt,
      });
    return publicId;
  }

  function list(
    broadcastPublicId: string,
    query = '',
    token = team.ownerToken,
  ): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      url: `${BROADCASTS_PATH}/${broadcastPublicId}/recipients${query}`,
      token,
    });
  }

  function pageOf(response: InjectHttpResult): RecipientPage {
    expect(response.statusCode).toBe(200);
    return response.json() as RecipientPage;
  }

  function errorOf(response: InjectHttpResult): {
    reason?: string;
    errors?: { field: string }[];
  } {
    return (response.json() as { error: { reason?: string; errors?: { field: string }[] } }).error;
  }

  /** The `tapped_at` of her row, read as the operator. */
  async function tappedAtOf(recipientPublicId: string): Promise<Date | null> {
    const [row] = await getOperatorDatabase()
      .select({ tapped_at: broadcast_recipients.tapped_at })
      .from(broadcast_recipients)
      .where(eq(broadcast_recipients.public_id, recipientPublicId));
    return row?.tapped_at ?? null;
  }

  /** The broadcasts' `taps` of the test's organization, read as the operator. */
  async function storedTaps(): Promise<number[]> {
    return (await getOperatorDatabase().select({ taps: broadcasts.taps }).from(broadcasts)).map(
      (row) => row.taps,
    );
  }

  /** A broadcast with one recipient of each kind the filters tell apart. */
  async function seedEveryKind(broadcast: BroadcastFixture) {
    const at = (minutes: number) => new Date(startedAt.getTime() + minutes * MINUTE);
    const waiting = await insertRecipient({
      broadcast,
      contactId: (await newContact('waiting.one')).id,
      status: 'waiting',
      updatedAt: at(50),
    });
    const sent = await insertRecipient({
      broadcast,
      contactId: (await newContact('sent.one')).id,
      status: 'sent',
      sentAt: at(10),
      updatedAt: at(10),
      repliedAt: at(30),
    });
    const unknown = await insertRecipient({
      broadcast,
      contactId: (await newContact('unknown.one')).id,
      status: 'unknown',
      reason: 'person_error',
      updatedAt: at(20),
      tappedAt: at(25),
    });
    const skipped = await insertRecipient({
      broadcast,
      contactId: (await newContact('skipped.one')).id,
      status: 'skipped',
      reason: 'opted_out',
      updatedAt: at(5),
    });
    const failed = await insertRecipient({
      broadcast,
      contactId: (await newContact('failed.one')).id,
      status: 'failed',
      reason: 'tries_used_up',
      updatedAt: at(15),
    });
    return { waiting, sent, unknown, skipped, failed, at };
  }

  it('answers one row per recipient with the listed fields, waiting last then the newest sent_at first (A-6)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await newContact('maya.makes');
    const conversation = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
    });
    const sentAt = new Date(startedAt.getTime() + 40 * MINUTE);
    const mine = await insertRecipient({
      broadcast,
      contactId: contact.id,
      status: 'sent',
      sentAt,
      updatedAt: sentAt,
      repliedAt: new Date(sentAt.getTime() + MINUTE),
      tappedAt: new Date(sentAt.getTime() + 2 * MINUTE),
    });
    const rows = await seedEveryKind(broadcast);

    const page = pageOf(await list(broadcast.publicId));

    expect(page.data.map((row) => row.id)).toEqual([
      mine,
      rows.unknown,
      rows.failed,
      rows.sent,
      rows.skipped,
      rows.waiting,
    ]);
    expect(page.data[0]).toEqual({
      id: mine,
      contact_id: contact.public_id,
      username: 'maya.makes',
      full_name: 'Full maya.makes',
      profile_picture_url: 'https://cdn.example.com/maya.makes.jpg',
      status: 'sent',
      reason: null,
      replied: true,
      tapped: true,
      sent_at: sentAt.toISOString(),
      conversation_id: conversation.public_id,
    });
    expect(page.data[0]?.id).toMatch(/^brr_[a-z0-9]{21}$/);
    expect(page.meta.pagination).toMatchObject({ per_page: 25, next: null, has_more: false });
    expect(page.meta.recipients_kept_until).toBe(
      new Date(startedAt.getTime() + 90 * DAY).toISOString(),
    );
  });

  it('shows an unknown result as sent with its updated_at, and a reason only when skipped or failed (11.B-D5)', async () => {
    const broadcast = await insertBroadcast();
    const rows = await seedEveryKind(broadcast);

    const byId = new Map(pageOf(await list(broadcast.publicId)).data.map((row) => [row.id, row]));

    expect(byId.get(rows.unknown)).toMatchObject({
      status: 'sent',
      reason: null,
      sent_at: rows.at(20).toISOString(),
      tapped: true,
    });
    expect(byId.get(rows.skipped)).toMatchObject({
      status: 'skipped',
      reason: 'opted_out',
      sent_at: null,
    });
    expect(byId.get(rows.failed)).toMatchObject({
      status: 'failed',
      reason: 'tries_used_up',
      sent_at: null,
    });
    expect(byId.get(rows.waiting)).toMatchObject({
      status: 'waiting',
      reason: null,
      sent_at: null,
    });
    expect(byId.get(rows.sent)).toMatchObject({ replied: true, tapped: false });
  });

  it('filters by each status value — sent takes unknown, replied and tapped whatever the status (11.B-D6)', async () => {
    const broadcast = await insertBroadcast();
    const rows = await seedEveryKind(broadcast);
    const idsFor = async (status: string) =>
      pageOf(await list(broadcast.publicId, `?status=${status}`)).data.map((row) => row.id);

    expect(await idsFor('waiting')).toEqual([rows.waiting]);
    expect(await idsFor('sent')).toEqual([rows.unknown, rows.sent]);
    expect(await idsFor('skipped')).toEqual([rows.skipped]);
    expect(await idsFor('failed')).toEqual([rows.failed]);
    expect(await idsFor('replied')).toEqual([rows.sent]);
    expect(await idsFor('tapped')).toEqual([rows.unknown]);
  });

  it('pages with after: no row twice, waiting rows after the settled ones, has_more false at the end', async () => {
    const broadcast = await insertBroadcast();
    const rows = await seedEveryKind(broadcast);
    const seen: string[] = [];
    let after: string | null = null;
    for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
      const query: string =
        after === null ? '?limit=2' : `?limit=2&after=${encodeURIComponent(after)}`;
      const page = pageOf(await list(broadcast.publicId, query));
      seen.push(...page.data.map((row) => row.id));
      after = page.meta.pagination.next;
      if (!page.meta.pagination.has_more) break;
    }
    expect(seen).toEqual([rows.unknown, rows.failed, rows.sent, rows.skipped, rows.waiting]);
    expect(after).toBeNull();
  });

  it('pages among the waiting rows when the cursor ends on one', async () => {
    const broadcast = await insertBroadcast();
    const at = (minutes: number) => new Date(startedAt.getTime() + minutes * MINUTE);
    const newest = await insertRecipient({
      broadcast,
      contactId: (await newContact('waiting.a')).id,
      status: 'waiting',
      updatedAt: at(3),
    });
    const middle = await insertRecipient({
      broadcast,
      contactId: (await newContact('waiting.b')).id,
      status: 'waiting',
      updatedAt: at(2),
    });
    const oldest = await insertRecipient({
      broadcast,
      contactId: (await newContact('waiting.c')).id,
      status: 'waiting',
      updatedAt: at(1),
    });

    const first = pageOf(await list(broadcast.publicId, '?status=waiting&limit=1'));
    expect(first.data.map((row) => row.id)).toEqual([newest]);
    const second = pageOf(
      await list(
        broadcast.publicId,
        `?status=waiting&limit=2&after=${encodeURIComponent(first.meta.pagination.next ?? '')}`,
      ),
    );
    expect(second.data.map((row) => row.id)).toEqual([middle, oldest]);
    expect(second.meta.pagination.has_more).toBe(false);
  });

  it('answers 400 on after for a cursor of another filter or one this server did not mint (11.B-E1)', async () => {
    const broadcast = await insertBroadcast();
    await seedEveryKind(broadcast);
    const first = pageOf(await list(broadcast.publicId, '?limit=1'));

    const otherFilter = await list(
      broadcast.publicId,
      `?status=failed&limit=1&after=${encodeURIComponent(first.meta.pagination.next ?? '')}`,
    );
    expect(otherFilter.statusCode).toBe(400);
    expect(errorOf(otherFilter).errors?.map((item) => item.field)).toEqual(['after']);

    const forged = await list(broadcast.publicId, '?after=not-a-cursor');
    expect(forged.statusCode).toBe(400);
    expect(errorOf(forged).errors?.map((item) => item.field)).toEqual(['after']);
  });

  it('answers 400 on an unknown status, a limit out of range or an unknown parameter (11.B-E1)', async () => {
    const broadcast = await insertBroadcast();
    for (const query of [
      '?status=unknown',
      '?status=opened',
      '?limit=0',
      '?limit=101',
      '?q=maya',
    ]) {
      const response = await list(broadcast.publicId, query);
      expect(response.statusCode, query).toBe(400);
    }
  });

  it('keeps an erased contact’s row with its contact fields and conversation null (11.B-Q2)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await newContact('erased.one');
    await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
    });
    const recipient = await insertRecipient({
      broadcast,
      contactId: contact.id,
      status: 'sent',
      sentAt: startedAt,
    });
    await eraseContactRow({
      organizationPublicId: team.organization.public_id,
      organizationId: team.organization.id,
      contactId: contact.id,
    });

    const [row] = pageOf(await list(broadcast.publicId)).data;

    expect(row).toMatchObject({
      id: recipient,
      contact_id: null,
      username: null,
      full_name: null,
      profile_picture_url: null,
      conversation_id: null,
      status: 'sent',
    });
  });

  it('answers an empty page with recipients_kept_until null for a draft (11.B-D8)', async () => {
    const draft = await insertBroadcast({ isDraft: true });

    const page = pageOf(await list(draft.publicId));

    expect(page.data).toEqual([]);
    expect(page.meta.recipients_kept_until).toBeNull();
    expect(page.meta.pagination).toMatchObject({ next: null, has_more: false });
  });

  it('answers 404 broadcast_not_found for a deleted, unknown or another organization’s broadcast (11.B-E2)', async () => {
    const deleted = await insertBroadcast({ isDeleted: true });
    expect(errorOf(await list(deleted.publicId)).reason).toBe('broadcast_not_found');
    expect(errorOf(await list(generatePublicId('broadcast'))).reason).toBe('broadcast_not_found');

    const otherTeam = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({
      organizationId: otherTeam.organization.id,
    });
    const foreign = await insertBroadcast({
      organizationId: otherTeam.organization.id,
      channelAccountId: otherAccount.channel_account_id,
    });
    const response = await list(foreign.publicId);
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('broadcast_not_found');
  });

  it('lets a Viewer read it, and answers a personal organization 404 team_organization_required (11.B-E3)', async () => {
    const broadcast = await insertBroadcast();
    await seedEveryKind(broadcast);
    expect(pageOf(await list(broadcast.publicId, '', team.viewerToken)).data).toHaveLength(5);

    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.AUTOMATION_READ],
    });
    const response = await list(broadcast.publicId, '', personal.token);
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('team_organization_required');
  });

  it('stamps tapped once on her first counted click of one of the broadcast’s links (11.B-D3, D20)', async () => {
    const broadcast = await insertBroadcast();
    const contact = await newContact('clicker.one');
    const recipient = await insertRecipient({
      broadcast,
      contactId: contact.id,
      status: 'sent',
      sentAt: startedAt,
    });
    const firstLink = await insertTrackedLink({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
      source: { broadcastId: broadcast.id },
      slot: 'button_1',
    });
    const secondLink = await insertTrackedLink({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
      source: { broadcastId: broadcast.id },
      slot: 'button_2',
    });
    const open = (code: string, userAgent = BROWSER_AGENT) =>
      app.inject({ method: 'GET', url: `/l/${code}`, headers: { 'user-agent': userAgent } });

    expect((await open(firstLink.code, 'facebookexternalhit/1.1')).statusCode).toBe(302);
    expect(await tappedAtOf(recipient)).toBeNull();

    expect((await open(firstLink.code)).statusCode).toBe(302);
    const firstTap = await tappedAtOf(recipient);
    expect(firstTap).not.toBeNull();

    expect((await open(secondLink.code)).statusCode).toBe(302);
    expect((await open(firstLink.code)).statusCode).toBe(302);
    expect((await tappedAtOf(recipient))?.getTime()).toBe(firstTap?.getTime());
    // The opening counted her in the broadcast's `taps`, once (fix-broadcasts-tell-the-truth BR2).
    expect(await storedTaps()).toEqual([1]);

    const tapped = pageOf(await list(broadcast.publicId, '?status=tapped')).data;
    expect(tapped.map((row) => [row.id, row.tapped])).toEqual([[recipient, true]]);
  });
});
