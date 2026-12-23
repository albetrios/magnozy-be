import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { addAnalyticsDayCounts } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
  readStagedAuditRows,
  TEST_INSTAGRAM_LONG_LIVED_TOKEN,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { connectInstagramAccountsThroughRoutes } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
  insertInstagramConversationMessage,
  readInstagramConversationRow,
  readMembership,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  insertSavedReply,
  readSavedReplyRow,
} from '@/domains/app/sub-domains/saved-reply/__tests__/factories/saved-reply.factory.js';

/** How long a reply waits for its turn: the real 15 seconds unless a test shortens it. */
const replyWait = vi.hoisted(() => ({ milliseconds: null as number | null }));

vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      get INSTAGRAM_TEAM_REPLY_LOCK_WAIT_MILLISECONDS() {
        return replyWait.milliseconds ?? actual.INSTAGRAM_TEAM_REPLY_LOCK_WAIT_MILLISECONDS;
      },
    };
  },
);

const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** The path of one conversation's action. */
function conversationPath(conversationPublicId: string, action: string): string {
  return `${CONVERSATIONS_PATH}/${conversationPublicId}/${action}`;
}

/** The Instagram conversation message as the routes answer it (2.B.6). */
interface MessageAnswer {
  id: string;
  sender_type: string;
  kind: string;
  text: string | null;
  sent_by: { member_id: string; name?: string | null } | null;
  send_status: string | null;
  failure_reason: string | null;
}

/** Meta's error body. */
function graphError(code: number, subcode?: number) {
  return {
    error: {
      message: 'Instagram error',
      type: 'OAuthException',
      code,
      ...(subcode === undefined ? {} : { error_subcode: subcode }),
      fbtrace_id: 't',
    },
  };
}

let accountSequence = 0;

/**
 * Routes 163–166 of the team inbox (feat-instagram-inbox routes-final § 2.B, ROUTE row R8) over
 * HTTP with Meta mocked by nock: the thread and its filters; the team reply sent directly (saved
 * `sending` → `sent` with Meta's id, the conversation waiting on the contact and auto-assigned, the
 * audit entry), its window, its 503 keeping no reply (the same key's resend is the one copy, bug
 * #34), a send Instagram did not take changing nothing on the conversation (bug #42), its 400s and
 * the API-key 403; one reply at a time per conversation (bug 12); the reaction;
 * the typing indicator and its closed window; the Viewer's refused writes; another organization's
 * conversation (404, nothing written).
 */
describe('Instagram conversation message routes (thread, reply, reaction, typing)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let instagramUserId: string;
  let contactInstagramUserId: string;
  let conversation: InstagramConversationFixtureRow;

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
    accountSequence += 1;
    instagramUserId = `17845${`${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0')}`;
    const { pick } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [{ id: instagramUserId, username: `shop.${instagramUserId.slice(-6)}` }],
    });
    const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
    const [account] = await operatorQuery<Array<{ id: string; channel_account_id: string }>>`
      SELECT ia.id::text, ia.channel_account_id::text FROM app.instagram_accounts ia
      JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
      WHERE ca.public_id = ${result?.channel_account?.id ?? ''}`;
    contactInstagramUserId = `17846${`${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0')}`;
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: Number(account?.id),
      instagram_user_id: contactInstagramUserId,
      username: 'jane.doe',
      last_direct_message_received_at: new Date(),
    });
    conversation = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: Number(account?.channel_account_id),
      contactId: contact.id,
      state: 'waiting_on_us',
      unread_count: 1,
    });
  });

  afterEach(async () => {
    replyWait.milliseconds = null;
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function errorOf(response: InjectHttpResult): {
    reason?: string;
    window_ends_at?: string | null;
    errors?: { field: string; message?: string }[];
  } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  function request({
    method,
    url,
    token = team.editorToken,
    payload,
    idempotencyKey,
  }: {
    method: 'GET' | 'POST';
    url: string;
    token?: string;
    payload?: unknown;
    idempotencyKey?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method,
      url,
      token,
      ...(payload === undefined ? {} : { payload }),
      ...(idempotencyKey === undefined ? {} : { headers: { 'x-idempotency-key': idempotencyKey } }),
    });
  }

  /** Meta's send for this account, answered once. */
  function metaSend(): nock.Interceptor {
    return nock(META_GRAPH_BASE_URL)
      .matchHeader('authorization', `Bearer ${TEST_INSTAGRAM_LONG_LIVED_TOKEN}`)
      .post(`/${META_GRAPH_VERSION}/${instagramUserId}/messages`)
      .query(true);
  }

  async function closeWindow(): Promise<void> {
    await operatorQuery`
      UPDATE app.contact_activities
      SET last_direct_message_received_at = ${new Date(Date.now() - CONTACT_CHAT_WINDOW_MS - 60_000)}
      WHERE contact_id = ${conversation.contact_id}`;
  }

  async function countMessages(): Promise<number> {
    const [row] = await operatorQuery<Array<{ value: number }>>`
      SELECT count(*)::int AS value FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversation.id}`;
    return row?.value ?? 0;
  }

  /**
   * What a team reply Instagram took changes (bug #42): the conversation's state, holder and team
   * times, and the account's counted responses.
   */
  async function readReplyEffects() {
    const row = await readInstagramConversationRow(conversation.id);
    const [counted] = await operatorQuery<Array<{ responses: number }>>`
      SELECT coalesce(sum(responses), 0)::int AS responses FROM app.instagram_analytics_day_counts
      WHERE organization_id = ${team.organization.id}
        AND channel_account_id = ${conversation.channel_account_id}`;
    return {
      state: row?.state,
      taken_by: row?.taken_by,
      // A bigint comes back from the operator's `SELECT *` as text.
      taken_by_membership_id:
        row?.taken_by_membership_id == null ? null : Number(row.taken_by_membership_id),
      last_message_sender_type: row?.last_message_sender_type,
      last_team_message_at: row?.last_team_message_at,
      first_response_at: row?.first_response_at,
      last_response_at: row?.last_response_at,
      responses: counted?.responses ?? 0,
    };
  }

  /** The conversation as `beforeEach` leaves it: waiting on the team, free, never answered. */
  const UNANSWERED = {
    state: 'waiting_on_us',
    taken_by: null,
    taken_by_membership_id: null,
    last_message_sender_type: 'contact',
    last_team_message_at: null,
    first_response_at: null,
    last_response_at: null,
    responses: 0,
  };

  it('lists the thread newest first and filters by sender type (164)', async () => {
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(Date.now() - 60_000),
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      senderType: 'automation',
    });
    const thread = await request({
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.viewerToken,
    });
    expect(thread.statusCode).toBe(200);
    expect(dataOf<MessageAnswer[]>(thread).map((message) => message.sender_type)).toEqual([
      'automation',
      'contact',
    ]);
    const filtered = await request({
      method: 'GET',
      url: `${conversationPath(conversation.public_id, 'messages')}?sender_type=contact`,
      token: team.viewerToken,
    });
    expect(dataOf<MessageAnswer[]>(filtered)).toHaveLength(1);
  });

  it('shows her newest heart on the message she hearted; her reaction rows stay listed (164, fix-lane-twelve-edge-cases #4, AC2)', async () => {
    const now = Date.now();
    const hearted = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now - 120_000),
      senderType: 'automation',
      metaMessageId: 'm_ours',
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now - 60_000),
      kind: 'reaction',
      overrides: { reaction: { emoji: '😮', target_meta_message_id: 'm_ours' } },
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now),
      kind: 'reaction',
      overrides: { reaction: { emoji: '❤️', target_meta_message_id: 'm_ours' } },
    });

    const thread = await request({
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.viewerToken,
    });

    expect(thread.statusCode).toBe(200);
    expect(
      dataOf<Array<MessageAnswer & { reaction: { emoji: string } | null }>>(thread).map(
        (message) => ({ id: message.id, kind: message.kind, reaction: message.reaction }),
      ),
    ).toEqual([
      { id: expect.any(String), kind: 'reaction', reaction: { emoji: '❤️' } },
      { id: expect.any(String), kind: 'reaction', reaction: { emoji: '😮' } },
      { id: hearted, kind: 'text', reaction: { emoji: '❤️' } },
    ]);
  });

  it('shows her heart on our message stored after it — a late send proof stores our copy up to the echo hold after Meta delivered it (164, fix-lane-twelve-edge-cases D16, #4)', async () => {
    const now = Date.now();
    // Meta delivered our automation's message at about now − 6 minutes; she hearted it at now − 5
    // minutes; the send was proven (and our copy stored) at now.
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now - 5 * 60_000),
      kind: 'reaction',
      overrides: { reaction: { emoji: '❤️', target_meta_message_id: 'm_proven_late' } },
    });
    const proven = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now),
      senderType: 'automation',
      metaMessageId: 'm_proven_late',
    });

    const thread = await request({
      method: 'GET',
      url: `${conversationPath(conversation.public_id, 'messages')}?kind=text`,
      token: team.viewerToken,
    });

    expect(thread.statusCode).toBe(200);
    expect(
      dataOf<Array<MessageAnswer & { reaction: { emoji: string } | null }>>(thread).map(
        (message) => ({ id: message.id, reaction: message.reaction }),
      ),
    ).toEqual([{ id: proven, reaction: { emoji: '❤️' } }]);
  });

  it('returns what an automation sent and her typed taps, never the raw payload (164, A4 IX2, IX5)', async () => {
    const automation = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: conversation.channel_account_id,
      name: 'Price reply',
    });
    const sentContent = {
      version_number: 1,
      buttons: [
        { title: 'Shop', kind: 'url', url: 'https://shop.example/a' },
        { title: 'Next', kind: 'tap' },
      ],
    };
    const now = Date.now();
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now - 3000),
      senderType: 'automation',
      overrides: { sent_content: sentContent as never },
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now - 2000),
      overrides: {
        kind: 'button_tap',
        text: 'Next',
        tap_payload: `${automation.public_id}::run_m3n5p7q9r2s4t6v8w1x3y`,
      },
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now - 1000),
      overrides: { kind: 'button_tap', text: 'What do you sell?', tap_payload: 'starter:1' },
    });
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(now),
      overrides: {
        text: 'Yes',
        tap_payload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y',
      },
    });
    const thread = await request({
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.viewerToken,
    });
    expect(thread.statusCode).toBe(200);
    const [quickReply, starter, button, sent] =
      dataOf<Array<{ kind: string; sent_content: unknown; tap: unknown }>>(thread);
    expect(sent).toMatchObject({ sent_content: sentContent, tap: null });
    expect(button?.tap).toEqual({
      source: 'button',
      title: 'Next',
      automation: { id: automation.public_id, name: 'Price reply' },
      broadcast: null,
    });
    expect(starter?.tap).toMatchObject({ source: 'starter', title: 'What do you sell?' });
    // A broadcast this organization does not hold is not named.
    expect(quickReply).toMatchObject({
      kind: 'text',
      sent_content: null,
      tap: { source: 'quick_reply', title: 'Yes', automation: null, broadcast: null },
    });
    expect(thread.body).not.toContain('tap_payload');
    expect(thread.body).not.toContain('run_m3n5p7q9r2s4t6v8w1x3y');
  });

  it('sends a team reply directly: sent with Meta’s id, waiting on the contact, auto-assigned, audited (165)', async () => {
    const sent = metaSend().reply(200, {
      message_id: 'mid.team.1',
      recipient_id: contactInstagramUserId,
    });
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Yes, we ship to Pune.' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(200);
    expect(sent.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      sender_type: 'team_member',
      kind: 'text',
      text: 'Yes, we ship to Pune.',
      send_status: 'sent',
      failure_reason: null,
    });
    const [stored] = await operatorQuery<Array<{ meta_message_id: string | null }>>`
      SELECT meta_message_id FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversation.id}`;
    expect(stored?.meta_message_id).toBe('mid.team.1');
    const row = await readInstagramConversationRow(conversation.id);
    expect(row).toMatchObject({ state: 'waiting_on_contact', taken_by: 'team_member' });
    expect(row?.last_team_message_at).not.toBeNull();
    expect(row?.first_response_at).not.toBeNull();
    expect((await readReplyEffects()).responses).toBe(1);
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.instagram_conversation.reply',
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]?.metadata)).not.toContain('Pune');
    // Another member reads the Editor's name on the reply — resolved past auth.users' FORCE RLS
    // (the pre-merge review; under `pnpm test:rls-role` a join answered null).
    const [editor] = await operatorQuery<
      Array<{ first_name: string | null; last_name: string | null }>
    >`SELECT first_name, last_name FROM auth.users WHERE id = ${team.editor.id}`;
    const thread = await request({
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.ownerToken,
    });
    const reply = dataOf<MessageAnswer[]>(thread).find((item) => item.sent_by !== null);
    expect(reply?.sent_by?.name).toBe(
      [editor?.first_name, editor?.last_name]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join(' '),
    );
  });

  it('a photo the team sent has a link in the message list, never in the send’s answer or its replay (fix-inbox-truth-and-handover #3)', async () => {
    const uploadPublicId = generatePublicId('upload');
    await operatorQuery`
      INSERT INTO upload.uploads (public_id, user_id, organization_id, file_name, file_key, mime_type,
        file_size, storage_provider, bucket, status)
      VALUES (${uploadPublicId}, ${team.owner.id}, ${team.organization.id}, 'bag.png',
        ${`message-media/${team.organization.public_id}/bag.png`}, 'image/png', 2048, 's3',
        'test-bucket', 'UPLOADED')`;
    nock(META_GRAPH_BASE_URL)
      .post(/\/message_attachments$/)
      .query(true)
      .reply(200, { attachment_id: '9001' });
    metaSend().once().reply(200, {
      message_id: 'mid.team.photo',
      recipient_id: contactInstagramUserId,
    });
    const idempotencyKey = randomUUID();
    const send = () =>
      request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'messages'),
        payload: { upload_id: uploadPublicId },
        idempotencyKey,
      });

    const first = await send();
    const replay = await send();

    expect(first.statusCode, first.body).toBe(200);
    expect(replay.headers['x-idempotency-replay']).toBe('true');
    for (const answer of [first, replay]) {
      expect(dataOf<{ attachments: unknown[] }>(answer).attachments).toEqual([
        { type: 'image', url: null, caption: null },
      ]);
    }
    const list = await injectAuthenticated(app, {
      method: 'GET',
      url: conversationPath(conversation.public_id, 'messages'),
      token: team.ownerToken,
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.body).toContain(`message-media/${team.organization.public_id}/bag.png`);
  });

  describe('hand-over (feat-launch-ui-api-gaps D9, 7-D2, 7-D3, A-8)', () => {
    /** Her open automation run on the conversation's account. */
    async function openRun() {
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: conversation.channel_account_id,
        status: 'live',
      });
      return insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: conversation.contact_id,
      });
    }

    async function runOf(runId: number) {
      const [row] = await operatorQuery<
        Array<{ status: string; cancel_reason: string | null }>
      >`SELECT status, cancel_reason FROM app.automation_runs WHERE id = ${runId}`;
      return row;
    }

    async function setHandOver(isEnabled: boolean): Promise<void> {
      await operatorQuery`
        INSERT INTO app.instagram_account_settings (organization_id, channel_account_id,
          is_hand_over_enabled)
        VALUES (${team.organization.id}, ${conversation.channel_account_id}, ${isEnabled})
        ON CONFLICT (organization_id, channel_account_id)
        DO UPDATE SET is_hand_over_enabled = EXCLUDED.is_hand_over_enabled`;
    }

    async function reply(): Promise<InjectHttpResult> {
      metaSend().reply(200, { message_id: 'mid.team.hand', recipient_id: contactInstagramUserId });
      return request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'messages'),
        payload: { text: 'I will take it from here.' },
        idempotencyKey: randomUUID(),
      });
    }

    it('on (the default): the reply takes the conversation and stops her open automation run `hand_over`', async () => {
      const run = await openRun();

      const response = await reply();

      expect(response.statusCode, response.body).toBe(200);
      expect(await runOf(run.id)).toEqual({ status: 'cancelled', cancel_reason: 'hand_over' });
      expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
        state: 'waiting_on_contact',
        taken_by: 'team_member',
      });
    });

    it.each([
      { failure: 'Instagram is down', status: 500, code: 2, answered: 503 },
      { failure: 'Instagram refuses the text', status: 400, code: 100, answered: 200 },
    ])(
      'a reply that fails because $failure stops nothing: her automation goes on, the chat is not taken (fix-inbox-truth-and-handover #4)',
      async ({ status, code, answered }) => {
        const run = await openRun();
        const before = await runOf(run.id);
        metaSend().reply(status, graphError(code));

        const response = await request({
          method: 'POST',
          url: conversationPath(conversation.public_id, 'messages'),
          payload: { text: 'I will take it from here.' },
          idempotencyKey: randomUUID(),
        });

        expect(response.statusCode, response.body).toBe(answered);
        expect(await runOf(run.id)).toEqual(before);
        expect(before?.cancel_reason).toBeNull();
        expect((await readInstagramConversationRow(conversation.id))?.taken_by).toBeNull();
      },
    );

    it('a failed reply re-sent and taken by Instagram stops her automation then, and takes the chat (fix-inbox-truth-and-handover #4)', async () => {
      const editor = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });
      const replyId = await insertFailedReply({ sentByMembershipId: editor.id });
      const run = await openRun();
      metaSend().reply(200, {
        message_id: 'mid.team.again',
        recipient_id: contactInstagramUserId,
      });

      const response = await request({
        method: 'POST',
        url: retryPath(replyId),
        payload: {},
        idempotencyKey: randomUUID(),
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(await runOf(run.id)).toEqual({ status: 'cancelled', cancel_reason: 'hand_over' });
      expect(await readReplyEffects()).toMatchObject({
        taken_by: 'team_member',
        taken_by_membership_id: editor.id,
      });
    });

    it('a late echo that proves a `no_answer` reply arrived stops her automation then; until it, the automation goes on (fix-inbox-truth-and-handover #4)', async () => {
      await insertFailedReply({ failureReason: 'no_answer', sentAgo: 60_000 });
      const run = await openRun();
      const echo = (text: string, metaMessageId: string) =>
        app.appDomain.instagramConversationMessageService.recordInstagramAppMessage({
          databaseHandle: getOperatorDatabase() as unknown as WorkerDatabaseHandle,
          organizationId: team.organization.id,
          channelAccountId: conversation.channel_account_id,
          contactInstagramUserId,
          metaMessageId,
          kind: 'text',
          text,
          attachments: [],
          sentAt: new Date(),
        });

      // The owner's own message from the Instagram app never stops a run (7-Q4).
      await echo('Typed on the phone', 'mid.owner');
      expect((await runOf(run.id))?.cancel_reason).toBeNull();

      await echo('Your order ships today.', 'mid.team.proved');
      expect(await runOf(run.id)).toEqual({ status: 'cancelled', cancel_reason: 'hand_over' });
    });

    it('takes nothing for a member removed while Meta held the reply — the release ran, the settlement re-reads them (fix-lane-nine-edge-cases C5, #58)', async () => {
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });
      let removal: InjectHttpResult | undefined;
      // Meta answers only once the editor's removal committed: the reply settles after it.
      const sent = metaSend().reply(200, async () => {
        removal = await injectAuthenticated(app, {
          method: 'DELETE',
          url: testApiPath(
            `/tenancy/organization/memberships/${editorMembership.public_id}?reason=not_needed`,
          ),
          token: team.ownerToken,
        });
        return { message_id: 'mid.team.left', recipient_id: contactInstagramUserId };
      });

      const response = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'messages'),
        payload: { text: 'Leaving this with the team.' },
        idempotencyKey: randomUUID(),
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(sent.isDone()).toBe(true);
      expect(removal?.statusCode, removal?.body).toBe(204);
      expect(dataOf<MessageAnswer>(response).send_status).toBe('sent');
      // Everything else of the settlement stays: waiting on her, one response — but nobody holds it.
      expect(await readReplyEffects()).toMatchObject({
        state: 'waiting_on_contact',
        taken_by: null,
        taken_by_membership_id: null,
        last_message_sender_type: 'team_member',
        responses: 1,
      });
    });

    it('off: the reply leaves the conversation free and her automation running', async () => {
      await setHandOver(false);
      const run = await openRun();

      const response = await reply();

      expect(response.statusCode, response.body).toBe(200);
      expect(await runOf(run.id)).toEqual({ status: 'waiting', cancel_reason: null });
      expect(await readInstagramConversationRow(conversation.id)).toMatchObject({
        state: 'waiting_on_contact',
        taken_by: null,
      });
    });
  });

  it('answers 409 instagram_conversation_window_closed with window_ends_at and saves nothing (165)', async () => {
    await closeWindow();
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Hello again' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response).reason).toBe('instagram_conversation_window_closed');
    expect(errorOf(response).window_ends_at).toEqual(expect.any(String));
    expect(await countMessages()).toBe(0);
  });

  it('answers 503 instagram_unavailable when Meta is down, keeps no reply and changes nothing (165, bugs #34, #42)', async () => {
    expect(await readReplyEffects()).toEqual(UNANSWERED);
    const down = metaSend().reply(500, graphError(2));
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Are you there?' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(503);
    expect(errorOf(response).reason).toBe('instagram_unavailable');
    expect(down.isDone()).toBe(true);
    expect(await countMessages()).toBe(0);
    expect(await readReplyEffects()).toEqual(UNANSWERED);
  });

  it('a resend with the same key after a 503 sends the reply once and leaves no failed copy to retry (165, bug #34)', async () => {
    const url = conversationPath(conversation.public_id, 'messages');
    const payload = { text: 'Your order ships today.' };
    const idempotencyKey = randomUUID();
    const down = metaSend().once().reply(500, graphError(2));
    const first = await request({ method: 'POST', url, payload, idempotencyKey });
    expect(first.statusCode).toBe(503);
    expect(down.isDone()).toBe(true);

    // The 503 freed the key: the page's resend with it runs again, and Instagram takes it.
    const sent = metaSend()
      .once()
      .reply(200, { message_id: 'mid.resend.1', recipient_id: contactInstagramUserId });
    const resend = await request({ method: 'POST', url, payload, idempotencyKey });
    expect(resend.statusCode, resend.body).toBe(200);
    expect(resend.headers['x-idempotency-replay']).toBeUndefined();
    expect(sent.isDone()).toBe(true);
    const answer = dataOf<MessageAnswer>(resend);
    expect(answer).toMatchObject({ send_status: 'sent', text: 'Your order ships today.' });

    // One message, Instagram's — no "Not sent" copy whose Retry would send the text a second time.
    const stored = await operatorQuery<
      Array<{ public_id: string; send_status: string; meta_message_id: string | null }>
    >`SELECT public_id, send_status, meta_message_id FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversation.id}`;
    expect(stored).toEqual([
      { public_id: answer.id, send_status: 'sent', meta_message_id: 'mid.resend.1' },
    ]);
    const thread = await request({ method: 'GET', url, token: team.ownerToken });
    expect(
      dataOf<MessageAnswer[]>(thread).filter((message) => message.send_status === 'failed'),
    ).toEqual([]);
    // The one reply Instagram took is the one response, and the one take.
    expect(await readReplyEffects()).toMatchObject({
      state: 'waiting_on_contact',
      taken_by: 'team_member',
      responses: 1,
    });

    // Another resend with the key replays that answer and calls Meta no more.
    const replay = await request({ method: 'POST', url, payload, idempotencyKey });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['x-idempotency-replay']).toBe('true');
    expect(await countMessages()).toBe(1);
  });

  it('keeps a reply Meta refused (her window closed at Meta) failed and changes nothing else on the conversation (165, bug #42)', async () => {
    const refused = metaSend().once().reply(400, graphError(10, 2_534_022));
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Are you there?' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(refused.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      send_status: 'failed',
      failure_reason: 'window_closed',
    });
    expect(await countMessages()).toBe(1);
    expect(await readReplyEffects()).toEqual(UNANSWERED);
  });

  it('records the routing fact when Meta refuses the reply with 100 / 2534037, the answer unchanged (165, fix-loose-ends R2)', async () => {
    metaSend().reply(400, graphError(100, 2_534_037));
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { text: 'Are you there?' },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(dataOf<{ send_status: string; failure_reason: string | null }>(response)).toMatchObject({
      send_status: 'failed',
    });
    const [account] = await operatorQuery<Array<{ routing_owned_elsewhere_at: Date | null }>>`
      SELECT ia.routing_owned_elsewhere_at FROM app.instagram_accounts ia
      WHERE ia.channel_account_id = ${conversation.channel_account_id}`;
    expect(account?.routing_owned_elsewhere_at).toBeInstanceOf(Date);
  });

  it('replays a repeat with the same key: one Meta call, one reply (165, idempotency)', async () => {
    const sent = metaSend().once().reply(200, { recipient_id: 'r', message_id: 'm_once' });
    const idempotencyKey = randomUUID();
    const url = conversationPath(conversation.public_id, 'messages');
    const first = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });
    const repeat = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });

    expect(first.statusCode).toBe(200);
    expect(repeat.statusCode).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(sent.isDone()).toBe(true);
    expect(await countMessages()).toBe(1);
  });

  it('answers a reply Meta may have taken (no answer) as a 200 saved failed no_answer, which the same key replays — never sent twice (165)', async () => {
    const sent = metaSend().once().reply(200, 'not json at all');
    const idempotencyKey = randomUUID();
    const url = conversationPath(conversation.public_id, 'messages');
    const first = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });

    expect(first.statusCode).toBe(200);
    expect(dataOf<{ send_status: string; failure_reason: string | null }>(first)).toMatchObject({
      send_status: 'failed',
      failure_reason: 'no_answer',
    });
    // Maybe delivered is not taken: the conversation still waits on the team (bug #42).
    expect(await readReplyEffects()).toEqual(UNANSWERED);
    const repeat = await request({ method: 'POST', url, payload: { text: 'Hi' }, idempotencyKey });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(sent.isDone()).toBe(true);
    expect(await countMessages()).toBe(1);
  });

  it('refuses an empty body, a too-long text, a missing key and a Viewer (165)', async () => {
    const url = conversationPath(conversation.public_id, 'messages');
    const empty = await request({ method: 'POST', url, payload: {}, idempotencyKey: randomUUID() });
    expect(empty.statusCode).toBe(400);
    const long = await request({
      method: 'POST',
      url,
      payload: { text: 'é'.repeat(600) },
      idempotencyKey: randomUUID(),
    });
    expect(long.statusCode).toBe(400);
    expect(errorOf(long).errors?.[0]?.field).toBe('text');
    const noKey = await request({ method: 'POST', url, payload: { text: 'Hi' } });
    expect(noKey.statusCode).toBe(422);
    const viewer = await request({
      method: 'POST',
      url,
      token: team.viewerToken,
      payload: { text: 'Hi' },
      idempotencyKey: randomUUID(),
    });
    expect(viewer.statusCode).toBe(403);
    expect(await countMessages()).toBe(0);
  });

  it('answers an empty or invisible text its own 400 on text, apart from the too-long one, and sends nothing (165, bug #40)', async () => {
    const url = conversationPath(conversation.public_id, 'messages');
    const send = (text: string) =>
      request({ method: 'POST', url, payload: { text }, idempotencyKey: randomUUID() });
    const blankAnswers = [await send(''), await send('   '), await send('\u200B\u200B')];
    const long = await send('a'.repeat(1001));
    for (const answer of [...blankAnswers, long]) {
      expect(answer.statusCode).toBe(400);
      // `""` is refused by the route schema (`body.text`), the rest by the validator (`text`).
      expect(errorOf(answer).errors?.map((item) => item.field.replace(/^body\./, ''))).toEqual([
        'text',
      ]);
    }
    const blankMessages = new Set(
      blankAnswers.map((answer) => errorOf(answer).errors?.[0]?.message),
    );
    expect(blankMessages.size).toBe(1);
    expect(blankMessages.has(errorOf(long).errors?.[0]?.message)).toBe(false);
    expect(await countMessages()).toBe(0);
  });

  it('reacts to her message and answers 404 for a message without Meta’s id (166)', async () => {
    const withId = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      metaMessageId: 'mid.contact.1',
    });
    const withoutId = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
    });
    // She hearted this message too (fix-lane-twelve-edge-cases RE3): the answer shows her reaction.
    await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      kind: 'reaction',
      overrides: { reaction: { emoji: '❤️', target_meta_message_id: 'mid.contact.1' } },
    });
    const reacted = metaSend().reply(200, { recipient_id: contactInstagramUserId });
    const response = await request({
      method: 'POST',
      url: `${conversationPath(conversation.public_id, 'messages')}/${withId}/reactions`,
      payload: { emoji: 'love' },
    });
    expect(response.statusCode).toBe(200);
    expect(reacted.isDone()).toBe(true);
    expect(dataOf<{ id: string; reaction: { emoji: string } | null }>(response)).toMatchObject({
      id: withId,
      reaction: { emoji: '❤️' },
    });
    const missing = await request({
      method: 'POST',
      url: `${conversationPath(conversation.public_id, 'messages')}/${withoutId}/reactions`,
      payload: { action: 'unreact' },
    });
    expect(missing.statusCode).toBe(404);
    expect(errorOf(missing).reason).toBe('instagram_conversation_message_not_found');
  });

  it('sends typing inside the window and answers 409 once it closed (163)', async () => {
    const typing = metaSend().reply(200, { recipient_id: contactInstagramUserId });
    const sent = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'typing'),
    });
    expect(sent.statusCode).toBe(200);
    expect(dataOf<{ is_sent: boolean }>(sent)).toEqual({ is_sent: true });
    expect(typing.isDone()).toBe(true);
    await closeWindow();
    const closed = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'typing'),
    });
    expect(closed.statusCode).toBe(409);
    expect(errorOf(closed).reason).toBe('instagram_conversation_window_closed');
  });

  it('sends a saved reply with its placeholders filled and counts its use (165, routes-final § 3 SR4, SR6)', async () => {
    const savedReply = await insertSavedReply({
      organizationId: team.organization.id,
      title: 'Thanks',
      text: 'Thanks {first_name}! (@{username})',
    });
    const sent = nock(META_GRAPH_BASE_URL)
      .post(
        `/${META_GRAPH_VERSION}/${instagramUserId}/messages`,
        (body: { message?: { text?: string } }) =>
          body.message?.text === 'Thanks jane.doe! (@jane.doe)',
      )
      .query(true)
      .reply(200, { message_id: 'mid.saved.1', recipient_id: contactInstagramUserId });
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { saved_reply_id: savedReply.public_id },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(200);
    expect(sent.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      text: 'Thanks jane.doe! (@jane.doe)',
      send_status: 'sent',
    });
    const used = await readSavedReplyRow(savedReply.public_id);
    expect(used?.use_count).toBe(1);
    expect(used?.last_used_at).not.toBeNull();
    expect(used?.updated_at.toISOString()).toBe(savedReply.updated_at.toISOString());
  });

  it("sends a saved reply with her name as written — `$'` in it stays plain text (165, fix-lane-two-edge-cases NM1, D15)", async () => {
    await operatorQuery`
      UPDATE app.contacts SET full_name = ${"$'$'$' Doe"} WHERE id = ${conversation.contact_id}`;
    const savedReply = await insertSavedReply({
      organizationId: team.organization.id,
      title: 'Thanks',
      text: 'hi {first_name}, thanks for writing! (@{username})',
    });
    const filled = "hi $'$'$', thanks for writing! (@jane.doe)";
    const sent = nock(META_GRAPH_BASE_URL)
      .post(
        `/${META_GRAPH_VERSION}/${instagramUserId}/messages`,
        (body: { message?: { text?: string } }) => body.message?.text === filled,
      )
      .query(true)
      .reply(200, { message_id: 'mid.saved.dollar', recipient_id: contactInstagramUserId });
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { saved_reply_id: savedReply.public_id },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(200);
    expect(sent.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({ text: filled, send_status: 'sent' });
  });

  it("answers 404 saved_reply_not_found for another organization's saved reply and sends nothing (165)", async () => {
    const other = await createInstagramTeam();
    const foreign = await insertSavedReply({ organizationId: other.organization.id });
    const before = await countMessages();
    const response = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'messages'),
      payload: { saved_reply_id: foreign.public_id },
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('saved_reply_not_found');
    expect(await countMessages()).toBe(before);
    expect((await readSavedReplyRow(foreign.public_id))?.use_count).toBe(0);
  });

  /** A failed team reply of this conversation (A4 R8), sent `sentAgo` milliseconds ago. */
  function insertFailedReply({
    failureReason = 'try_later',
    sentAgo = 10 * 60_000,
    sendStatus = 'failed',
    sentByMembershipId = null,
  }: {
    failureReason?: string | null;
    sentAgo?: number;
    sendStatus?: 'failed' | 'sending' | 'sent';
    /** The reply's member (the take's holder once Instagram took it). */
    sentByMembershipId?: number | null;
  } = {}): Promise<string> {
    return insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(Date.now() - sentAgo),
      overrides: {
        sender_type: 'team_member',
        text: 'Your order ships today.',
        send_status: sendStatus,
        failure_reason: sendStatus === 'failed' ? failureReason : null,
        sent_by_membership_id: sentByMembershipId,
      },
    });
  }

  async function readReply(publicId: string): Promise<
    | {
        send_status: string;
        failure_reason: string | null;
        meta_message_id: string | null;
        sent_at: Date;
      }
    | undefined
  > {
    const [row] = await operatorQuery<
      Array<{
        send_status: string;
        failure_reason: string | null;
        meta_message_id: string | null;
        sent_at: Date;
      }>
    >`SELECT send_status, failure_reason, meta_message_id, sent_at
      FROM app.instagram_conversation_messages WHERE public_id = ${publicId}`;
    return row;
  }

  function retryPath(messagePublicId: string): string {
    return `${conversationPath(conversation.public_id, 'messages')}/${messagePublicId}/retry`;
  }

  it('retries a failed team reply on the same message: sent with Meta’s id, moved to the retry time, the conversation answered then (A4 route 7, IX3, bug #42)', async () => {
    const editor = await readMembership({
      organizationId: team.organization.id,
      userId: team.editor.id,
    });
    const replyId = await insertFailedReply({ sentByMembershipId: editor.id });
    const before = await readReply(replyId);
    expect(await readReplyEffects()).toEqual(UNANSWERED);
    const sent = nock(META_GRAPH_BASE_URL)
      .post(
        `/${META_GRAPH_VERSION}/${instagramUserId}/messages`,
        (body: { message?: { text?: string } }) => body.message?.text === 'Your order ships today.',
      )
      .query(true)
      .reply(200, { message_id: 'mid.retry.1', recipient_id: contactInstagramUserId });
    const response = await request({
      method: 'POST',
      url: retryPath(replyId),
      payload: {},
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(sent.isDone()).toBe(true);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      id: replyId,
      sender_type: 'team_member',
      send_status: 'sent',
      failure_reason: null,
    });
    expect(await countMessages()).toBe(1);
    const after = await readReply(replyId);
    expect(after).toMatchObject({ send_status: 'sent', meta_message_id: 'mid.retry.1' });
    expect(after?.sent_at.getTime()).toBeGreaterThan(before?.sent_at.getTime() ?? 0);
    const row = await readInstagramConversationRow(conversation.id);
    expect(row?.last_message_sender_type).toBe('team_member');
    expect(row?.last_message_at.getTime()).toBe(after?.sent_at.getTime());
    // Its failed first try changed nothing; the retry Instagram took makes the reply's change now.
    expect(await readReplyEffects()).toMatchObject({
      state: 'waiting_on_contact',
      taken_by: 'team_member',
      taken_by_membership_id: editor.id,
      first_response_at: after?.sent_at,
      last_team_message_at: after?.sent_at,
      responses: 1,
    });
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.instagram_conversation.reply_retry',
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]?.metadata)).not.toContain('ships');
  });

  it('replays a retry with the same key: one Meta call (A4 route 7, idempotency)', async () => {
    const replyId = await insertFailedReply();
    const sent = metaSend().once().reply(200, { recipient_id: 'r', message_id: 'mid.retry.2' });
    const idempotencyKey = randomUUID();
    const first = await request({
      method: 'POST',
      url: retryPath(replyId),
      payload: {},
      idempotencyKey,
    });
    const repeat = await request({
      method: 'POST',
      url: retryPath(replyId),
      payload: {},
      idempotencyKey,
    });
    expect(first.statusCode).toBe(200);
    expect(repeat.statusCode).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(sent.isDone()).toBe(true);
    expect(await countMessages()).toBe(1);
  });

  it('answers 409 instagram_message_not_retryable for her message, a sent reply and one already being re-sent (A4 IX3)', async () => {
    const hers = await insertInstagramConversationMessage({ conversation, sentAt: new Date() });
    const sentReply = await insertFailedReply({ sendStatus: 'sent' });
    // A retry already in flight: the other retry took the row (concurrent retries).
    const inFlight = await insertFailedReply({ sendStatus: 'sending' });
    for (const messageId of [hers, sentReply, inFlight]) {
      const response = await request({
        method: 'POST',
        url: retryPath(messageId),
        payload: {},
        idempotencyKey: randomUUID(),
      });
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).reason).toBe('instagram_message_not_retryable');
    }
    expect((await readReply(inFlight))?.send_status).toBe('sending');
  });

  it.each(['no_answer', 'worker_lost'])(
    'answers 409 instagram_message_maybe_delivered for a %s failure unless confirm_resend (A4 IX4)',
    async (failureReason) => {
      const replyId = await insertFailedReply({ failureReason });
      const refused = await request({
        method: 'POST',
        url: retryPath(replyId),
        payload: {},
        idempotencyKey: randomUUID(),
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('instagram_message_maybe_delivered');
      expect(await readReply(replyId)).toMatchObject({
        send_status: 'failed',
        failure_reason: failureReason,
      });
      const sent = metaSend()
        .once()
        .reply(200, { recipient_id: 'r', message_id: `mid.retry.${failureReason}` });
      const confirmed = await request({
        method: 'POST',
        url: retryPath(replyId),
        payload: { confirm_resend: true },
        idempotencyKey: randomUUID(),
      });
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      expect(sent.isDone()).toBe(true);
      expect(dataOf<MessageAnswer>(confirmed)).toMatchObject({ id: replyId, send_status: 'sent' });
    },
  );

  it('answers 409 instagram_conversation_window_closed and leaves the reply failed (A4 route 7)', async () => {
    const replyId = await insertFailedReply();
    await closeWindow();
    const response = await request({
      method: 'POST',
      url: retryPath(replyId),
      payload: {},
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response).reason).toBe('instagram_conversation_window_closed');
    expect((await readReply(replyId))?.send_status).toBe('failed');
  });

  it('answers 503 when Meta fails again: the reply stays failed at its first time, the conversation unchanged (A4 route 7, bug #42)', async () => {
    const replyId = await insertFailedReply();
    const before = await readReply(replyId);
    const effectsBefore = await readReplyEffects();
    metaSend().reply(500, graphError(2));
    const response = await request({
      method: 'POST',
      url: retryPath(replyId),
      payload: {},
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(503);
    expect(errorOf(response).reason).toBe('instagram_unavailable');
    const after = await readReply(replyId);
    expect(after?.send_status).toBe('failed');
    expect(after?.sent_at.getTime()).toBe(before?.sent_at.getTime());
    expect(await countMessages()).toBe(1);
    expect(await readReplyEffects()).toEqual(effectsBefore);
  });

  /** Instagram's late echo of our reply, as the webhook intake records it (its Meta time). */
  function lateEcho({ metaMessageId, sentAt }: { metaMessageId: string; sentAt: Date }) {
    return new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies).recordInstagramAppMessage({
      databaseHandle: getOperatorDatabase() as unknown as WorkerDatabaseHandle,
      organizationId: team.organization.id,
      channelAccountId: conversation.channel_account_id,
      contactInstagramUserId,
      metaMessageId,
      kind: 'text',
      text: 'Your order ships today.',
      attachments: [],
      sentAt,
    });
  }

  it('a retry Meta may have taken stays failed no_answer at the retry time; its late echo confirms it — no Instagram-app copy, no hand-over (fix-lane-twelve-edge-cases D26, bug #1)', async () => {
    const editor = await readMembership({
      organizationId: team.organization.id,
      userId: team.editor.id,
    });
    // The first try failed ten minutes ago: far outside the echo's two minutes.
    const replyId = await insertFailedReply({ sentByMembershipId: editor.id });
    const before = await readReply(replyId);
    const sent = metaSend().once().reply(200, 'not json at all');
    const idempotencyKey = randomUUID();
    const retry = () =>
      request({ method: 'POST', url: retryPath(replyId), payload: {}, idempotencyKey });
    const response = await retry();
    expect(response.statusCode, response.body).toBe(200);
    expect(dataOf<MessageAnswer>(response)).toMatchObject({
      send_status: 'failed',
      failure_reason: 'no_answer',
    });
    const retried = await readReply(replyId);
    expect(retried?.sent_at.getTime()).toBeGreaterThan(before?.sent_at.getTime() ?? 0);

    await lateEcho({
      metaMessageId: 'mid.retry.late',
      sentAt: new Date((retried?.sent_at.getTime() ?? 0) + 5_000),
    });

    expect(await readReply(replyId)).toMatchObject({
      send_status: 'sent',
      failure_reason: null,
      meta_message_id: 'mid.retry.late',
    });
    expect(await countMessages()).toBe(1);
    // The same key again replays the saved answer: Meta is called once, never a second send.
    const repeat = await retry();
    expect(repeat.statusCode, repeat.body).toBe(200);
    expect(repeat.headers['x-idempotency-replay']).toBe('true');
    expect(sent.isDone()).toBe(true);
    expect(await countMessages()).toBe(1);
    expect(await readReplyEffects()).toMatchObject({
      state: 'waiting_on_contact',
      taken_by: 'team_member',
      taken_by_membership_id: editor.id,
      last_message_sender_type: 'team_member',
      responses: 1,
    });
  });

  it.each(['no_answer', 'worker_lost'])(
    'a confirmed retry of a %s reply that reaches nothing keeps that reason at its first time; the first send’s late echo still confirms it (fix-lane-twelve-edge-cases D27, bug #1)',
    async (failureReason) => {
      // The first try failed a minute ago: its late echo is still due.
      const replyId = await insertFailedReply({ failureReason, sentAgo: 60_000 });
      const before = await readReply(replyId);
      metaSend().reply(500, graphError(2));
      const response = await request({
        method: 'POST',
        url: retryPath(replyId),
        payload: { confirm_resend: true },
        idempotencyKey: randomUUID(),
      });
      expect(response.statusCode).toBe(503);
      const after = await readReply(replyId);
      expect(after).toMatchObject({ send_status: 'failed', failure_reason: failureReason });
      expect(after?.sent_at.getTime()).toBe(before?.sent_at.getTime());

      await lateEcho({
        metaMessageId: `mid.first.${failureReason}`,
        sentAt: new Date((before?.sent_at.getTime() ?? 0) + 5_000),
      });

      expect(await readReply(replyId)).toMatchObject({
        send_status: 'sent',
        failure_reason: null,
        meta_message_id: `mid.first.${failureReason}`,
      });
      expect(await countMessages()).toBe(1);
      expect((await readReplyEffects()).taken_by).not.toBe('instagram_app');
    },
  );

  it('refuses a retry without a key, a bad body, an unknown message and a Viewer (A4 route 7)', async () => {
    const replyId = await insertFailedReply();
    const noKey = await request({ method: 'POST', url: retryPath(replyId), payload: {} });
    expect(noKey.statusCode).toBe(422);
    const badBody = await request({
      method: 'POST',
      url: retryPath(replyId),
      payload: { confirm_resend: 'yes' },
      idempotencyKey: randomUUID(),
    });
    expect(badBody.statusCode).toBe(400);
    const unknown = await request({
      method: 'POST',
      url: retryPath('igcm_k7x9m2pqr4w8n1v3a1b2c'),
      payload: {},
      idempotencyKey: randomUUID(),
    });
    expect(unknown.statusCode).toBe(404);
    expect(errorOf(unknown).reason).toBe('instagram_conversation_message_not_found');
    const viewer = await request({
      method: 'POST',
      url: retryPath(replyId),
      token: team.viewerToken,
      payload: {},
      idempotencyKey: randomUUID(),
    });
    expect(viewer.statusCode).toBe(403);
    expect((await readReply(replyId))?.send_status).toBe('failed');
  });

  it("answers 404 for a retry in another organization's conversation and leaves the reply failed (A4 route 7)", async () => {
    const replyId = await insertFailedReply();
    const other = await createInstagramTeam();
    const response = await request({
      method: 'POST',
      url: retryPath(replyId),
      token: other.editorToken,
      payload: {},
      idempotencyKey: randomUUID(),
    });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response).reason).toBe('instagram_conversation_not_found');
    expect((await readReply(replyId))?.send_status).toBe('failed');
  });

  describe('one reply at a time per conversation (bug 12, IM1–IM3)', () => {
    /** The texts whose Meta call began, and those Instagram has taken — each in its own order. */
    let begun: string[];
    let taken: string[];

    /** Meta's held answer: a send waiting on it is taken only once the test (or its end) releases it. */
    let held: { promise: Promise<void>; resolve: () => void };

    /** Meta for every send of the account: a text named in `slow` is taken only after its delay. */
    function metaTaking(slow: Record<string, number | Promise<void>>): void {
      nock(META_GRAPH_BASE_URL)
        .persist()
        .post(`/${META_GRAPH_VERSION}/${instagramUserId}/messages`)
        .query(true)
        .reply(async (sent: Request) => {
          const { message, recipient } = (await sent.json()) as {
            message: { text: string };
            recipient: { id: string };
          };
          begun.push(message.text);
          const delay = slow[message.text] ?? 0;
          await (typeof delay === 'number'
            ? new Promise((resolve) => setTimeout(resolve, delay))
            : delay);
          taken.push(message.text);
          return [200, { message_id: `mid.${message.text}`, recipient_id: recipient.id }];
        });
    }

    beforeEach(() => {
      begun = [];
      taken = [];
      let release = (): void => undefined;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      held = { promise, resolve: release };
    });

    afterEach(() => {
      held.resolve();
    });

    function send({
      text,
      to = conversation.public_id,
      idempotencyKey = randomUUID(),
    }: {
      text: string;
      to?: string;
      idempotencyKey?: string;
    }): Promise<InjectHttpResult> {
      return request({
        method: 'POST',
        url: conversationPath(to, 'messages'),
        payload: { text },
        idempotencyKey,
      });
    }

    function retry(messagePublicId: string): Promise<InjectHttpResult> {
      return request({
        method: 'POST',
        url: retryPath(messagePublicId),
        payload: {},
        idempotencyKey: randomUUID(),
      });
    }

    async function untilBegun(text: string): Promise<void> {
      await vi.waitFor(() => expect(begun).toContain(text), { timeout: 5_000, interval: 10 });
    }

    /** The thread's texts, oldest first — as the page shows them. */
    async function threadTexts(): Promise<(string | null)[]> {
      const thread = await request({
        method: 'GET',
        url: conversationPath(conversation.public_id, 'messages'),
      });
      return dataOf<MessageAnswer[]>(thread)
        .map((message) => message.text)
        .reverse();
    }

    it('two replies, the first slow at Meta: Instagram gets them in order and the thread lists them so (AC1)', async () => {
      metaTaking({ first: 500 });
      const first = send({ text: 'first' });
      await untilBegun('first');
      const answers = await Promise.all([first, send({ text: 'second' })]);

      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
      expect(taken).toEqual(['first', 'second']);
      expect(await threadTexts()).toEqual(['first', 'second']);
    });

    it('a reply in another conversation is not held up by a slow one (AC2)', async () => {
      const [account] = await operatorQuery<Array<{ id: string }>>`
        SELECT id::text FROM app.instagram_accounts
        WHERE channel_account_id = ${conversation.channel_account_id}`;
      const otherContact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: Number(account?.id),
        instagram_user_id: `${contactInstagramUserId.slice(0, -1)}${(Number(contactInstagramUserId.slice(-1)) + 1) % 10}`,
        username: 'other.person',
        last_direct_message_received_at: new Date(),
      });
      const other = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: conversation.channel_account_id,
        contactId: otherContact.id,
        state: 'waiting_on_us',
        unread_count: 1,
      });
      metaTaking({ slow: held.promise });
      const slow = send({ text: 'slow' });
      await untilBegun('slow');

      expect((await send({ text: 'elsewhere', to: other.public_id })).statusCode).toBe(200);
      expect(taken).toEqual(['elsewhere']);
      held.resolve();
      expect((await slow).statusCode).toBe(200);
    });

    it('a retry waits for a reply being sent (AC3)', async () => {
      const failedId = await insertFailedReply();
      metaTaking({ reply: 500 });
      const reply = send({ text: 'reply' });
      await untilBegun('reply');
      const answers = await Promise.all([reply, retry(failedId)]);

      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
      expect(taken).toEqual(['reply', 'Your order ships today.']);
      expect(await threadTexts()).toEqual(['reply', 'Your order ships today.']);
    });

    it('a reply waits for a retry being sent (AC3)', async () => {
      const failedId = await insertFailedReply();
      metaTaking({ 'Your order ships today.': 500 });
      const retried = retry(failedId);
      await untilBegun('Your order ships today.');
      const answers = await Promise.all([retried, send({ text: 'reply' })]);

      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
      expect(taken).toEqual(['Your order ships today.', 'reply']);
      expect(await threadTexts()).toEqual(['Your order ships today.', 'reply']);
    });

    it('no turn in time: 503 instagram_unavailable, nothing saved or sent, a failed reply left as it was — and the same key works afterwards (IM3)', async () => {
      replyWait.milliseconds = 300;
      const failedId = await insertFailedReply();
      const failedBefore = await readReply(failedId);
      metaTaking({ slow: held.promise });
      const slow = send({ text: 'slow' });
      await untilBegun('slow');
      const messagesBefore = await countMessages();
      const idempotencyKey = randomUUID();

      const [refused, refusedRetry] = await Promise.all([
        send({ text: 'late', idempotencyKey }),
        retry(failedId),
      ]);

      for (const answer of [refused, refusedRetry]) {
        expect(answer.statusCode, answer.body).toBe(503);
        expect(errorOf(answer).reason).toBe('instagram_unavailable');
      }
      expect(begun).toEqual(['slow']);
      expect(await countMessages()).toBe(messagesBefore);
      expect(await readReply(failedId)).toEqual(failedBefore);

      held.resolve();
      expect((await slow).statusCode).toBe(200);
      const resend = await send({ text: 'late', idempotencyKey });
      expect(resend.statusCode, resend.body).toBe(200);
      expect(resend.headers['x-idempotency-replay']).toBeUndefined();
      expect(taken).toEqual(['slow', 'late']);
    });
  });

  it("answers 404 for another organization's conversation on every route and writes nothing", async () => {
    const other = await createInstagramTeam();
    const url = conversationPath(conversation.public_id, 'messages');
    const reads = await request({ method: 'GET', url, token: other.editorToken });
    expect(reads.statusCode).toBe(404);
    expect(errorOf(reads).reason).toBe('instagram_conversation_not_found');
    const reply = await request({
      method: 'POST',
      url,
      token: other.editorToken,
      payload: { text: 'Hi' },
      idempotencyKey: randomUUID(),
    });
    expect(reply.statusCode).toBe(404);
    const typing = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'typing'),
      token: other.editorToken,
    });
    expect(typing.statusCode).toBe(404);
    const messageId = await insertInstagramConversationMessage({
      conversation,
      sentAt: new Date(),
      metaMessageId: 'mid.contact.2',
    });
    const reaction = await request({
      method: 'POST',
      url: `${url}/${messageId}/reactions`,
      token: other.editorToken,
      payload: { emoji: 'love' },
    });
    expect(reaction.statusCode).toBe(404);
    expect(await countMessages()).toBe(1);
  });
});
