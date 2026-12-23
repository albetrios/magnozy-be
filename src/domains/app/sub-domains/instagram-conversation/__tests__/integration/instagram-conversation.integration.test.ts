import { decodeListCursor } from '@/shared/utils/http/pagination.util.js';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedAllPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import {
  CONTACT_AD_CHAT_WINDOW_MS,
  CONTACT_CHAT_WINDOW_MS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  getOperatorDatabase,
  type OperatorQuery,
  operatorQuery,
  waitForLockWait,
  withOperatorTransaction,
} from '@/tests/helpers/operator-database.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
  insertInstagramConversationMessage,
  readInstagramConversationRow,
  readMembership,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  INSTAGRAM_SEND_FAST_QUEUE_NAME,
  enqueueInstagramSendFastMessage,
  instagramSendFastMessageJobId,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import {
  INSTAGRAM_SEND_SLOW_QUEUE_NAME,
  instagramSendLaneTurnJobId,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';

const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** The path of one conversation, or of one of its actions. */
function conversationPath(conversationPublicId: string, action?: string): string {
  return `${CONVERSATIONS_PATH}/${conversationPublicId}${action === undefined ? '' : `/${action}`}`;
}

/** The Instagram conversation object as the routes answer it (2.A.6). */
interface ConversationAnswer {
  id: string;
  contact: { id: string; username: string | null };
  channel_account_id: string;
  state: string;
  taken_by: string | null;
  taken_by_member_id: string | null;
  snoozed_until: string | null;
  unread_count: number;
  last_message: { sender_type: string; kind: string | null; preview: string | null };
  window: { is_open: boolean; ends_at: string | null; kind: string };
  updated_at: string;
}

/**
 * Routes 155–162 of the team inbox (feat-instagram-inbox routes-final § 2.A, ROUTE row R7) over
 * HTTP: the list and its filters, the counts (and their account filter — feat-launch-ui-api-gaps
 * § 8, A-11), the changes poll and its cursor, one conversation, the change (state, assignment,
 * snooze, `record_changed`), take / release with their conflicts, mark read, mark unread (A-10),
 * the Viewer's reads and refused writes, the audit entries, team-only, and another organization's
 * conversation (404, unchanged).
 */
describe('Instagram conversation routes (list, counts, changes, open, change, take, release, read, unread)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let conversation: InstagramConversationFixtureRow;
  let contactPublicId: string;
  let contactId: number;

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
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      username: 'jane.doe',
      tags: ['vip'],
      last_direct_message_received_at: new Date(),
    });
    contactPublicId = contact.public_id;
    contactId = contact.id;
    conversation = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
      state: 'waiting_on_us',
      unread_count: 2,
      last_message_preview: 'Do you ship to Pune?',
    });
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function errorOf(response: InjectHttpResult): { reason?: string; errors?: { field: string }[] } {
    return (response.json() as { error: { reason?: string; errors?: { field: string }[] } }).error;
  }

  function request({
    method,
    url,
    token = team.editorToken,
    payload,
  }: {
    method: 'GET' | 'PATCH' | 'POST' | 'DELETE';
    url: string;
    token?: string;
    payload?: unknown;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method,
      url,
      token,
      ...(payload === undefined ? {} : { payload }),
    });
  }

  describe('reads (155–158)', () => {
    it('lists the conversation with its contact, window and newest message, and filters it', async () => {
      const list = await request({
        method: 'GET',
        url: CONVERSATIONS_PATH,
        token: team.viewerToken,
      });
      expect(list.statusCode).toBe(200);
      const [item] = dataOf<ConversationAnswer[]>(list);
      expect(item).toMatchObject({
        id: conversation.public_id,
        contact: { id: contactPublicId, username: 'jane.doe' },
        channel_account_id: account.public_id,
        state: 'waiting_on_us',
        taken_by: null,
        unread_count: 2,
        last_message: { sender_type: 'contact', preview: 'Do you ship to Pune?' },
        window: { is_open: true, kind: 'standard' },
      });
      const filters: Array<[string, number]> = [
        ['state=closed', 0],
        ['state=waiting_on_us', 1],
        ['assignee=none', 1],
        ['assignee=me', 0],
        ['is_unread=true', 1],
        ['is_unread=false', 0],
        ['is_window_closing=true', 0],
        ['tag=vip', 1],
        ['tag=other', 0],
        ['q=jane', 1],
        // A leading @ is dropped after the length check (fix-lane-nine-edge-cases C2, AC6).
        ['q=%40jane', 1],
        // "@" and one letter is checked once, as typed, then searches the letter (fix-partly-fixed-bugs IC1, bug 65).
        ['q=%40j', 1],
        ['q=%40%20j', 1],
        ['q=nobody', 0],
        [`channel_account_id=${account.public_id}`, 1],
        ['channel_account_id=cha_000000000000000000000', 0],
      ];
      for (const [query, expected] of filters) {
        const page = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?${query}` });
        expect(page.statusCode, query).toBe(200);
        expect(dataOf<unknown[]>(page), query).toHaveLength(expected);
      }
    });

    it('a reaction taken in as her newest message: last_message is kind reaction with her emoji as the preview, in the list and the one conversation (fix-lane-twelve-edge-cases RE4, #4)', async () => {
      await new InstagramConversationMessageService(
        {} as InstagramConversationMessageServiceDependencies,
      ).recordInboundMessage({
        databaseHandle: getOperatorDatabase() as unknown as WorkerDatabaseHandle,
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId,
        message: {
          metaMessageId: null,
          kind: 'reaction',
          text: null,
          attachments: [],
          replyToMetaMessageId: null,
          reaction: { emoji: '❤️', target_meta_message_id: 'm_ours' },
        },
        sentAt: new Date(),
      });

      const list = await request({ method: 'GET', url: CONVERSATIONS_PATH });
      const one = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/${conversation.public_id}`,
      });

      const reacted = { sender_type: 'contact', kind: 'reaction', preview: '❤️' };
      expect(dataOf<ConversationAnswer[]>(list)[0]?.last_message).toMatchObject(reacted);
      expect(dataOf<ConversationAnswer>(one).last_message).toMatchObject(reacted);
      // A reaction is uncounted: the unread count is unchanged.
      expect(dataOf<ConversationAnswer>(one).unread_count).toBe(2);
    });

    it('matches the tag filter as typed and single-spaced: a legacy two-space tag finds both spellings (fix-lane-nine-edge-cases C4, #56)', async () => {
      // One contact tagged before the one-space rule, one since.
      const conversationTagged = async (tags: string[]) => {
        const contact = await insertContact({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
          tags,
        });
        return insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: contact.id,
        });
      };
      const legacy = await conversationTagged(['sale  2026']);
      const spaced = await conversationTagged(['sale 2026']);
      const composed = await conversationTagged(['caf\u00E9']);
      const decomposed = await conversationTagged(['cafe\u0301']);
      const listedIds = async (tag: string) => {
        const page = await request({
          method: 'GET',
          url: `${CONVERSATIONS_PATH}?tag=${encodeURIComponent(tag)}`,
        });
        expect(page.statusCode, tag).toBe(200);
        return dataOf<ConversationAnswer[]>(page)
          .map((item) => item.id)
          .sort();
      };

      expect(await listedIds('sale  2026')).toEqual([legacy.public_id, spaced.public_id].sort());
      expect(await listedIds('sale 2026')).toEqual([spaced.public_id]);
      // Either Unicode form finds both (fix-audience-tags-notes-and-filters TG1, bug 9).
      for (const tag of ['caf\u00E9', 'cafe\u0301']) {
        expect(await listedIds(tag)).toEqual([composed.public_id, decomposed.public_id].sort());
      }
      expect(await listedIds('vip')).toEqual([conversation.public_id]);
    });

    it('lists the window closing within 2 hours', async () => {
      await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        last_direct_message_received_at: new Date(
          Date.now() - CONTACT_CHAT_WINDOW_MS + 60 * 60 * 1000,
        ),
      }).then((closing) =>
        insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: closing.id,
        }),
      );
      const page = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?is_window_closing=true`,
      });
      expect(dataOf<unknown[]>(page)).toHaveLength(1);
    });

    it('lists the ad window closing within 2 hours, not a 24-hour end the ad window outlasts (L-D5)', async () => {
      const hour = 60 * 60 * 1000;
      const conversationWith = async ({
        lastDirectMessageAt,
        adStartedAt,
      }: {
        lastDirectMessageAt: Date;
        adStartedAt: Date;
      }) => {
        const contact = await insertContact({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
          last_direct_message_received_at: lastDirectMessageAt,
        });
        await operatorQuery`UPDATE app.contact_activities SET ad_conversation_started_at = ${adStartedAt}
          WHERE contact_id = ${contact.id}`;
        return insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: contact.id,
        });
      };
      // Her ad window ends in an hour; her last DM is three days old.
      const adClosing = await conversationWith({
        lastDirectMessageAt: new Date(Date.now() - 72 * hour),
        adStartedAt: new Date(Date.now() - CONTACT_AD_CHAT_WINDOW_MS + hour),
      });
      // Her 24-hour window ends in an hour, but her ad window stays open for days.
      await conversationWith({
        lastDirectMessageAt: new Date(Date.now() - CONTACT_CHAT_WINDOW_MS + hour),
        adStartedAt: new Date(Date.now() - 24 * hour),
      });
      const page = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?is_window_closing=true`,
      });
      expect(dataOf<ConversationAnswer[]>(page).map((item) => item.id)).toEqual([
        adClosing.public_id,
      ]);
    });

    it('pages newest message first with a cursor', async () => {
      const older = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const olderConversation = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: older.id,
        last_message_at: new Date(Date.now() - 60_000),
      });
      const first = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?limit=1` });
      expect(dataOf<ConversationAnswer[]>(first).map((item) => item.id)).toEqual([
        conversation.public_id,
      ]);
      const next = (first.json() as { meta: { pagination: { next: string } } }).meta.pagination
        .next;
      const second = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?limit=1&after=${encodeURIComponent(next)}`,
      });
      expect(dataOf<ConversationAnswer[]>(second).map((item) => item.id)).toEqual([
        olderConversation.public_id,
      ]);
    });

    it('refuses a short q (an @ alone too — the length reads the typed text) and an unknown parameter with 400', async () => {
      for (const query of ['q=j', 'q=%40', 'sort=name']) {
        const page = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?${query}` });
        expect(page.statusCode, query).toBe(400);
      }
    });

    it('counts unread, mine, unassigned and waiting on us', async () => {
      const counts = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` });
      expect(counts.statusCode).toBe(200);
      expect(dataOf(counts)).toEqual({ unread: 1, mine: 0, unassigned: 1, waiting_on_us: 1 });
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      expect(dataOf(await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` }))).toEqual(
        {
          unread: 1,
          mine: 1,
          unassigned: 0,
          waiting_on_us: 1,
        },
      );
      // After a read and a release (AC-1.3): nothing unread, nothing mine, one unassigned.
      await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        payload: {},
      });
      await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'release'),
        payload: {},
      });
      expect(
        dataOf(await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` })),
      ).toMatchObject({ unread: 0, mine: 0, unassigned: 1 });
    });

    it('counts one account with channel_account_id, the whole organization without it, and zeros for an unknown account (feat-launch-ui-api-gaps A-11, 8-D3, 8-Q2)', async () => {
      // A second account of the team: one unread, waiting-on-us conversation the Editor holds.
      const secondAccount = await insertInstagramAccount({ organizationId: team.organization.id });
      const secondContact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: secondAccount.id,
        username: 'sam.lee',
      });
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });
      await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: secondAccount.channel_account_id,
        contactId: secondContact.id,
        state: 'waiting_on_us',
        unread_count: 4,
        taken_by: 'team_member',
        taken_by_membership_id: editorMembership.id,
        taken_at: new Date(),
      });
      const countsOf = async (query: string) => {
        const response = await request({
          method: 'GET',
          url: `${CONVERSATIONS_PATH}/counts${query}`,
          token: team.viewerToken,
        });
        expect(response.statusCode, query).toBe(200);
        return dataOf(response);
      };
      expect(await countsOf('')).toEqual({ unread: 2, mine: 0, unassigned: 1, waiting_on_us: 2 });
      expect(await countsOf(`?channel_account_id=${account.public_id}`)).toEqual({
        unread: 1,
        mine: 0,
        unassigned: 1,
        waiting_on_us: 1,
      });
      expect(await countsOf(`?channel_account_id=${secondAccount.public_id}`)).toEqual({
        unread: 1,
        mine: 0,
        unassigned: 0,
        waiting_on_us: 1,
      });
      // "mine" is the caller's, filtered by the account too.
      const editorCounts = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/counts?channel_account_id=${secondAccount.public_id}`,
      });
      expect(dataOf(editorCounts)).toMatchObject({ mine: 1 });
      // An unknown id, and another organization's account, answer all four 0 (8-Q2).
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      for (const unknown of ['cha_000000000000000000000', otherAccount.public_id]) {
        expect(await countsOf(`?channel_account_id=${unknown}`), unknown).toEqual({
          unread: 0,
          mine: 0,
          unassigned: 0,
          waiting_on_us: 0,
        });
      }
    });

    it('refuses a channel_account_id that is not a cha_… id, and an unknown parameter, with 400 (8-E3)', async () => {
      for (const query of ['channel_account_id=igcv_000000000000000000000', 'state=open']) {
        const response = await request({
          method: 'GET',
          url: `${CONVERSATIONS_PATH}/counts?${query}`,
        });
        expect(response.statusCode, query).toBe(400);
      }
      const invalid = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/counts?channel_account_id=nope`,
      });
      expect(errorOf(invalid).errors?.map((entry) => entry.field)).toContain(
        'querystring.channel_account_id',
      );
    });

    it('polls changes from a first time, then from next_since — trailing the newest change by the settle horizon — and asks for a reload after 24 hours', async () => {
      const since = new Date(Date.now() - 60_000).toISOString();
      const first = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${since}`,
      });
      expect(first.statusCode).toBe(200);
      const firstBody = first.json() as {
        data: ConversationAnswer[];
        meta: { next_since: string; is_full_reload_needed: boolean };
      };
      expect(firstBody.data.map((item) => item.id)).toEqual([conversation.public_id]);
      expect(firstBody.meta.is_full_reload_needed).toBe(false);
      // next_since trails the newest change by the settle horizon (30 s): a change still committing
      // is read again — inside the window the same conversation comes back and the cursor holds.
      const repeat = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${encodeURIComponent(firstBody.meta.next_since)}`,
      });
      expect(repeat.statusCode, repeat.body).toBe(200);
      const repeatBody = repeat.json() as {
        data: ConversationAnswer[];
        meta: { next_since: string };
      };
      expect(repeatBody.data.map((item) => item.id)).toEqual([conversation.public_id]);
      // The cursor follows the horizon (now − 30 s): it moves forward, never past it — so a
      // change still inside the window is read again (cursors are sealed, compare what they carry).
      const firstAt = Date.parse(decodeListCursor(firstBody.meta.next_since)?.created_at ?? '');
      const repeatAt = Date.parse(decodeListCursor(repeatBody.meta.next_since)?.created_at ?? '');
      expect(repeatAt).toBeGreaterThanOrEqual(firstAt);
      expect(repeatAt).toBeLessThanOrEqual(Date.now() - 29_000);
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      const changed = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${encodeURIComponent(firstBody.meta.next_since)}`,
      });
      expect(dataOf<ConversationAnswer[]>(changed).map((item) => item.taken_by)).toEqual([
        'team_member',
      ]);
      const stale = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()}`,
      });
      expect(
        (stale.json() as { meta: { is_full_reload_needed: boolean } }).meta.is_full_reload_needed,
      ).toBe(true);
      expect(dataOf<unknown[]>(stale)).toHaveLength(0);
      const malformed = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=yesterday`,
      });
      expect(malformed.statusCode).toBe(400);
      expect(errorOf(malformed).errors?.[0]?.field).toBe('since');
    });

    it("asks for a reload when since is later than the server's time — a device clock ahead — then polls from that next_since as usual (fix-lane-nine-edge-cases C3, AC5)", async () => {
      const ahead = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${new Date(Date.now() + 60 * 60_000).toISOString()}`,
      });

      expect(ahead.statusCode, ahead.body).toBe(200);
      const aheadBody = ahead.json() as {
        data: ConversationAnswer[];
        meta: { next_since: string; is_full_reload_needed: boolean };
      };
      expect(aheadBody.meta.is_full_reload_needed).toBe(true);
      expect(aheadBody.data).toHaveLength(0);
      // next_since is the server's now minus the settle window, not the time the device sent.
      const nextAt = Date.parse(decodeListCursor(aheadBody.meta.next_since)?.created_at ?? '');
      const settledNow = Date.now() - INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS * 1_000;
      expect(Math.abs(nextAt - settledNow)).toBeLessThan(5_000);

      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      const polled = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${encodeURIComponent(aheadBody.meta.next_since)}`,
      });
      expect(polled.statusCode, polled.body).toBe(200);
      expect(
        (polled.json() as { meta: { is_full_reload_needed: boolean } }).meta.is_full_reload_needed,
      ).toBe(false);
      expect(dataOf<ConversationAnswer[]>(polled).map((item) => item.taken_by)).toEqual([
        'team_member',
      ]);
    });

    it('opens one conversation, and answers 404 instagram_conversation_not_found once its contact is erased', async () => {
      const opened = await request({
        method: 'GET',
        url: conversationPath(conversation.public_id),
      });
      expect(opened.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(opened).id).toBe(conversation.public_id);
      const erased = await request({
        method: 'DELETE',
        url: testApiPath(`/app/contacts/${contactPublicId}`),
        token: team.ownerToken,
      });
      expect(erased.statusCode).toBe(204);
      const gone = await request({ method: 'GET', url: conversationPath(conversation.public_id) });
      expect(gone.statusCode).toBe(404);
      expect(errorOf(gone).reason).toBe('instagram_conversation_not_found');
    });
  });

  describe('writes (159–162)', () => {
    it('changes state, assigns, snoozes and audits the changed fields', async () => {
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });
      const snoozedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const changed = await request({
        method: 'PATCH',
        url: conversationPath(conversation.public_id),
        payload: {
          state: 'closed',
          taken_by_member_id: editorMembership.public_id,
          snoozed_until: snoozedUntil,
        },
      });
      expect(changed.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(changed)).toMatchObject({
        state: 'closed',
        taken_by: 'team_member',
        taken_by_member_id: editorMembership.public_id,
        snoozed_until: snoozedUntil,
      });
      const audits = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.instagram_conversation.update',
      });
      expect(audits[0]?.metadata).toMatchObject({
        instagram_conversation_public_id: conversation.public_id,
        changed_fields: ['state', 'taken_by_member_id', 'snoozed_until'],
      });
      const unassigned = await request({
        method: 'PATCH',
        url: conversationPath(conversation.public_id),
        payload: { taken_by_member_id: null, snoozed_until: null },
      });
      expect(dataOf<ConversationAnswer>(unassigned)).toMatchObject({
        taken_by: null,
        taken_by_member_id: null,
        snoozed_until: null,
      });
    });

    it('refuses a past snooze, an unknown member, an empty body (400) and a stale expected_updated_at (409)', async () => {
      const refusals: Array<[unknown, number]> = [
        [{ snoozed_until: new Date(Date.now() - 60_000).toISOString() }, 400],
        [{ snoozed_until: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString() }, 400],
        [{ taken_by_member_id: 'mem_000000000000000000000' }, 400],
        [{}, 400],
        [{ state: 'closed', expected_updated_at: '2020-01-01T00:00:00.000Z' }, 409],
      ];
      for (const [payload, status] of refusals) {
        const response = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload,
        });
        expect(response.statusCode, JSON.stringify(payload)).toBe(status);
      }
      expect((await readInstagramConversationRow(conversation.id))?.state).toBe('waiting_on_us');
    });

    it('closing a taken conversation ends the hold — the automations resume (I-D3, CV4, AC-3.2)', async () => {
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });

      const closed = await request({
        method: 'PATCH',
        url: conversationPath(conversation.public_id),
        payload: { state: 'closed' },
      });

      expect(closed.statusCode, closed.body).toBe(200);
      expect(dataOf<ConversationAnswer>(closed)).toMatchObject({
        state: 'closed',
        taken_by: null,
        taken_by_member_id: null,
      });
    });

    it('takes, keeps a repeat unchanged, refuses another member (409) and releases', async () => {
      const taken = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'take'),
      });
      expect(taken.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(taken).taken_by).toBe('team_member');
      const again = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'take'),
      });
      expect(again.statusCode).toBe(200);
      const stolen = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'take'),
        token: team.adminToken,
      });
      expect(stolen.statusCode).toBe(409);
      expect(errorOf(stolen).reason).toBe('instagram_conversation_taken');
      const takes = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.instagram_conversation.take',
      });
      expect(takes).toHaveLength(1);
      const released = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'release'),
        token: team.adminToken,
      });
      expect(released.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(released).taken_by).toBeNull();
      const notTaken = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'release'),
      });
      expect(notTaken.statusCode).toBe(409);
      expect(errorOf(notTaken).reason).toBe('instagram_conversation_not_taken');
    });

    it('takes over a conversation the Instagram app holds', async () => {
      const other = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const held = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: other.id,
        taken_by: 'instagram_app',
        taken_at: new Date(),
      });
      const taken = await request({
        method: 'POST',
        url: conversationPath(held.public_id, 'take'),
      });
      expect(taken.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(taken).taken_by).toBe('team_member');
    });

    it('marks read — all, or up to a message — and answers 404 for another conversation message', async () => {
      const now = Date.now();
      const firstMessage = await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 120_000),
      });
      await insertInstagramConversationMessage({ conversation, sentAt: new Date(now - 60_000) });
      const upTo = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
        payload: { up_to_message_id: firstMessage },
      });
      expect(upTo.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(upTo).unread_count).toBe(1);
      const all = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
      });
      expect(dataOf<ConversationAnswer>(all).unread_count).toBe(0);
      const unknown = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        payload: { up_to_message_id: 'igcm_000000000000000000000' },
      });
      expect(unknown.statusCode).toBe(404);
      expect(errorOf(unknown).reason).toBe('instagram_conversation_message_not_found');
    });

    it('marks read up to a message — her reactions after it never count as unread, as at the intake (fix-mark-read-reactions AC-1, AC-2)', async () => {
      const now = Date.now();
      const cut = await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 240_000),
      });
      await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 180_000),
        kind: 'reaction',
      });
      await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 120_000),
        kind: 'reaction',
      });
      const reactionsOnly = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
        payload: { up_to_message_id: cut },
      });
      expect(reactionsOnly.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(reactionsOnly).unread_count).toBe(0);

      await insertInstagramConversationMessage({ conversation, sentAt: new Date(now - 60_000) });
      const textAndReactions = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
        payload: { up_to_message_id: cut },
      });
      expect(textAndReactions.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(textAndReactions).unread_count).toBe(1);
    });

    it('marks unread: the list, the counts and the poll show it, a repeat keeps the count, and a read sets it back (feat-launch-ui-api-gaps A-10, 8-D1–8-D2, 8-Q3)', async () => {
      const read = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
      });
      expect(dataOf<ConversationAnswer>(read).unread_count).toBe(0);
      const readRow = await readInstagramConversationRow(conversation.id);
      const lastReadAt = readRow?.last_read_at;
      expect(lastReadAt).toBeInstanceOf(Date);
      expect(
        dataOf<unknown[]>(
          await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?is_unread=true` }),
        ),
      ).toHaveLength(0);
      expect(
        dataOf(await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` })),
      ).toMatchObject({ unread: 0 });

      // Unread — by a Viewer (contact:read, as /read), with no body and with an empty one. The poll
      // cursor sits just past the read's change, so only the unread's own change can report it.
      const since = new Date((readRow?.updated_at.getTime() ?? 0) + 1).toISOString();
      const unread = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'unread'),
        token: team.viewerToken,
      });
      expect(unread.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(unread)).toMatchObject({
        id: conversation.public_id,
        unread_count: 1,
      });
      const unreadRow = await readInstagramConversationRow(conversation.id);
      expect(unreadRow?.unread_count).toBe(1);
      // The last real read is kept (8-D2); updated_at is bumped for the poll.
      expect(unreadRow?.last_read_at?.getTime()).toBe(lastReadAt?.getTime());
      expect(unreadRow?.updated_at.getTime()).toBeGreaterThan(readRow?.updated_at.getTime() ?? 0);
      // Unread in the list's filter and in the counts (A-10); the poll reports it.
      const unreadPage = dataOf<ConversationAnswer[]>(
        await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?is_unread=true` }),
      );
      expect(unreadPage.map((item) => item.id)).toEqual([conversation.public_id]);
      expect(
        dataOf(await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` })),
      ).toMatchObject({ unread: 1 });
      expect(
        dataOf(
          await request({
            method: 'GET',
            url: `${CONVERSATIONS_PATH}/counts?channel_account_id=${account.public_id}`,
          }),
        ),
      ).toMatchObject({ unread: 1 });
      const changes = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${encodeURIComponent(since)}`,
      });
      expect(dataOf<ConversationAnswer[]>(changes).map((item) => item.id)).toContain(
        conversation.public_id,
      );

      // A repeat — and one on a conversation with more unread — keeps the count (greatest, 8-Q3).
      const repeat = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'unread'),
        payload: {},
      });
      expect(repeat.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(repeat).unread_count).toBe(1);
      await operatorQuery`
        UPDATE app.instagram_conversations SET unread_count = 5 WHERE id = ${conversation.id}`;
      const kept = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'unread'),
      });
      expect(dataOf<ConversationAnswer>(kept).unread_count).toBe(5);

      // Unread then read: back to 0 as today (8.10).
      const readAgain = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
      });
      expect(dataOf<ConversationAnswer>(readAgain).unread_count).toBe(0);
      // No audit entry, as mark read (8-D1).
      const audits = await operatorQuery<Array<{ action: string }>>`
        SELECT action FROM audit.outbox
        WHERE organization_public_id = ${team.organization.public_id}
          AND action LIKE 'app.instagram_conversation.%'`;
      expect(audits).toEqual([]);
    });

    it('refuses a body on mark unread with 400 (strict empty body, 8-D1)', async () => {
      const response = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'unread'),
        payload: { unread_count: 3 },
      });
      expect(response.statusCode).toBe(400);
      expect((await readInstagramConversationRow(conversation.id))?.unread_count).toBe(2);
    });

    it("leaving releases the leaver's conversations — another member's stays held, the released one counts unassigned (fix-lane-nine-edge-cases C5, AC4)", async () => {
      const other = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const adminHeld = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: other.id,
      });
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      await request({
        method: 'POST',
        url: conversationPath(adminHeld.public_id, 'take'),
        token: team.adminToken,
      });

      const left = await request({
        method: 'POST',
        url: testApiPath('/tenancy/organization/leave'),
      });

      expect(left.statusCode, left.body).toBe(200);
      const released = await request({
        method: 'GET',
        url: conversationPath(conversation.public_id),
        token: team.ownerToken,
      });
      expect(dataOf<ConversationAnswer>(released)).toMatchObject({
        taken_by: null,
        taken_by_member_id: null,
      });
      const kept = await request({
        method: 'GET',
        url: conversationPath(adminHeld.public_id),
        token: team.ownerToken,
      });
      expect(dataOf<ConversationAnswer>(kept).taken_by).toBe('team_member');
      expect(dataOf<ConversationAnswer>(kept).taken_by_member_id).not.toBeNull();
      const counts = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/counts`,
        token: team.ownerToken,
      });
      expect(dataOf<{ unassigned: number }>(counts).unassigned).toBe(1);
    });

    it('deleting the account releases the conversations its memberships hold in every team organization (fix-lane-nine-edge-cases C5, #58)', async () => {
      // The editor holds this team's conversation, and one of a second team they belong to.
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      const otherTeam = await createInstagramTeam();
      const otherMembership = await createMembership({
        userId: team.editor.id,
        organizationId: otherTeam.organization.id,
        roleId: (
          await createRoleWithPermissions({
            organizationId: otherTeam.organization.id,
            permissionCodes: [],
          })
        ).id,
      });
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const otherContact = await insertContact({
        organizationId: otherTeam.organization.id,
        instagramAccountId: otherAccount.id,
      });
      const otherHeld = await insertInstagramConversation({
        organizationId: otherTeam.organization.id,
        channelAccountId: otherAccount.channel_account_id,
        contactId: otherContact.id,
        taken_by: 'team_member',
        taken_by_membership_id: otherMembership.id,
        taken_at: new Date(),
      });
      expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
        taken_by: 'team_member',
      });

      const deleted = await injectAuthenticated(app, {
        method: 'DELETE',
        url: testApiPath('/users/me'),
        token: await generateTestToken({ userId: team.editor.public_id, stepUp: true }),
      });

      expect(deleted.statusCode, deleted.body).toBe(204);
      for (const conversationId of [conversation.id, otherHeld.id]) {
        expect(await readInstagramConversationRow(conversationId)).toMatchObject({
          taken_by: null,
          taken_by_membership_id: null,
          taken_at: null,
        });
      }
    });

    /** One of the team's default roles, by name. */
    async function readRole(name: string): Promise<{ id: number; public_id: string }> {
      const [role] = await operatorQuery<Array<{ id: string; public_id: string }>>`
        SELECT id::text, public_id FROM tenancy.roles
        WHERE organization_id = ${team.organization.id} AND name = ${name} AND deleted_at IS NULL`;
      if (role === undefined) throw new Error(`no ${name} role`);
      return { id: Number(role.id), public_id: role.public_id };
    }

    /** The Owner changes a member's role over HTTP. */
    async function changeRole({
      membership,
      roleName,
    }: {
      membership: { public_id: string };
      roleName: string;
    }): Promise<InjectHttpResult> {
      return request({
        method: 'PATCH',
        url: testApiPath(`/tenancy/organization/memberships/${membership.public_id}`),
        token: team.ownerToken,
        payload: { role_ids: [(await readRole(roleName)).public_id] },
      });
    }

    /** Another contact's conversation, held by the member `userId`. */
    async function insertHeldConversation(userId: number) {
      const holder = await readMembership({ organizationId: team.organization.id, userId });
      const other = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      return insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: other.id,
        taken_by: 'team_member',
        taken_by_membership_id: holder.id,
        taken_at: new Date(),
      });
    }

    /** Gives the Viewer the Editor role beside their main one (D5); answers their membership. */
    async function addEditorRoleToViewer(): Promise<{ id: number; public_id: string }> {
      const viewerMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.viewer.id,
      });
      await operatorQuery`
        INSERT INTO tenancy.membership_additional_roles
          (membership_id, organization_id, role_id, position)
        VALUES (${viewerMembership.id}, ${team.organization.id},
          ${(await readRole('Editor')).id}, 1)`;
      return viewerMembership;
    }

    /**
     * Changes a membership in an operator transaction — its end unless `change` names another —
     * held open until `send`'s write is queued behind it on the membership row, then commits — the
     * race of fix-lane-nine-edge-cases C5: a write that stores a holder must wait for a change in
     * flight, then see it. The waiting write must hold no conversation lock yet
     * (fix-inbox-truth-and-handover IT1): the change goes on to the member's conversations.
     */
    async function sendDuringMembershipChange({
      membershipId,
      send,
      change = async (transaction) => {
        await transaction`
          UPDATE tenancy.memberships SET deleted_at = now(), updated_at = now()
          WHERE id = ${membershipId}`;
      },
    }: {
      membershipId: number;
      send: () => Promise<InjectHttpResult>;
      change?: (transaction: OperatorQuery) => Promise<void>;
    }): Promise<InjectHttpResult> {
      const { pending } = await withOperatorTransaction(async (transaction) => {
        await change(transaction);
        const queued = send();
        await waitForLockWait({
          tableName: 'memberships',
          statementPatterns: ['%for share%'],
          failureMessage: 'the write never waited for the membership change in flight',
        });
        // Refused (55P03) when the waiting write already holds the conversation — a deadlock's half.
        await transaction`
          SELECT id FROM app.instagram_conversations WHERE id = ${conversation.id} FOR UPDATE NOWAIT`;
        return { pending: queued };
      });
      return pending;
    }

    it("a take racing the taker's removal waits for it, then answers 403 — no hold on an ended membership (fix-lane-nine-edge-cases C5, #58)", async () => {
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });

      const taken = await sendDuringMembershipChange({
        membershipId: editorMembership.id,
        send: () =>
          request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') }),
      });

      expect(taken.statusCode, taken.body).toBe(403);
      expect(errorOf(taken).reason).toBe('membership_required');
      expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
        taken_by: null,
        taken_by_membership_id: null,
      });
    });

    it("an assign racing the new holder's removal waits for it, then answers 400 — no hold on an ended membership (fix-lane-nine-edge-cases C5, #58)", async () => {
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });

      const assigned = await sendDuringMembershipChange({
        membershipId: editorMembership.id,
        send: () =>
          request({
            method: 'PATCH',
            url: conversationPath(conversation.public_id),
            token: team.ownerToken,
            payload: { taken_by_member_id: editorMembership.public_id },
          }),
      });

      expect(assigned.statusCode, assigned.body).toBe(400);
      expect(errorOf(assigned).errors?.map((error) => error.field)).toEqual(['taken_by_member_id']);
      expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
        taken_by: null,
        taken_by_membership_id: null,
      });
    });

    it("a role change that takes the right to answer releases the member's conversations; one that keeps it does not (fix-inbox-truth-and-handover MR1, bug #5)", async () => {
      const second = await insertHeldConversation(team.editor.id);
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });

      const promoted = await changeRole({ membership: editorMembership, roleName: 'Admin' });
      expect(promoted.statusCode, promoted.body).toBe(200);
      for (const conversationId of [conversation.id, second.id]) {
        const row = await readInstagramConversationRow(conversationId);
        expect(Number(row?.taken_by_membership_id)).toBe(editorMembership.id);
      }

      const demoted = await changeRole({ membership: editorMembership, roleName: 'Viewer' });
      expect(demoted.statusCode, demoted.body).toBe(200);
      for (const conversationId of [conversation.id, second.id]) {
        expect(await readInstagramConversationRow(conversationId)).toMatchObject({
          taken_by: null,
          taken_by_membership_id: null,
          taken_at: null,
        });
      }
    });

    it('a suspended member keeps the conversations they hold (fix-inbox-truth-and-handover D13)', async () => {
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });

      const suspended = await request({
        method: 'PATCH',
        url: testApiPath(`/tenancy/organization/memberships/${editorMembership.public_id}`),
        token: team.ownerToken,
        payload: { status: 'suspended' },
      });

      expect(suspended.statusCode, suspended.body).toBe(200);
      const row = await readInstagramConversationRow(conversation.id);
      expect(Number(row?.taken_by_membership_id)).toBe(editorMembership.id);
    });

    it.each([
      ['Viewer', false],
      ['Editor', true],
    ])(
      'a transfer that makes the former owner %s keeps their conversations: %s (fix-inbox-truth-and-handover MR1, bug #5)',
      async (roleName, isKept) => {
        const held = await insertHeldConversation(team.owner.id);
        const editorHeld = await insertHeldConversation(team.editor.id);

        const transferred = await injectAuthenticated(app, {
          method: 'POST',
          url: testApiPath('/tenancy/organization/transfer-ownership'),
          token: await generateTestToken({
            userId: team.owner.public_id,
            organizationPublicId: team.organization.public_id,
            stepUp: true,
          }),
          headers: { 'x-idempotency-key': randomUUID() },
          payload: {
            new_owner_user_id: team.editor.public_id,
            former_owner_role_id: (await readRole(roleName)).public_id,
          },
        });

        expect(transferred.statusCode, transferred.body).toBe(200);
        expect((await readInstagramConversationRow(held.id))?.taken_by).toBe(
          isKept ? 'team_member' : null,
        );
        // The new owner holds every code: theirs stay.
        expect((await readInstagramConversationRow(editorHeld.id))?.taken_by).toBe('team_member');
      },
    );

    it('assigns to a member who may answer — Editor, Owner, or by an additional role — and answers 400 for a Viewer (fix-inbox-truth-and-handover IT1, bug #5)', async () => {
      const assignTo = async (userId: number) => {
        const membership = await readMembership({
          organizationId: team.organization.id,
          userId,
        });
        return request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          token: team.adminToken,
          payload: { taken_by_member_id: membership.public_id },
        });
      };

      const refused = await assignTo(team.viewer.id);
      expect(refused.statusCode, refused.body).toBe(400);
      expect(errorOf(refused).errors?.map((error) => error.field)).toEqual(['taken_by_member_id']);
      expect((await readInstagramConversationRow(conversation.id))?.taken_by).toBeNull();

      for (const userId of [team.editor.id, team.owner.id]) {
        const assigned = await assignTo(userId);
        expect(assigned.statusCode, assigned.body).toBe(200);
      }
      await addEditorRoleToViewer();
      const byAdditionalRole = await assignTo(team.viewer.id);
      expect(byAdditionalRole.statusCode, byAdditionalRole.body).toBe(200);
    });

    it('a take racing the change to Viewer waits for it, then answers 403 missing_permission (fix-inbox-truth-and-handover D14)', async () => {
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });
      const viewerRole = await readRole('Viewer');

      const taken = await sendDuringMembershipChange({
        membershipId: editorMembership.id,
        change: async (transaction) => {
          await transaction`
            UPDATE tenancy.memberships SET role_id = ${viewerRole.id}, updated_at = now()
            WHERE id = ${editorMembership.id}`;
        },
        send: () =>
          request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') }),
      });

      expect(taken.statusCode, taken.body).toBe(403);
      expect(errorOf(taken).reason).toBe('missing_permission');
      expect((await readInstagramConversationRow(conversation.id))?.taken_by).toBeNull();
    });

    it('an assign racing the loss of an additional role waits for it, then answers 400 (fix-inbox-truth-and-handover D14)', async () => {
      const viewerMembership = await addEditorRoleToViewer();

      const assigned = await sendDuringMembershipChange({
        membershipId: viewerMembership.id,
        change: async (transaction) => {
          await transaction`
            UPDATE tenancy.memberships SET updated_at = now() WHERE id = ${viewerMembership.id}`;
          await transaction`
            DELETE FROM tenancy.membership_additional_roles
            WHERE membership_id = ${viewerMembership.id}`;
        },
        send: () =>
          request({
            method: 'PATCH',
            url: conversationPath(conversation.public_id),
            token: team.ownerToken,
            payload: { taken_by_member_id: viewerMembership.public_id },
          }),
      });

      expect(assigned.statusCode, assigned.body).toBe(400);
      expect((await readInstagramConversationRow(conversation.id))?.taken_by).toBeNull();
    });

    it('a reply settling after its member became a Viewer takes nothing; the rest of its change stays (fix-inbox-truth-and-handover IT1)', async () => {
      const viewerMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.viewer.id,
      });
      await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(),
        overrides: {
          sender_type: 'team_member',
          text: 'On its way',
          sent_by_membership_id: viewerMembership.id,
          send_status: 'sending',
        },
      });
      const [contact] = await operatorQuery<Array<{ instagram_user_id: string }>>`
        SELECT instagram_user_id FROM app.contacts WHERE id = ${contactId}`;

      await new InstagramConversationMessageService(
        {} as InstagramConversationMessageServiceDependencies,
      ).recordInstagramAppMessage({
        databaseHandle: getOperatorDatabase() as unknown as WorkerDatabaseHandle,
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactInstagramUserId: contact?.instagram_user_id ?? '',
        metaMessageId: 'm_viewer_reply',
        kind: 'text',
        attachments: [],
        text: 'On its way',
        sentAt: new Date(),
      });

      expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
        state: 'waiting_on_contact',
        taken_by: null,
        taken_by_membership_id: null,
      });
    });

    it("refuses the Viewer's change, take and release with 403", async () => {
      for (const [method, action, payload] of [
        ['PATCH', undefined, { state: 'closed' }],
        ['POST', 'take', undefined],
        ['POST', 'release', undefined],
      ] as const) {
        const response = await request({
          method,
          url: conversationPath(conversation.public_id, action),
          token: team.viewerToken,
          ...(payload === undefined ? {} : { payload }),
        });
        expect(response.statusCode, `${method} ${action ?? ''}`).toBe(403);
      }
    });
  });

  describeWithHardeningFlags({
    title: 'a release wakes her held DMs (fix-instagram-automation-test-run IA2; RC-4, RC-5)',
    body: () => {
      let fastQueue: Queue;
      let slowQueue: Queue;
      let heldFastJobId: string;

      // biome-ignore lint/suspicious/noDuplicateTestHooks: describeWithHardeningFlags declares this block's own describe; Biome cannot see it.
      beforeEach(async () => {
        fastQueue = new Queue(INSTAGRAM_SEND_FAST_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        slowQueue = new Queue(INSTAGRAM_SEND_SLOW_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        // Her account's lanes (all idle), a fast DM and a slow opening reply of her run, waiting.
        await insertLanes({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
        });
        const automation = await insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
        });
        const run = await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: automation.id,
          contactId,
          isOpenKeyLeftOut: true,
        });
        const fast = await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          lane: 'fast',
          channel: 'direct',
          status: 'waiting',
          reason: null,
        });
        await insertInstagramOutgoingMessage({
          run: await insertAutomationRun({
            organizationId: team.organization.id,
            automationId: automation.id,
            contactId,
            isOpenKeyLeftOut: true,
          }),
          channelAccountId: account.channel_account_id,
          lane: 'slow',
          channel: 'private_reply',
          message_type: 'opening_message',
          message_number: null,
          status: 'waiting',
          reason: null,
        });
        // The conversation is taken: the fast lane refused her DM `conversation_taken` and held its
        // ticket 5 minutes (the hold's delay).
        await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
        const ticket = {
          organizationPublicId: team.organization.public_id,
          channelAccountPublicId: account.public_id,
          instagramMessagePublicId: fast.public_id,
          automationRunStartedAt: fast.automation_run_started_at.toISOString(),
          tries: 0,
        };
        await enqueueInstagramSendFastMessage({ ...ticket, delayMilliseconds: 5 * 60_000 });
        heldFastJobId = instagramSendFastMessageJobId(ticket);
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('delayed');
      });

      afterEach(async () => {
        // Only this test's own jobs: other suites can leave jobs on the shared test queues.
        await (await fastQueue.getJob(heldFastJobId))?.remove();
        for (const lane of await readLaneRows(account.channel_account_id)) {
          if (lane.lane === 'fast') continue;
          const jobId = instagramSendLaneTurnJobId({
            lane: lane.lane as 'slow' | 'reply' | 'broadcast',
            channelAccountPublicId: account.public_id,
            turnNumber: Number(lane.turn_number),
          });
          await (await slowQueue.getJob(jobId))?.remove();
        }
        await fastQueue.close();
        await slowQueue.close();
      });

      /** Her held fast ticket runs now, and the idle slow lane is due now with its turn ticket. */
      async function expectHeldMessagesWoken(): Promise<void> {
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('waiting');
        const slow = (await readLaneRows(account.channel_account_id)).find(
          (lane) => lane.lane === 'slow',
        );
        expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
        const slowJobId = instagramSendLaneTurnJobId({
          lane: 'slow',
          channelAccountPublicId: account.public_id,
          turnNumber: 1,
        });
        expect(await slowQueue.getJob(slowJobId)).toBeDefined();
      }

      it('route 161 — the release promotes her held fast DM and tickets the slow lane at once', async () => {
        const released = await request({
          method: 'POST',
          url: conversationPath(conversation.public_id, 'release'),
        });

        expect(released.statusCode, released.body).toBe(200);
        expect(dataOf<ConversationAnswer>(released).taken_by).toBeNull();
        await expectHeldMessagesWoken();
      });

      it('route 159 — closing the taken conversation wakes them the same way', async () => {
        const closed = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload: { state: 'closed' },
        });

        expect(closed.statusCode, closed.body).toBe(200);
        expect(dataOf<ConversationAnswer>(closed).taken_by).toBeNull();
        await expectHeldMessagesWoken();
      });

      it('route 159 — unassigning wakes them; a change that keeps the holder does not', async () => {
        const snoozed = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload: { snoozed_until: new Date(Date.now() + 60 * 60_000).toISOString() },
        });
        expect(snoozed.statusCode, snoozed.body).toBe(200);
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('delayed');

        const unassigned = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload: { taken_by_member_id: null },
        });

        expect(unassigned.statusCode, unassigned.body).toBe(200);
        expect(dataOf<ConversationAnswer>(unassigned).taken_by).toBeNull();
        await expectHeldMessagesWoken();
      });

      it('an ending that fails after the release rolls the release back and wakes nothing (fix-lane-nine-edge-cases C5, #58)', async () => {
        const editorMembership = await readMembership({
          organizationId: team.organization.id,
          userId: team.editor.id,
        });
        const slowLane = async () =>
          (await readLaneRows(account.channel_account_id)).find((lane) => lane.lane === 'slow');
        const slowLaneBefore = await slowLane();
        // The release runs (spied, not replaced); the ending's last step — its `membership.deleted`
        // event — then fails inside the same real unit.
        const release = vi.spyOn(
          app.appDomain.instagramConversationService,
          'releaseEndedMembership',
        );
        const failingEvents = vi
          .spyOn(app.tenancyDomain.membershipService, 'emitMembershipEvents')
          .mockRejectedValueOnce(new Error('the ending fails after the release'));
        const waker = vi.spyOn(
          app.appDomain.instagramConversationService as unknown as {
            wakeHeldMessages: (input: unknown) => Promise<void>;
          },
          'wakeHeldMessages',
        );

        try {
          const removed = await request({
            method: 'DELETE',
            url: testApiPath(
              `/tenancy/organization/memberships/${editorMembership.public_id}?reason=not_needed`,
            ),
            token: team.ownerToken,
          });

          expect(removed.statusCode, removed.body).toBe(500);
          expect(release).toHaveBeenCalledTimes(1);
          await expect(release.mock.results[0]?.value).resolves.toBeUndefined();
          expect(failingEvents).toHaveBeenCalledTimes(1);
          expect(waker).not.toHaveBeenCalled();
        } finally {
          release.mockRestore();
          failingEvents.mockRestore();
          waker.mockRestore();
        }
        const stillHeld = await readInstagramConversationRow(conversation.id);
        expect(stillHeld?.taken_by).toBe('team_member');
        expect(Number(stillHeld?.taken_by_membership_id)).toBe(editorMembership.id);
        const [membership] = await operatorQuery<Array<{ deleted_at: Date | null }>>`
          SELECT deleted_at FROM tenancy.memberships WHERE id = ${editorMembership.id}`;
        expect(membership?.deleted_at).toBeNull();
        // Her held fast DM still waits out its hold; the slow lane got no turn.
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('delayed');
        expect(await slowLane()).toEqual(slowLaneBefore);
      });

      it('the holder made a Viewer — releases her conversation in that commit and wakes them (fix-inbox-truth-and-handover MR1, bug #5)', async () => {
        const editorMembership = await readMembership({
          organizationId: team.organization.id,
          userId: team.editor.id,
        });
        const [viewerRole] = await operatorQuery<Array<{ public_id: string }>>`
          SELECT public_id FROM tenancy.roles
          WHERE organization_id = ${team.organization.id} AND name = 'Viewer'
            AND deleted_at IS NULL`;

        const demoted = await request({
          method: 'PATCH',
          url: testApiPath(`/tenancy/organization/memberships/${editorMembership.public_id}`),
          token: team.ownerToken,
          payload: { role_ids: [viewerRole?.public_id] },
        });

        expect(demoted.statusCode, demoted.body).toBe(200);
        expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
          taken_by: null,
          taken_by_membership_id: null,
          taken_at: null,
        });
        await expectHeldMessagesWoken();
      });

      it("a membership's ending — the holder removed — releases her conversation and wakes them (fix-lane-nine-edge-cases C5, AC4)", async () => {
        const editorMembership = await readMembership({
          organizationId: team.organization.id,
          userId: team.editor.id,
        });

        const removed = await request({
          method: 'DELETE',
          url: testApiPath(
            `/tenancy/organization/memberships/${editorMembership.public_id}?reason=not_needed`,
          ),
          token: team.ownerToken,
        });

        expect(removed.statusCode, removed.body).toBe(204);
        expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
          taken_by: null,
          taken_by_membership_id: null,
          taken_at: null,
        });
        await expectHeldMessagesWoken();
      });
    },
  });

  it("answers 404 instagram_conversation_not_found for another organization's conversation and leaves it unchanged", async () => {
    const otherTeam = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({
      organizationId: otherTeam.organization.id,
    });
    const otherContact = await insertContact({
      organizationId: otherTeam.organization.id,
      instagramAccountId: otherAccount.id,
    });
    const foreign = await insertInstagramConversation({
      organizationId: otherTeam.organization.id,
      channelAccountId: otherAccount.channel_account_id,
      contactId: otherContact.id,
      unread_count: 3,
    });
    const attempts = [
      await request({ method: 'GET', url: conversationPath(foreign.public_id) }),
      await request({
        method: 'PATCH',
        url: conversationPath(foreign.public_id),
        payload: { state: 'closed' },
      }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'take') }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'release') }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'read') }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'unread') }),
    ];
    for (const attempt of attempts) {
      expect(attempt.statusCode).toBe(404);
      expect(errorOf(attempt).reason).toBe('instagram_conversation_not_found');
    }
    expect(await readInstagramConversationRow(foreign.id)).toMatchObject({
      state: 'open',
      taken_by: null,
      unread_count: 3,
    });
  });

  it('is team-only: a personal organization reads 404 team_organization_required and writes 422', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.CONTACT_READ, APP_PERMISSIONS.CONTACT_UPDATE],
    });
    const read = await request({ method: 'GET', url: CONVERSATIONS_PATH, token: personal.token });
    expect(read.statusCode).toBe(404);
    expect(errorOf(read).reason).toBe('team_organization_required');
    const write = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'take'),
      token: personal.token,
    });
    expect(write.statusCode).toBe(422);
    // Mark read (162) is a write too: 422, never the read refusal.
    const markRead = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'read'),
      token: personal.token,
    });
    expect(markRead.statusCode).toBe(422);
    // Mark unread (feat-launch-ui-api-gaps 8-E2) is a write too: 422, and nothing written.
    const markUnread = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'unread'),
      token: personal.token,
    });
    expect(markUnread.statusCode).toBe(422);
    expect((await readInstagramConversationRow(conversation.id))?.unread_count).toBe(2);
  });
});
