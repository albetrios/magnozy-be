import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramWebhookProcessingAccount } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { InstagramMediaRepository } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import {
  RecordingSendingPort,
  reportMessageResult,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { InstagramWebhookEventRepository } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { InstagramWebhookEventService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import {
  type InstagramWebhookIntakeJobResult,
  processInstagramWebhookIntakeJob,
} from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-intake.processor.js';
import type { InstagramWebhookEventIntakeGroup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import {
  insertContact,
  insertInstagramAccount,
  readAccountContactRows,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { InstagramCommentService } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import { InstagramMentionRepository } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import { InstagramMentionService } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';
import {
  type AutomationFixtureOverrides,
  type AutomationFixtureRow,
  createTestAutomationService,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  nextInstagramObjectId,
  readCommentLogRows,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertTestInstagramWebhookEvent,
  readChannelAccountIdOfInstagramAccount,
  readTestInstagramWebhookEvent,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/__tests__/factories/instagram-webhook-event.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { env } from '@/shared/config/env.config.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { entitlementServiceOf } from '@/domains/app/__tests__/factories/entitlement.factory.js';
import { createIdleInstagramMediaUsagePort } from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  WORKER_DATABASE_SLOT_WAIT_MILLISECONDS,
  WorkerDatabaseSlotUnavailableError,
} from '@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js';
import { INSTAGRAM_DATABASE_SLOT_LIMITER_NAME } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Instagram intake per kind end to end against the database (feat-instagram-dm-sending § 5 WH11–
 * WH16, WH26 — WHC7–WHC9, WHC16; AC-16.7–AC-16.9, AC-16.17): one stored event fixture per kind —
 * a comment, the tap on its opening message, a DM, a story reply — claimed by its group's job, its
 * contact recorded first through the inbound seam, decided by the real run engine (4.B — it saves
 * waiting messages through a recording sending port) and marked, all in one transaction; the
 * failure rules on the real claim (the 5th failed try `failed` with `next_attempt_at`, a database
 * outage spends no try); the flood guard and a stop word; two groups' jobs racing on one contact.
 * Every unit runs in the organization's own job scope, so the suite also holds under
 * `pnpm test:rls-role`.
 */

const SENDER = '17841400000000777';
const ACCOUNT_INSTAGRAM_USER_ID = '9000000000000001';

describe('processInstagramWebhookIntakeJob (database, the real run engine)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string };
  let processingAccount: InstagramWebhookProcessingAccount;
  let accountService: {
    findWebhookProcessingAccount: ReturnType<typeof vi.fn>;
    markConnectionBroken: ReturnType<typeof vi.fn>;
  };
  let profileReads: Array<{ contactPublicId: string }>;
  let runAccountRead: ReturnType<typeof vi.fn>;
  let port: RecordingSendingPort;
  let engine: AutomationRunService;
  let services: Parameters<typeof processInstagramWebhookIntakeJob>[0]['services'];

  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    processingAccount = {
      instagramAccount: { organizationId: organization.id, instagramAccountId: account.id },
      channelAccountId: await readChannelAccountIdOfInstagramAccount(account.id),
      instagramAccountPublicId: account.public_id,
      connectionStatus: 'connected',
      isAutomationEnabled: true,
      encryptedAccessToken: 'v1:fake-ciphertext',
      isCollaboratorsAccessGranted: false,
      instagramUserId: '17841400000000001',
      username: 'acme.shop',
    };
    const runAccount: AutomationRunChannelAccount = {
      organizationId: organization.id,
      id: processingAccount.channelAccountId,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: true,
      is_once_per_person_per_post_enabled: true,
    };
    runAccountRead = vi.fn(
      async ({ channelAccountPublicId }: { channelAccountPublicId: string }) =>
        channelAccountPublicId === account.public_id ? runAccount : null,
    );
    accountService = {
      findWebhookProcessingAccount: vi.fn(async () => processingAccount),
      markConnectionBroken: vi.fn(async () => null),
    };
    port = new RecordingSendingPort();
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
    } as unknown as OrganizationService;
    const contactService = new ContactService(
      new ContactRepository(),
      organizationService,
      [],
      async () => null,
    );
    profileReads = [];
    engine = new AutomationRunService({
      channelAccountService: { readAutomationRunAccount: runAccountRead as never },
      contactService,
      entitlementService: entitlementServiceOf({ features: null }),
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: port },
    });
    services = {
      instagramAccountService: accountService as unknown as InstagramAccountService,
      instagramWebhookEventService: new InstagramWebhookEventService(
        new InstagramWebhookEventRepository(),
        organizationService,
      ),
      instagramAccountSettingsService: { findSettings: async () => null },
      channelAccountService: { markAccountBroken: async () => true },
      broadcastRecipientService: {
        recordContactReply: async () => 0,
        handleChatOpened: async () => 0,
        findBroadcastTap: async () => null,
        recordBroadcastTap: async () => undefined,
      },
      contactService,
      instagramMediaService: new InstagramMediaService(
        new InstagramMediaRepository(),
        accountService as unknown as InstagramAccountService,
        { markConnectionBroken: async () => false },
        createIdleInstagramMediaUsagePort(),
        organizationService,
      ),
      automationService: createTestAutomationService({ organizationService }),
      automationRunService: engine,
      instagramOutgoingMessageService: {
        findOwnSentMessageIds: async () => new Set<string>(),
        matchEchoedMessage: async () => 'none',
        markTappedMessageSent: async () => false,
        findTappedMessageStep: async () => null,
      },
    };
  });

  function runJob(
    intakeKind: InstagramWebhookEventIntakeGroup = 'messages',
    instagramClient?: Parameters<typeof processInstagramWebhookIntakeJob>[0]['instagramClient'],
    limiter?: Parameters<typeof processInstagramWebhookIntakeJob>[0]['limiter'],
  ): Promise<InstagramWebhookIntakeJobResult> {
    return processInstagramWebhookIntakeJob({
      ...(instagramClient === undefined ? {} : { instagramClient }),
      limiter,
      jobData: {
        organizationPublicId: organization.public_id,
        channelAccountPublicId: processingAccount.instagramAccountPublicId,
        intakeKind,
      },
      services,
      jobId: `job-${intakeKind}`,
      enqueueFollowUp: async () => undefined,
      enqueueProfileRead: async ({ contactPublicId }) => {
        profileReads.push({ contactPublicId });
      },
    });
  }

  function storeEvent({
    eventKind,
    eventKey,
    payload,
    status = 'received',
    skipReason,
    attemptCount,
    receivedAt,
    contactInstagramUserId,
  }: {
    eventKind: string;
    eventKey: string;
    payload: Record<string, unknown>;
    status?: string;
    skipReason?: string;
    attemptCount?: number;
    receivedAt?: Date;
    contactInstagramUserId?: string;
  }) {
    return insertTestInstagramWebhookEvent({
      organizationId: organization.id,
      account: { id: account.id, instagramUserId: ACCOUNT_INSTAGRAM_USER_ID },
      eventKind,
      eventKey,
      payload,
      status,
      ...(skipReason === undefined ? {} : { skipReason }),
      ...(attemptCount === undefined ? {} : { attemptCount }),
      ...(receivedAt === undefined ? {} : { receivedAt }),
      ...(contactInstagramUserId === undefined ? {} : { contactInstagramUserId }),
    });
  }

  function storeComment({ text, postId }: { text: string; postId: string }) {
    const commentId = nextInstagramObjectId();
    return storeEvent({
      eventKind: 'comment',
      eventKey: `comment:${commentId}`,
      payload: {
        field: 'comments',
        value: {
          id: commentId,
          text,
          from: { id: SENDER, username: 'jordan.lee' },
          media: { id: postId },
        },
      },
    });
  }

  function storeDirectMessage(text: string, messageId = `m_${nextInstagramObjectId()}`) {
    return storeEvent({
      eventKind: 'message',
      eventKey: `message:${messageId}`,
      payload: { sender: { id: SENDER }, timestamp: Date.now(), message: { mid: messageId, text } },
    });
  }

  /** The channel reports the last saved message of `step` sent (AU35). */
  function reportSent(step: Parameters<RecordingSendingPort['last']>[0]) {
    return reportMessageResult({
      service: engine,
      scope: { organizationPublicId: organization.public_id, source: 'job' } as never,
      organizationId: organization.id,
      message: port.last(step),
      result: 'sent',
    });
  }

  function liveAutomation(overrides: AutomationFixtureOverrides): Promise<AutomationFixtureRow> {
    return insertAutomation({
      organizationId: organization.id,
      instagramAccountId: account.id,
      status: 'live',
      ...overrides,
    });
  }

  it('a comment (comment group): the contact, one run started and its hello saved — in one commit, no Meta read, the profile read handed to a task', async () => {
    wireEngageStores();
    const automation = await liveAutomation({ keywords: ['link'], name: 'Spring link' });
    const stored = await storeComment({ text: 'Link please', postId: nextInstagramObjectId() });

    // The message group's job never claims a comment (WH11).
    await expect(runJob('messages')).resolves.toMatchObject({ processedEventCount: 0 });
    const result = await runJob('comments');

    expect(result).toMatchObject({ outcome: 'drained', processedEventCount: 1 });
    const processed = await readTestInstagramWebhookEvent(stored.id);
    expect(processed).toMatchObject({ status: 'processed', attempt_count: 1, error_message: null });
    // The body is kept masked for 72 h (fix-dm-engine-hardening WH4).
    expect(processed?.payload).toMatchObject({ value: { text: 'Link please' } });
    expect(processed?.payload_expires_at).not.toBeNull();
    const [contact] = await readAccountContactRows({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    expect(contact).toMatchObject({ instagram_user_id: SENDER, username: 'jordan.lee' });
    expect(profileReads).toEqual([{ contactPublicId: contact?.public_id }]);
    const [run] = await readRunRows(organization.id);
    expect(run).toMatchObject({
      automation_id: automation.id,
      contact_id: contact?.id,
      status: 'running',
      current_step: 'comment_reply',
    });
    expect(await readCommentLogRows(organization.id)).toHaveLength(1);
    // The matched comment is in the comment inbox too, in the same commit (WC-1).
    expect(
      await operatorQuery`
        SELECT 1 FROM app.instagram_comments
        WHERE organization_id = ${organization.id} AND contact_id = ${contact?.id}`,
    ).toHaveLength(1);
    // Intake sends nothing: the hello waits for sub-domain 6 (AC-16.7).
    expect(port.steps()).toEqual(['hello']);
  });

  /** The real comment and mention stores (feat-instagram-engage WC-1, WC-3), as the worker wires them. */
  function wireEngageStores(): void {
    services = {
      ...services,
      instagramCommentRecorder: new InstagramCommentService({
        organizationService: {} as never,
        sendAccessService: {} as never,
        breakPort: {} as never,
      }),
      instagramMentionService: new InstagramMentionService(
        new InstagramMentionRepository(),
        accountService as unknown as InstagramAccountService,
        { listTaggedMedia: async () => ({ items: [], nextCursor: null }) } as never,
      ),
    };
  }

  it('a comment is stored once in the comment inbox in the event’s own commit — the switch off too (WC-1, IC1)', async () => {
    wireEngageStores();
    processingAccount = { ...processingAccount, isAutomationEnabled: false };
    const postId = nextInstagramObjectId();
    const stored = await storeComment({ text: 'Price please', postId });

    await runJob('comments');

    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
      status: 'skipped',
      skip_reason: 'automation_disabled',
    });
    const rows = await operatorQuery<
      Array<{ instagram_media_id: string; commenter_username: string | null; text: string | null }>
    >`
      SELECT instagram_media_id, commenter_username, text FROM app.instagram_comments
      WHERE organization_id = ${organization.id}`;
    expect(rows).toEqual([
      { instagram_media_id: postId, commenter_username: 'jordan.lee', text: 'Price please' },
    ]);
    expect(await readRunRows(organization.id)).toEqual([]);
  });

  it('a comment mention is stored once with her contact and starts its mention run once (WC-3)', async () => {
    wireEngageStores();
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'maria.makes',
    });
    const automation = await liveAutomation({
      trigger_type: 'mention',
      keywords: [],
      mention_sources: ['comment'],
    });
    const mediaId = nextInstagramObjectId();
    const commentId = nextInstagramObjectId();
    const client = {
      readInstagramMediaItem: vi.fn(),
      readInstagramMentionedMedia: vi.fn(),
      readInstagramMentionedComment: vi.fn(async () => ({
        text: 'cc @acme.shop',
        username: 'maria.makes',
        timestamp: new Date(),
        permalink: null,
        mediaType: null,
      })),
    };
    const stored = await storeEvent({
      eventKind: 'mention',
      eventKey: `mention:${mediaId}:${commentId}`,
      payload: { field: 'mentions', value: { media_id: mediaId, comment_id: commentId } },
    });

    await runJob('messages', client as never);
    await runJob('messages', client as never);

    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({ status: 'processed' });
    const rows = await operatorQuery<
      Array<{ public_id: string; contact_id: string | null; source: string; text: string | null }>
    >`
      SELECT public_id, contact_id, source, text FROM app.instagram_mentions
      WHERE organization_id = ${organization.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'comment', text: 'cc @acme.shop' });
    expect(Number(rows[0]?.contact_id)).toBe(contact.id);
    const runs = await readRunRows(organization.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      automation_id: automation.id,
      trigger_type: 'mention',
      trigger_instagram_comment_id: commentId,
      once_key: `mention:${rows[0]?.public_id}`,
    });
    expect(client.readInstagramMentionedComment).toHaveBeenCalledTimes(1);
  });

  describe('a mention whose writer Meta names (change-instagram-ux-polish MN1–MN3, WC-6, AC-4.1–AC-4.3)', () => {
    const AUTHOR = '17841400000000999';

    function mentionClient(source: 'caption' | 'comment') {
      const read = vi.fn(async () => ({
        text: 'cc @acme.shop',
        username: 'new.person',
        timestamp: new Date(),
        permalink: null,
        mediaType: source === 'caption' ? 'image' : null,
        authorInstagramUserId: AUTHOR,
      }));
      return {
        readInstagramMediaItem: vi.fn(),
        readInstagramMentionedMedia: source === 'caption' ? read : vi.fn(),
        readInstagramMentionedComment: source === 'comment' ? read : vi.fn(),
      };
    }

    function storeMention({ commentId }: { commentId: string | null }) {
      const mediaId = nextInstagramObjectId();
      return storeEvent({
        eventKind: 'mention',
        eventKey: `mention:${mediaId}:${commentId ?? ''}`,
        payload: {
          field: 'mentions',
          value:
            commentId === null
              ? { media_id: mediaId }
              : { media_id: mediaId, comment_id: commentId },
        },
      });
    }

    async function readMentionRows() {
      return operatorQuery<
        Array<{
          public_id: string;
          contact_id: string | null;
          mentioned_by_instagram_user_id: string | null;
          next_text_read_at: Date | null;
        }>
      >`
        SELECT public_id, contact_id, mentioned_by_instagram_user_id, next_text_read_at
        FROM app.instagram_mentions WHERE organization_id = ${organization.id}
        ORDER BY id`;
    }

    it('two comment mentions of a new person taken in at once make exactly one contact, linked on both; her mention run starts; her profile read is handed on once', async () => {
      wireEngageStores();
      const automation = await liveAutomation({
        trigger_type: 'mention',
        keywords: [],
        mention_sources: ['comment'],
      });
      const client = mentionClient('comment');
      await storeMention({ commentId: nextInstagramObjectId() });
      await storeMention({ commentId: nextInstagramObjectId() });

      const results = await Promise.all([
        runJob('messages', client as never),
        runJob('messages', client as never),
      ]);

      expect(results.map((result) => result.failedEventCount)).toEqual([0, 0]);
      const contacts = await readAccountContactRows({
        organizationId: organization.id,
        instagramAccountId: account.id,
      });
      expect(contacts).toHaveLength(1);
      expect(contacts[0]).toMatchObject({ instagram_user_id: AUTHOR, username: 'new.person' });
      // A mention opens no chat window (MN2).
      expect(contacts[0]?.last_direct_message_received_at ?? null).toBeNull();
      const rows = await readMentionRows();
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(Number(row.contact_id)).toBe(contacts[0]?.id);
        expect(row.mentioned_by_instagram_user_id).toBe(AUTHOR);
        expect(row.next_text_read_at).toBeNull();
      }
      // Her mention run starts (today's rules): one — the other mention finds her run still open.
      const runs = await readRunRows(organization.id);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ automation_id: automation.id, trigger_type: 'mention' });
      // Her first run writes how she came in (U-D19).
      expect(contacts[0]?.came_in_via).toBe('mention');
      expect(profileReads).toEqual([{ contactPublicId: contacts[0]?.public_id }]);
    });

    it.each([
      { catchAll: 'a catch-all', isCatchAllLive: true },
      { catchAll: 'no catch-all', isCatchAllLive: false },
    ])(
      'a person mentioned first, then writing "hi", gets the welcome once, with $catchAll live (bug 46)',
      async ({ isCatchAllLive }) => {
        wireEngageStores();
        if (isCatchAllLive) {
          await liveAutomation({
            trigger_type: 'default_reply',
            keywords: [],
            default_reply_mode: 'every_time',
          });
        }
        await liveAutomation({
          trigger_type: 'mention',
          keywords: [],
          mention_sources: ['comment'],
          steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Thank you!' }] },
        });
        const welcome = await liveAutomation({ trigger_type: 'first_message', keywords: [] });
        const writesHi = () => {
          const messageId = `m_${nextInstagramObjectId()}`;
          return storeEvent({
            eventKind: 'message',
            eventKey: `message:${messageId}`,
            payload: {
              sender: { id: AUTHOR },
              timestamp: Date.now(),
              message: { mid: messageId, text: 'hi' },
            },
          });
        };
        await storeMention({ commentId: nextInstagramObjectId() });
        await runJob('messages', mentionClient('comment') as never);
        // The thank-you went, so nothing of hers waits for an answer.
        await reportSent('messages');

        await writesHi();
        await runJob('messages');
        await writesHi();
        await runJob('messages');

        const runs = await readRunRows(organization.id);
        expect(runs.map((run) => run.trigger_type)).toEqual([
          'mention',
          'first_message',
          ...(isCatchAllLive ? ['default_reply'] : []),
        ]);
        expect(runs[1]).toMatchObject({ automation_id: welcome.id, once_key: 'first' });
      },
    );

    it('a caption mention from a new person makes her contact and starts no run (no open window); her `came_in_via` stays empty', async () => {
      wireEngageStores();
      await liveAutomation({ trigger_type: 'mention', keywords: [], mention_sources: ['caption'] });
      await storeMention({ commentId: null });

      await runJob('messages', mentionClient('caption') as never);

      const contacts = await readAccountContactRows({
        organizationId: organization.id,
        instagramAccountId: account.id,
      });
      expect(contacts).toHaveLength(1);
      expect(contacts[0]?.came_in_via ?? null).toBeNull();
      expect(await readRunRows(organization.id)).toEqual([]);
      expect(Number((await readMentionRows())[0]?.contact_id)).toBe(contacts[0]?.id);
    });

    it('a mention from a writer erased after it is skipped `erased`: no mention row, no contact made afresh, no run (U-D21, U-D24, the comment path’s `erased` rule)', async () => {
      wireEngageStores();
      await liveAutomation({ trigger_type: 'mention', keywords: [], mention_sources: ['comment'] });
      const erased = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        instagram_user_id: AUTHOR,
      });
      const stored = await storeMention({ commentId: nextInstagramObjectId() });
      await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
        callback: async () => {
          await new InstagramWebhookEventService(
            new InstagramWebhookEventRepository(),
            {} as never,
          ).recordContactErasure({
            organizationId: organization.id,
            contactId: erased.id,
            instagramUserId: AUTHOR,
          });
          await new ContactRepository().erase({
            organizationId: organization.id,
            contactId: erased.id,
          });
        },
      });

      await runJob('messages', mentionClient('comment') as never);

      expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
        status: 'skipped',
        skip_reason: 'erased',
      });
      const contacts = await readAccountContactRows({
        organizationId: organization.id,
        instagramAccountId: account.id,
      });
      // Only her erased row: no live contact made afresh.
      expect(contacts.filter((contact) => contact.instagram_user_id !== null)).toEqual([]);
      // Nothing of hers is stored after her erase — no text, username or id (U-D24).
      expect(await readMentionRows()).toEqual([]);
      expect(await readRunRows(organization.id)).toEqual([]);
      expect(profileReads).toEqual([]);
    });

    it("without the writer's id the mention is stored as before — no contact, no run — and its first text read is due 15 minutes after it", async () => {
      wireEngageStores();
      await liveAutomation({ trigger_type: 'mention', keywords: [], mention_sources: ['comment'] });
      const client = {
        readInstagramMediaItem: vi.fn(),
        readInstagramMentionedMedia: vi.fn(),
        readInstagramMentionedComment: vi.fn(async () => {
          throw new Error('socket hang up');
        }),
      };
      const stored = await storeEvent({
        eventKind: 'mention',
        eventKey: 'mention:1:2',
        payload: {
          field: 'mentions',
          value: { media_id: '17900000000000001', comment_id: '17800000000000002' },
        },
        attemptCount: 4,
      });

      await runJob('messages', client as never);

      expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({ status: 'processed' });
      expect(
        await readAccountContactRows({
          organizationId: organization.id,
          instagramAccountId: account.id,
        }),
      ).toEqual([]);
      const [row] = await operatorQuery<
        Array<{ contact_id: string | null; is_text_read: boolean; due_minutes: number }>
      >`
        SELECT contact_id, is_text_read,
          extract(epoch FROM next_text_read_at - mentioned_at) / 60 AS due_minutes
        FROM app.instagram_mentions WHERE organization_id = ${organization.id}`;
      expect(row).toMatchObject({ contact_id: null, is_text_read: false });
      expect(Number(row?.due_minutes)).toBe(15);
      expect(await readRunRows(organization.id)).toEqual([]);
    });
  });

  /** Stores the account's post, as the pickers or an earlier comment's read would have. */
  async function storePost(instagramMediaId: string): Promise<void> {
    await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
      callback: () =>
        new InstagramMediaRepository().upsertForAccount({
          organizationId: organization.id,
          channelAccountId: processingAccount.channelAccountId,
          instagramMediaId,
          shortcode: null,
          mediaType: 'image',
          mediaProductType: 'feed',
          caption: null,
          mediaUrl: null,
          thumbnailUrl: null,
          permalink: null,
          publishedAt: new Date(Date.now() - 60 * 60_000),
          commentsCount: 0,
          likeCount: 0,
          isCommentEnabled: undefined,
          graphData: { id: instagramMediaId },
          collaborators: [],
        }),
    });
  }

  async function readWatch(instagramMediaId: string) {
    const [row] = await operatorQuery<
      Array<{ comments_next_check_at: Date | null; last_comment_at: Date | null }>
    >`
      SELECT comments_next_check_at, last_comment_at FROM app.instagram_media
      WHERE organization_id = ${organization.id} AND instagram_media_id = ${instagramMediaId}`;
    return row;
  }

  it('a comment a live automation takes starts its post’s missed-comment watch, once; an unmatched one does not (WH17)', async () => {
    await liveAutomation({ keywords: ['link'] });
    const watchedPost = nextInstagramObjectId();
    const quietPost = nextInstagramObjectId();
    await storePost(watchedPost);
    await storePost(quietPost);
    await storeComment({ text: 'link please', postId: watchedPost });
    await storeComment({ text: 'nice photo', postId: quietPost });

    const before = Date.now();
    await runJob('comments');

    const watch = await readWatch(watchedPost);
    expect(watch?.comments_next_check_at?.getTime()).toBeGreaterThanOrEqual(before + 29 * 60_000);
    expect(watch?.last_comment_at).toBeInstanceOf(Date);
    expect(await readWatch(quietPost)).toEqual({
      comments_next_check_at: null,
      last_comment_at: null,
    });

    // A later comment on the watched post leaves the row as it is (no hot row write per comment).
    await storeComment({ text: 'link again', postId: watchedPost });
    await runJob('comments');
    expect(await readWatch(watchedPost)).toEqual(watch);
  });

  // feat-instagram-collabs-and-media WK3: an unstored commented post is stored with its collab partners.
  it('reads an unstored commented post with its partners when the connection may, and stores them', async () => {
    processingAccount = { ...processingAccount, isCollaboratorsAccessGranted: true };
    const postId = nextInstagramObjectId();
    const readInstagramMediaItem = vi.fn(async () => ({
      id: postId,
      media_type: 'IMAGE',
      media_product_type: 'FEED',
      timestamp: new Date(Date.now() - 60 * 60_000).toISOString(),
      collaborators: {
        data: [{ id: '17841400000000777', username: 'maria.makes', invite_status: 'Accepted' }],
      },
    }));
    await storeComment({ text: 'nice photo', postId });

    await runJob('comments', {
      readInstagramMediaItem,
      readInstagramMentionedComment: vi.fn(),
      readInstagramMentionedMedia: vi.fn(),
    } as never);

    expect(readInstagramMediaItem).toHaveBeenCalledWith(
      expect.objectContaining({ instagramMediaId: postId, isCollaboratorsIncluded: true }),
    );
    const [stored] = await operatorQuery<
      Array<{ collaborators: unknown; unavailable_at: Date | null }>
    >`SELECT collaborators, unavailable_at FROM app.instagram_media
      WHERE organization_id = ${organization.id} AND instagram_media_id = ${postId}`;
    expect(stored).toEqual({
      collaborators: [
        {
          instagram_user_id: '17841400000000777',
          username: 'maria.makes',
          invite_status: 'accepted',
        },
      ],
      unavailable_at: null,
    });
  });

  it('asks for no partners when the connection lacks pages_read_engagement', async () => {
    const postId = nextInstagramObjectId();
    const readInstagramMediaItem = vi.fn(async () => ({
      id: postId,
      media_type: 'IMAGE',
      media_product_type: 'FEED',
      timestamp: new Date(Date.now() - 60 * 60_000).toISOString(),
    }));
    await storeComment({ text: 'nice photo', postId });

    await runJob('comments', {
      readInstagramMediaItem,
      readInstagramMentionedComment: vi.fn(),
      readInstagramMentionedMedia: vi.fn(),
    } as never);

    expect(readInstagramMediaItem).toHaveBeenCalledWith(
      expect.objectContaining({ isCollaboratorsIncluded: false }),
    );
    const [stored] = await operatorQuery<Array<{ collaborators: unknown }>>`
      SELECT collaborators FROM app.instagram_media
      WHERE organization_id = ${organization.id} AND instagram_media_id = ${postId}`;
    expect(stored?.collaborators).toEqual([]);
  });

  it('the tap on that opening message continues the run, in the message group’s job', async () => {
    const automation = await liveAutomation({ keywords: ['link'] });
    await storeComment({ text: 'link', postId: nextInstagramObjectId() });
    await runJob('comments');
    await reportSent('hello');
    const [waiting] = await readRunRows(organization.id);
    expect(waiting?.status).toBe('waiting');
    const clickId = `m_${nextInstagramObjectId()}`;
    const click = await storeEvent({
      eventKind: 'postback',
      eventKey: `postback:${clickId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        postback: { mid: clickId, payload: `${automation.public_id}::${waiting?.public_id}` },
      },
    });

    await runJob('messages');

    expect((await readTestInstagramWebhookEvent(click.id))?.status).toBe('processed');
    expect(port.steps().at(-1)).toBe('messages#1');
  });

  it("a tap on a broadcast button: its message `sent`, the automation it names starts for her, the broadcast's taps + 1 (§ 7.A.10, R44, R45)", async () => {
    const automation = await liveAutomation({
      trigger_type: 'dm',
      keywords: ['nothing-typed'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const broadcastPublicId = generatePublicId('broadcast');
    const messagePublicId = generatePublicId('instagramMessage');
    const tapped: string[] = [];
    const taps: number[] = [];
    services = {
      ...services,
      broadcastRecipientService: {
        ...services.broadcastRecipientService,
        findBroadcastTap: async ({ broadcastPublicId: named }) =>
          named === broadcastPublicId
            ? { broadcastId: 77, startAutomationPublicId: automation.public_id }
            : null,
        recordBroadcastTap: async ({ broadcastId }) => {
          taps.push(broadcastId);
        },
      },
      instagramOutgoingMessageService: {
        ...services.instagramOutgoingMessageService,
        markTappedMessageSent: async ({ messagePublicId: named }) => {
          tapped.push(named);
          return true;
        },
      },
    };
    const clickId = `m_${nextInstagramObjectId()}`;
    const click = await storeEvent({
      eventKind: 'postback',
      eventKey: `postback:${clickId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        postback: { mid: clickId, payload: `${broadcastPublicId}::${messagePublicId}` },
      },
    });

    await runJob('messages');

    expect((await readTestInstagramWebhookEvent(click.id))?.status).toBe('processed');
    expect(tapped).toEqual([messagePublicId]);
    expect(taps).toEqual([77]);
    expect((await readRunRows(organization.id))[0]).toMatchObject({ automation_id: automation.id });
  });

  /**
   * Her tap on a broadcast quick reply, stored as Meta sends it — a `message` event carrying
   * `quick_reply.payload` `<brc_…>::<igm_…>` — with the broadcast's services recording what they see.
   */
  async function storeBroadcastQuickReplyTap(startAutomationPublicId: string) {
    const broadcastPublicId = generatePublicId('broadcast');
    const messagePublicId = generatePublicId('instagramMessage');
    const tapped: string[] = [];
    const taps: number[] = [];
    const replies: number[] = [];
    const inbox: Array<{ kind: string; text: string | null }> = [];
    services = {
      ...services,
      // Her tap still reaches the team inbox — read from the raw `message` event (Q-D6).
      instagramConversationMessageService: {
        recordInboundMessage: async ({ message }) => {
          inbox.push({ kind: message.kind, text: message.text });
          return null;
        },
        recordInstagramAppMessage: async () => null,
        applyMessageChange: async () => {
          throw new Error('no message change expected');
        },
        deleteCopiedFiles: async () => undefined,
      },
      broadcastRecipientService: {
        ...services.broadcastRecipientService,
        findBroadcastTap: async ({ broadcastPublicId: named }) =>
          named === broadcastPublicId ? { broadcastId: 77, startAutomationPublicId } : null,
        recordBroadcastTap: async ({ broadcastId }) => {
          taps.push(broadcastId);
        },
        recordContactReply: async ({ contactId }) => {
          replies.push(contactId);
          return 0;
        },
      },
      instagramOutgoingMessageService: {
        ...services.instagramOutgoingMessageService,
        markTappedMessageSent: async ({ messagePublicId: named }) => {
          tapped.push(named);
          return true;
        },
      },
    };
    const messageId = `m_${nextInstagramObjectId()}`;
    const stored = await storeEvent({
      eventKind: 'message',
      eventKey: `message:${messageId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        message: {
          mid: messageId,
          text: 'Yes please',
          quick_reply: { payload: `${broadcastPublicId}::${messagePublicId}` },
        },
      },
    });
    return { stored, messagePublicId, tapped, taps, replies, inbox };
  }

  it("a tap on a broadcast quick reply (a message event): its message `sent`, the automation it names starts for her, the broadcast's taps + 1, never her reply (fix-broadcast-quick-reply-taps)", async () => {
    const automation = await liveAutomation({
      trigger_type: 'dm',
      keywords: ['nothing-typed'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const { stored, messagePublicId, tapped, taps, replies, inbox } =
      await storeBroadcastQuickReplyTap(automation.public_id);

    await runJob('messages');

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    expect(inbox).toEqual([{ kind: 'text', text: 'Yes please' }]);
    expect(tapped).toEqual([messagePublicId]);
    expect(taps).toEqual([77]);
    expect(replies).toEqual([]);
    expect((await readRunRows(organization.id))[0]).toMatchObject({ automation_id: automation.id });
  });

  it("with the switch off a broadcast quick-reply tap is skipped `automation_disabled` yet the broadcast's taps + 1, never her reply, no run (WH3, fix-broadcast-quick-reply-taps)", async () => {
    processingAccount = { ...processingAccount, isAutomationEnabled: false };
    const automation = await liveAutomation({
      trigger_type: 'dm',
      keywords: ['nothing-typed'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const { stored, messagePublicId, tapped, taps, replies } = await storeBroadcastQuickReplyTap(
      automation.public_id,
    );

    await runJob('messages');

    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
      status: 'skipped',
      skip_reason: 'automation_disabled',
    });
    expect(tapped).toEqual([messagePublicId]);
    expect(taps).toEqual([77]);
    expect(replies).toEqual([]);
    expect(await readRunRows(organization.id)).toEqual([]);
  });

  it('a DM with a keyword: the DM automation runs to its final message', async () => {
    const automation = await liveAutomation({
      trigger_type: 'dm',
      keywords: ['catalog'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const stored = await storeDirectMessage('catalog please');

    await runJob();

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    expect(port.last('messages')).toMatchObject({ messageNumber: 1, answersEventId: null });
    await reportSent('messages');
    expect((await readRunRows(organization.id))[0]).toMatchObject({
      automation_id: automation.id,
      trigger_type: 'dm_keyword',
      status: 'completed',
    });
    const [contact] = await readAccountContactRows({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    expect(contact?.first_message_at).not.toBeNull();
  });

  // fix-lane-thirteen-edge-cases #3 (SP1–SP3, D8–D11): whose post she shared.
  describe('a shared post starts "your post sent to you" only when it is the account\'s own (#3)', () => {
    const THANKS: AutomationFixtureOverrides = {
      trigger_type: 'shared_post',
      keywords: [],
      is_opening_message_enabled: false,
      opening_message: null,
    };

    function storeSharedPost(mediaId: string) {
      const messageId = `m_${nextInstagramObjectId()}`;
      return storeEvent({
        eventKind: 'shared_post',
        eventKey: `message:${messageId}`,
        payload: {
          sender: { id: SENDER },
          timestamp: Date.now(),
          message: {
            mid: messageId,
            attachments: [{ type: 'ig_post', payload: { ig_post_media_id: mediaId, id: mediaId } }],
          },
        },
      });
    }

    /** Instagram's answer to the owner read: the post, by `username` (`undefined`: no owner named). */
    function ownerRead(username: string | undefined) {
      return vi.fn(async ({ instagramMediaId }: { instagramMediaId: string }) => ({
        id: instagramMediaId,
        media_type: 'IMAGE',
        media_product_type: 'FEED',
        timestamp: new Date(Date.now() - 60 * 60_000).toISOString(),
        ...(username === undefined ? {} : { username }),
      }));
    }

    function runWithRead(readInstagramMediaItem: ReturnType<typeof vi.fn>) {
      return runJob('messages', {
        readInstagramMediaItem,
        readInstagramMentionedComment: vi.fn(),
        readInstagramMentionedMedia: vi.fn(),
      } as never);
    }

    async function storedPostIds(): Promise<string[]> {
      const rows = await operatorQuery<Array<{ instagram_media_id: string }>>`
        SELECT instagram_media_id FROM app.instagram_media
        WHERE organization_id = ${organization.id}`;
      return rows.map((row) => row.instagram_media_id);
    }

    async function startedTriggers(): Promise<string[]> {
      return (await readRunRows(organization.id)).map((run) => run.trigger_type);
    }

    function storeOwnPost(mediaId: string) {
      return withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        callback: () =>
          services.instagramMediaService.upsertFromInstagram({
            scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
            channelAccount: {
              organizationId: organization.id,
              channelAccountId: processingAccount.channelAccountId,
            },
            mediaItem: {
              id: mediaId,
              media_type: 'IMAGE',
              media_product_type: 'FEED',
              timestamp: new Date().toISOString(),
            } as never,
          }),
      });
    }

    it('a stored post of the account is answered, with no Instagram read', async () => {
      await liveAutomation(THANKS);
      const mediaId = nextInstagramObjectId();
      await storeOwnPost(mediaId);
      const read = ownerRead('acme.shop');
      await storeSharedPost(mediaId);

      await runWithRead(read);

      expect(await startedTriggers()).toEqual(['shared_post']);
      expect(read).not.toHaveBeenCalled();
    });

    it.each([
      ['names the account (any letter case)', 'Acme.Shop'],
      ['names no owner', undefined],
    ])(
      'a post not stored yet is answered and stored when Instagram %s',
      async (_case, username) => {
        await liveAutomation(THANKS);
        const mediaId = nextInstagramObjectId();
        const read = ownerRead(username);
        await storeSharedPost(mediaId);

        await runWithRead(read);

        expect(read).toHaveBeenCalledWith(
          expect.objectContaining({ instagramMediaId: mediaId, isOwnerIncluded: true }),
        );
        expect(await startedTriggers()).toEqual(['shared_post']);
        expect(await storedPostIds()).toEqual([mediaId]);
      },
    );

    it("another account's post starts no thank-you, is not stored, and still gets the catch-all", async () => {
      await liveAutomation(THANKS);
      await liveAutomation({
        ...THANKS,
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        name: 'Catch-all',
      });
      await storeSharedPost(nextInstagramObjectId());

      await runWithRead(ownerRead('bakery.across'));

      expect(await startedTriggers()).toEqual(['default_reply']);
      expect(await storedPostIds()).toEqual([]);
    });

    it('a post Instagram does not answer for starts nothing and her message is still taken in', async () => {
      await liveAutomation(THANKS);
      const stored = await storeSharedPost(nextInstagramObjectId());

      await runWithRead(
        vi.fn(async () => {
          throw new Error('socket hang up');
        }),
      );

      expect(await startedTriggers()).toEqual([]);
      expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    });

    it.each([
      ['no permission (code 10)', 10, false],
      ['a refused token (code 190)', 190, true],
    ])(
      "Instagram answers %s: a stranger's post never breaks the account's login",
      async (_case, code, isBroken) => {
        await liveAutomation(THANKS);
        const markAccountBroken = vi.fn(async () => true);
        services = { ...services, channelAccountService: { markAccountBroken } };
        const stored = await storeSharedPost(nextInstagramObjectId());

        await runWithRead(
          vi.fn(async () => {
            throw new MetaGraphApiError({
              errorClass: 'auth',
              category: 'http_4xx',
              connectionStatus: 'error',
              httpStatus: 400,
              details: { code, subcode: null } as never,
              fallbackMessage: 'refused',
            });
          }),
        );

        expect(markAccountBroken).toHaveBeenCalledTimes(isBroken ? 1 : 0);
        // Her message is taken in either way (D25).
        expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
        expect(await startedTriggers()).toEqual([]);
      },
    );

    it("a post stored under the organization's other account is that account's", async () => {
      await liveAutomation(THANKS);
      const mediaId = nextInstagramObjectId();
      const other = await insertInstagramAccount({ organizationId: organization.id });
      await services.instagramMediaService.upsertFromInstagram({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: await readChannelAccountIdOfInstagramAccount(other.id),
        },
        mediaItem: {
          id: mediaId,
          media_type: 'IMAGE',
          media_product_type: 'FEED',
          timestamp: new Date().toISOString(),
        } as never,
      });
      await storeSharedPost(mediaId);

      await runWithRead(ownerRead(undefined));

      expect(await startedTriggers()).toEqual([]);
    });

    it('never asks Instagram while automations are off on the account', async () => {
      await liveAutomation(THANKS);
      processingAccount = { ...processingAccount, isAutomationEnabled: false };
      const read = ownerRead('acme.shop');
      await storeSharedPost(nextInstagramObjectId());
      await runWithRead(read);
      expect(read).not.toHaveBeenCalled();
    });

    it('never asks Instagram without a live "any post" automation', async () => {
      const mine = nextInstagramObjectId();
      await liveAutomation({
        ...THANKS,
        target_scope: 'specific',
        target_instagram_media_id: mine,
      });
      await liveAutomation({ ...THANKS, status: 'paused' });
      const read = ownerRead('bakery.across');
      await storeSharedPost(nextInstagramObjectId());
      await runWithRead(read);
      expect(await startedTriggers()).toEqual([]);

      // "One post" still answers that post, and needs no read.
      await storeSharedPost(mine);
      await runWithRead(read);
      expect(await startedTriggers()).toEqual(['shared_post']);
      expect(read).not.toHaveBeenCalled();
    });

    // R4 #3: Instagram named no post, only its link.
    describe('a share that carries only a link', () => {
      const LINK = 'https://www.instagram.com/p/DOwn-post_1/';

      function storeSharedLink(url: string | undefined) {
        const messageId = `m_${nextInstagramObjectId()}`;
        return storeEvent({
          eventKind: 'shared_post',
          eventKey: `message:${messageId}`,
          payload: {
            sender: { id: SENDER },
            timestamp: Date.now(),
            message: { mid: messageId, attachments: [{ type: 'share', payload: { url } }] },
          },
        });
      }

      function post({
        permalink,
        id = nextInstagramObjectId(),
      }: {
        permalink?: string;
        id?: string;
      }) {
        return {
          id,
          media_type: 'IMAGE',
          media_product_type: 'FEED',
          timestamp: new Date(Date.now() - 60 * 60_000).toISOString(),
          ...(permalink === undefined ? {} : { permalink }),
        };
      }

      async function storePost({
        channelAccountId = processingAccount.channelAccountId,
        ...fields
      }: Parameters<typeof post>[0] & { channelAccountId?: number }) {
        const mediaItem = post(fields);
        await services.instagramMediaService.upsertFromInstagram({
          scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
          channelAccount: { organizationId: organization.id, channelAccountId },
          mediaItem: mediaItem as never,
        });
        return mediaItem.id;
      }

      function runWithClient({
        list = vi.fn(async () => ({ items: [], nextCursor: null })),
        read = vi.fn(async () => {
          throw new Error('no read expected');
        }),
      }: {
        list?: ReturnType<typeof vi.fn>;
        read?: ReturnType<typeof vi.fn>;
      } = {}) {
        return runJob('messages', {
          readInstagramMediaItem: read,
          listInstagramMedia: list,
        } as never);
      }

      const fileLink = (mediaId: string) =>
        `https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=${mediaId}&signature=abc`;

      async function startedPosts() {
        return (await readRunRows(organization.id)).map((run) => [
          run.trigger_type,
          run.trigger_instagram_media_id,
        ]);
      }

      const catchAll = () =>
        liveAutomation({
          ...THANKS,
          trigger_type: 'default_reply',
          default_reply_mode: 'every_time',
          name: 'Catch-all',
        });

      it.each([
        ['as Instagram writes it', LINK],
        ['of a reel, with its query', 'http://instagram.com/reel/DOwn-post_1?igsh=abc'],
        ['with the profile in it', 'https://www.instagram.com/someone/p/DOwn-post_1/'],
      ])(
        "a link %s to the account's stored post is thanked once, with the post's id",
        async (_case, url) => {
          await liveAutomation(THANKS);
          const mediaId = await storePost({ permalink: LINK });
          const list = vi.fn();
          await storeSharedLink(url);
          await runWithClient({ list });

          expect(await startedPosts()).toEqual([['shared_post', mediaId]]);
          expect(list).not.toHaveBeenCalled();
        },
      );

      it('the same post shared by its link and then by its id is one post: thanked once', async () => {
        await liveAutomation(THANKS);
        const mediaId = await storePost({ permalink: LINK });
        await storeSharedLink(LINK);
        await runWithClient();
        await storeSharedPost(mediaId);
        await runWithClient();

        expect(await startedPosts()).toEqual([['shared_post', mediaId]]);
      });

      it('"one post" answers the link to that post, not the link to another own post', async () => {
        const mine = await storePost({ permalink: LINK });
        await storePost({ permalink: 'https://www.instagram.com/p/DOther/' });
        await liveAutomation({
          ...THANKS,
          target_scope: 'specific',
          target_instagram_media_id: mine,
        });
        await storeSharedLink('https://www.instagram.com/p/DOther/');
        await runWithClient();
        expect(await startedPosts()).toEqual([]);

        await storeSharedLink(LINK);
        await runWithClient();
        expect(await startedPosts()).toEqual([['shared_post', mine]]);
      });

      it("a post not stored yet is found in the account's own list, page by page, and stored", async () => {
        await liveAutomation(THANKS);
        const own = post({ permalink: LINK });
        const list = vi.fn(async ({ after }: { after?: string }) =>
          after === undefined
            ? {
                items: [post({ permalink: 'https://www.instagram.com/p/DNew/' })],
                nextCursor: 'next',
              }
            : { items: [own], nextCursor: 'more' },
        );
        await storeSharedLink(LINK);
        await runWithClient({ list });

        expect(list).toHaveBeenCalledTimes(2);
        expect(await startedPosts()).toEqual([['shared_post', own.id]]);
        expect(await storedPostIds()).toEqual([own.id]);
      });

      it("a stranger's post starts nothing after at most three pages, is not stored, and gets the catch-all", async () => {
        await liveAutomation(THANKS);
        await catchAll();
        const list = vi.fn(async () => ({
          items: [post({ permalink: LINK })],
          nextCursor: 'always more',
        }));
        await storeSharedLink('https://www.instagram.com/p/DStranger/');
        await runWithClient({ list });

        expect(list).toHaveBeenCalledTimes(3);
        expect(await startedPosts()).toEqual([['default_reply', null]]);
        expect(await storedPostIds()).toEqual([]);
      });

      it('a link that names another profile, and one with nothing live to answer it, never ask Instagram', async () => {
        const list = vi.fn();
        await storeSharedLink('https://www.instagram.com/p/DStranger/');
        await runWithClient({ list });
        await liveAutomation(THANKS);
        await storeSharedLink('https://www.instagram.com/bakery.across/p/DStranger/');
        await runWithClient({ list });

        expect(await startedPosts()).toEqual([]);
        expect(list).not.toHaveBeenCalled();
      });

      it.each([
        ['a lookalike host', 'https://www.instagram.com.example.org/p/DOwn-post_1/'],
        ['an unreadable link', 'not a link'],
        ['no link at all', undefined],
      ])('%s starts nothing and gets the catch-all', async (_case, url) => {
        await liveAutomation(THANKS);
        await catchAll();
        await storePost({ permalink: LINK });
        const list = vi.fn();
        await storeSharedLink(url);
        await runWithClient({ list });

        expect(await startedPosts()).toEqual([['default_reply', null]]);
        expect(list).not.toHaveBeenCalled();
      });

      it("a post stored under the organization's other account is that account's", async () => {
        await liveAutomation(THANKS);
        const other = await insertInstagramAccount({ organizationId: organization.id });
        await storePost({
          permalink: LINK,
          channelAccountId: await readChannelAccountIdOfInstagramAccount(other.id),
        });
        await storeSharedLink(LINK);
        await runWithClient();

        expect(await startedPosts()).toEqual([]);
      });

      it.each([
        ['no permission (code 10)', 10, false],
        ['a refused token (code 190)', 190, true],
      ])(
        'the list answers %s: her message is taken in, the login breaks only on a refused token',
        async (_case, code, isBroken) => {
          await liveAutomation(THANKS);
          const markAccountBroken = vi.fn(async () => true);
          services = { ...services, channelAccountService: { markAccountBroken } };
          const stored = await storeSharedLink(LINK);
          await runWithClient({
            list: vi.fn(async () => {
              throw new MetaGraphApiError({
                errorClass: 'auth',
                category: 'http_4xx',
                connectionStatus: 'error',
                httpStatus: 400,
                details: { code, subcode: null } as never,
                fallbackMessage: 'refused',
              });
            }),
          });

          expect(markAccountBroken).toHaveBeenCalledTimes(isBroken ? 1 : 0);
          expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
          expect(await startedPosts()).toEqual([]);
        },
      );

      // The production review of R4 #3: one of the few database slots is never held over a Meta call.
      it.each([
        ['the list, for a link', () => storeSharedLink(LINK), 'messages'],
        [
          'the owner, for a file link',
          () => storeSharedLink(fileLink(nextInstagramObjectId())),
          'messages',
        ],
        ['the owner, for a post id', () => storeSharedPost(nextInstagramObjectId()), 'messages'],
        [
          "a comment's post",
          () => storeComment({ text: 'hello', postId: nextInstagramObjectId() }),
          'comments',
        ],
      ] as const)(
        'no database slot is held while Instagram is asked for %s',
        async (_case, storeShare, intakeKind) => {
          await liveAutomation(THANKS);
          let heldSlots = 0;
          let mostHeldSlots = 0;
          const slotsHeldDuringReads: number[] = [];
          const limiter = {
            runInSlot: async ({ callback }: { callback: () => Promise<unknown> }) => {
              heldSlots += 1;
              mostHeldSlots = Math.max(mostHeldSlots, heldSlots);
              try {
                return await callback();
              } finally {
                heldSlots -= 1;
              }
            },
          };
          const slotsHeldDuringStores: number[] = [];
          const { instagramMediaService } = services;
          vi.spyOn(instagramMediaService, 'upsertFromInstagram').mockImplementation(async () => {
            slotsHeldDuringStores.push(heldSlots);
            return null;
          });
          await storeShare();

          await runJob(
            intakeKind,
            {
              readInstagramMediaItem: async (input: { instagramMediaId: string }) => {
                slotsHeldDuringReads.push(heldSlots);
                return ownerRead('acme.shop')(input);
              },
              listInstagramMedia: async () => {
                slotsHeldDuringReads.push(heldSlots);
                return { items: [post({ permalink: LINK })], nextCursor: null };
              },
            } as never,
            limiter as never,
          );

          expect(slotsHeldDuringReads).toEqual([0]);
          // The database steps still take one, and never a second inside it.
          expect(slotsHeldDuringStores).toEqual([1]);
          expect(mostHeldSlots).toBe(1);
        },
      );

      describe("Meta's usage (MC19)", () => {
        const recordUsage = vi.fn();
        let readSendPace: ReturnType<typeof vi.fn>;

        beforeEach(() => {
          readSendPace = vi.fn(async () => ({ pace: 'normal', waitUntil: null }));
          services = {
            ...services,
            instagramSendAccessService: {
              readSendAccess: vi.fn(async () => ({ channelConnectionPublicId: 'chc_x' })),
              readSendPace,
              buildUsageRecorder: vi.fn(() => recordUsage),
            } as never,
          };
        });

        it("the list's pages and a file link's owner read record their usage", async () => {
          await liveAutomation(THANKS);
          const list = vi.fn(async ({ after }: { after?: string }) => ({
            items: [],
            nextCursor: after === undefined ? 'next' : null,
          }));
          await storeSharedLink(LINK);
          await runWithClient({ list });
          const read = ownerRead('acme.shop');
          await storeSharedLink(fileLink(nextInstagramObjectId()));
          await runWithClient({ read });

          expect(list.mock.calls).toEqual([
            [expect.objectContaining({ recordUsage })],
            [expect.objectContaining({ recordUsage, after: 'next' })],
          ]);
          expect(read.mock.calls).toEqual([[expect.objectContaining({ recordUsage })]]);
        });

        it.each([
          ['a link', LINK],
          ['a file link', fileLink('17900000000000099')],
        ])(
          'Meta says wait: %s reads nothing and sends no thank-you; the next share is read again',
          async (_case, url) => {
            await liveAutomation(THANKS);
            await catchAll();
            readSendPace.mockResolvedValueOnce({ pace: 'wait', waitUntil: null });
            const list = vi.fn(async () => ({
              items: [post({ permalink: LINK })],
              nextCursor: null,
            }));
            const read = ownerRead('acme.shop');
            await storeSharedLink(url);
            await runWithClient({ list, read });

            expect(list).not.toHaveBeenCalled();
            expect(read).not.toHaveBeenCalled();
            expect(await startedPosts()).toEqual([['default_reply', null]]);

            await storeSharedLink(url);
            await runWithClient({ list, read });
            expect(list.mock.calls.length + read.mock.calls.length).toBe(1);
            expect(await startedTriggers()).toContain('shared_post');
          },
        );
      });

      describe('a link to none of the newest posts', () => {
        const STRANGER_LINK = 'https://www.instagram.com/p/DStranger/';
        const emptyList = () => vi.fn(async () => ({ items: [], nextCursor: null }));

        it('is not looked for again when it is shared again; another link is', async () => {
          await liveAutomation(THANKS);
          const list = emptyList();
          await storeSharedLink(STRANGER_LINK);
          await runWithClient({ list });
          await storeSharedLink(`${STRANGER_LINK}?igsh=abc`);
          await runWithClient({ list });
          expect(list).toHaveBeenCalledTimes(1);

          await storeSharedLink('https://www.instagram.com/p/DAnother/');
          await runWithClient({ list });
          expect(list).toHaveBeenCalledTimes(2);
        });

        it('is looked for again after a list Instagram did not answer', async () => {
          await liveAutomation(THANKS);
          const list = emptyList().mockRejectedValueOnce(new Error('socket hang up'));
          await storeSharedLink(STRANGER_LINK);
          await runWithClient({ list });
          await storeSharedLink(STRANGER_LINK);
          await runWithClient({ list });
          expect(list).toHaveBeenCalledTimes(2);
        });

        it('is looked for each time while Redis is down, and an own post is still thanked', async () => {
          await liveAutomation(THANKS);
          const redisDown = new Error('redis down');
          const reads = vi.spyOn(redisConnection, 'get').mockRejectedValue(redisDown);
          const writes = vi.spyOn(redisConnection, 'set').mockRejectedValue(redisDown);
          try {
            const own = post({ permalink: LINK });
            const list = vi.fn(async () => ({ items: [own], nextCursor: null }));
            await storeSharedLink(STRANGER_LINK);
            await runWithClient({ list });
            await storeSharedLink(STRANGER_LINK);
            await runWithClient({ list });
            await storeSharedLink(LINK);
            await runWithClient({ list });

            expect(list).toHaveBeenCalledTimes(3);
            expect(await startedPosts()).toEqual([['shared_post', own.id]]);
            expect(reads).toHaveBeenCalled();
            expect(writes).toHaveBeenCalled();
          } finally {
            reads.mockRestore();
            writes.mockRestore();
          }
        });
      });

      // A real code: its post was made on 2022-12-18T21:21:43.903Z.
      describe('a link whose short code says when the post was made', () => {
        const OLD_LINK = 'https://www.instagram.com/p/CmUv48DLvxd/';
        const SINCE = new Date('2022-12-17T21:21:43.903Z');
        const UNTIL = new Date('2022-12-20T21:21:43.903Z');
        type ListInput = { after?: string; since?: Date; until?: Date };

        /** A post Instagram lists, published at this time. */
        const listedPost = (timestamp: string | undefined, permalink?: string) => ({
          ...post(permalink === undefined ? {} : { permalink }),
          timestamp,
        });

        /** Full pages of newer posts without end, and this answer to the dated read. */
        const endlessList = (
          answerDatedRead: (input: ListInput) => unknown = () => ({ items: [], nextCursor: null }),
        ) =>
          vi.fn(async (input: ListInput) =>
            input.since === undefined
              ? { items: [listedPost('2026-12-01T10:00:00+0000')], nextCursor: 'more' }
              : answerDatedRead(input),
          );

        const datedReadsOf = (list: ReturnType<typeof vi.fn>) =>
          list.mock.calls.map(([input]) => input as ListInput).filter((input) => input.since);

        const share = async (list: ReturnType<typeof vi.fn>, link = OLD_LINK) => {
          await storeSharedLink(link);
          await runWithClient({ list });
        };

        it('an own post behind three full pages is found by its date, thanked and stored', async () => {
          await liveAutomation(THANKS);
          const own = listedPost('2022-12-18T21:21:43+0000', OLD_LINK);
          const list = endlessList(() => ({ items: [own], nextCursor: null }));
          await share(list);

          expect(list).toHaveBeenCalledTimes(4);
          expect(list.mock.calls[3]?.[0]).toMatchObject({
            since: SINCE,
            until: UNTIL,
            limit: 50,
            after: undefined,
          });
          expect(datedReadsOf(list)).toHaveLength(1);
          expect(await startedPosts()).toEqual([['shared_post', own.id]]);
          expect(await storedPostIds()).toEqual([own.id]);
        });

        it("a stranger's old post: one dated read, nothing sent, and nothing read when shared again", async () => {
          await liveAutomation(THANKS);
          const list = endlessList();
          await share(list);
          expect(list).toHaveBeenCalledTimes(4);
          expect(datedReadsOf(list)).toHaveLength(1);

          await share(list);
          expect(list).toHaveBeenCalledTimes(4);
          expect(await startedPosts()).toEqual([]);
          expect(await storedPostIds()).toEqual([]);
        });

        it('the dated read is at most three pages of the same range', async () => {
          await liveAutomation(THANKS);
          const list = endlessList(() => ({
            items: [listedPost('2022-12-19T10:00:00+0000')],
            nextCursor: 'more of the range',
          }));
          await share(list);

          expect(datedReadsOf(list)).toEqual([
            expect.objectContaining({ since: SINCE, until: UNTIL, after: undefined }),
            expect.objectContaining({ since: SINCE, until: UNTIL, after: 'more of the range' }),
            expect.objectContaining({ since: SINCE, until: UNTIL, after: 'more of the range' }),
          ]);
          expect(list).toHaveBeenCalledTimes(6);
        });

        it("a stranger's post newer than the page's oldest one costs one read", async () => {
          await liveAutomation(THANKS);
          const list = vi.fn(async () => ({
            items: [listedPost('2026-12-01T10:00:00+0000'), listedPost('2022-12-17T21:21:42+0000')],
            nextCursor: 'more',
          }));
          await share(list);
          await share(list);

          expect(list).toHaveBeenCalledTimes(1);
          expect(await startedPosts()).toEqual([]);
        });

        it("the shared post is the page's oldest, its timestamp the same second rounded down: thanked", async () => {
          await liveAutomation(THANKS);
          const own = listedPost('2022-12-18T21:21:43+0000', OLD_LINK);
          const list = vi.fn(async () => ({
            items: [listedPost('2026-12-01T10:00:00+0000'), own],
            nextCursor: 'more',
          }));
          await share(list);

          expect(list).toHaveBeenCalledTimes(1);
          expect(await startedPosts()).toEqual([['shared_post', own.id]]);
        });

        it.each([
          ['of the same second, rounded down', '2022-12-18T21:21:43+0000'],
          ['less than a day older', '2022-12-17T21:21:44+0000'],
          ['without a timestamp', undefined],
          ['with an unreadable timestamp', 'yesterday'],
        ])("a page's oldest post %s does not end the search", async (_case, timestamp) => {
          await liveAutomation(THANKS);
          const own = listedPost('2022-12-18T21:21:43+0000', OLD_LINK);
          const list = vi.fn(async ({ after }: ListInput) =>
            after === undefined
              ? { items: [listedPost(timestamp)], nextCursor: 'next' }
              : { items: [own], nextCursor: 'more' },
          );
          await share(list);

          expect(list).toHaveBeenCalledTimes(2);
          expect(await startedPosts()).toEqual([['shared_post', own.id]]);
        });

        it('an account whose whole list was read needs no dated read', async () => {
          await liveAutomation(THANKS);
          const list = vi.fn(async () => ({
            items: [listedPost('2026-12-01T10:00:00+0000')],
            nextCursor: null,
          }));
          await share(list);
          expect(list).toHaveBeenCalledTimes(1);
        });

        it.each([
          ['too short to carry a time', 'https://www.instagram.com/p/DStranger/'],
          ['of a time still ahead', 'https://www.instagram.com/p/___________/'],
        ])('a code %s keeps to the three newest pages, with no dated read', async (_case, link) => {
          await liveAutomation(THANKS);
          const list = endlessList();
          await share(list, link);
          expect(list).toHaveBeenCalledTimes(3);
          expect(datedReadsOf(list)).toEqual([]);
        });

        it('a failed dated read is no miss: the next share is looked for again', async () => {
          await liveAutomation(THANKS);
          const own = listedPost('2022-12-18T21:21:43+0000', OLD_LINK);
          const answerDatedRead = vi
            .fn(() => ({ items: [own], nextCursor: null }))
            .mockImplementationOnce(() => {
              throw new Error('socket hang up');
            });
          const list = endlessList(answerDatedRead);
          await share(list);
          expect(await startedPosts()).toEqual([]);

          await share(list);
          expect(list).toHaveBeenCalledTimes(8);
          expect(await startedPosts()).toEqual([['shared_post', own.id]]);
        });

        it('Meta says wait before the dated read: it is not made, and that is no miss', async () => {
          await liveAutomation(THANKS);
          const recordUsage = vi.fn();
          const readSendPace = vi
            .fn(async () => ({ pace: 'normal', waitUntil: null }))
            .mockResolvedValueOnce({ pace: 'normal', waitUntil: null })
            .mockResolvedValueOnce({ pace: 'wait', waitUntil: null });
          services = {
            ...services,
            instagramSendAccessService: {
              readSendAccess: vi.fn(async () => ({ channelConnectionPublicId: 'chc_x' })),
              readSendPace,
              buildUsageRecorder: vi.fn(() => recordUsage),
            } as never,
          };
          const own = listedPost('2022-12-18T21:21:43+0000', OLD_LINK);
          const list = endlessList(() => ({ items: [own], nextCursor: null }));
          await share(list);
          expect(list).toHaveBeenCalledTimes(3);
          expect(datedReadsOf(list)).toEqual([]);

          await share(list);
          expect(datedReadsOf(list)).toEqual([expect.objectContaining({ recordUsage })]);
          expect(await startedPosts()).toEqual([['shared_post', own.id]]);
        });
      });

      describe("Instagram's own file link", () => {
        it('its file id is a stored post of the account: thanked, no read', async () => {
          await liveAutomation(THANKS);
          const mediaId = await storePost({ permalink: LINK });
          await storeSharedLink(fileLink(mediaId));
          await runWithClient();
          expect(await startedPosts()).toEqual([['shared_post', mediaId]]);
        });

        it.each([
          ['the account the owner', 'Acme.Shop', true],
          ['another owner', 'bakery.across', false],
          ['no owner', undefined, false],
        ])('Instagram names %s of it', async (_case, username, isThanked) => {
          await liveAutomation(THANKS);
          const mediaId = nextInstagramObjectId();
          await storeSharedLink(fileLink(mediaId));
          await runWithClient({ read: ownerRead(username) });

          expect(await startedPosts()).toEqual(isThanked ? [['shared_post', mediaId]] : []);
          expect(await storedPostIds()).toEqual(isThanked ? [mediaId] : []);
        });
      });
    });
  });

  // fix-lane-thirteen-edge-cases #9 (WL1, D12, D14, D28): an old link or question first.
  describe('a start nothing answers never uses up the welcome (#9)', () => {
    const PLAIN: AutomationFixtureOverrides = {
      keywords: [],
      is_opening_message_enabled: false,
      opening_message: null,
    };

    const welcome = () =>
      liveAutomation({ ...PLAIN, trigger_type: 'first_message', name: 'Welcome' });

    function storeLinkOpen(ref: string, text?: string) {
      const messageId = `m_${nextInstagramObjectId()}`;
      const referral = { ref, source: 'SHORTLINK', type: 'OPEN_THREAD' };
      return storeEvent({
        eventKind: 'referral',
        eventKey: `referral:${SENDER}:${messageId}`,
        payload: {
          sender: { id: SENDER },
          timestamp: Date.now(),
          ...(text === undefined ? { referral } : { message: { mid: messageId, text, referral } }),
        },
      });
    }

    function storeQuestionTap(question: string) {
      const messageId = `m_${nextInstagramObjectId()}`;
      return storeEvent({
        eventKind: 'ice_breaker',
        eventKey: `postback:${messageId}`,
        payload: {
          sender: { id: SENDER },
          timestamp: Date.now(),
          postback: { mid: messageId, title: question, payload: `starter:${question}` },
        },
      });
    }

    async function startedTriggers(): Promise<string[]> {
      return (await readRunRows(organization.id)).map((run) => run.trigger_type).sort();
    }

    it('an old link, then "hi": "hi" gets the welcome — once', async () => {
      await welcome();
      await liveAutomation({
        ...PLAIN,
        trigger_type: 'ref_link',
        ref_code: 'summer',
        status: 'paused',
      });
      await storeLinkOpen('summer');
      await runJob();
      expect(await startedTriggers()).toEqual([]);

      await storeDirectMessage('hi there');
      await runJob();
      expect(await startedTriggers()).toEqual(['first_message']);

      await storeDirectMessage('hello again');
      await runJob();
      expect(await startedTriggers()).toEqual(['first_message']);
    });

    it('a live link starts its own automation, not the welcome, which still waits for her first typed DM (bug 46)', async () => {
      await welcome();
      await liveAutomation({ ...PLAIN, trigger_type: 'ref_link', ref_code: 'summer' });
      await storeLinkOpen('summer');
      await runJob();
      expect(await startedTriggers()).toEqual(['ref_link']);

      await storeDirectMessage('hi there');
      await runJob();
      expect(await startedTriggers()).toEqual(['first_message', 'ref_link']);
    });

    it('an old link opened with a message: that message gets the welcome, as before', async () => {
      await welcome();
      await storeLinkOpen('summer', 'hi, is this open?');
      await runJob();
      expect(await startedTriggers()).toEqual(['first_message']);
    });

    it('an old starter question: the welcome answers the tap — once', async () => {
      await welcome();
      await storeQuestionTap('Old question?');
      await runJob();
      expect(await startedTriggers()).toEqual(['first_message']);

      await storeQuestionTap('Old question?');
      await storeDirectMessage('hi there');
      await runJob();
      expect(await startedTriggers()).toEqual(['first_message']);
    });

    it('a live starter question starts its own automation, not the welcome', async () => {
      await welcome();
      await liveAutomation({
        ...PLAIN,
        trigger_type: 'starter_question',
        starter_questions: ['Prices?'],
      });
      await storeQuestionTap('Prices?');
      await runJob();
      expect(await startedTriggers()).toEqual(['starter_question']);
    });
  });

  it('a story reply: the story-reply automation runs for that story', async () => {
    const automation = await liveAutomation({
      trigger_type: 'story_reply',
      keywords: [],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const messageId = `m_${nextInstagramObjectId()}`;
    const stored = await storeEvent({
      eventKind: 'story_reply',
      eventKey: `message:${messageId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        message: {
          mid: messageId,
          text: 'love it',
          reply_to: { story: { id: '17910000000000001' } },
        },
      },
    });

    await runJob();

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    expect((await readRunRows(organization.id))[0]).toMatchObject({
      automation_id: automation.id,
      trigger_type: 'story_reply',
      trigger_instagram_story_id: '17910000000000001',
      once_key: 'story:17910000000000001',
    });
  });

  it('a story reply keeps the story she answered as its first file and asks for its copy after the commit (fix-lane-twelve-edge-cases SR1, #9)', async () => {
    const copies: string[] = [];
    services = {
      ...services,
      instagramConversationMessageService: new InstagramConversationMessageService(
        {} as InstagramConversationMessageServiceDependencies,
      ),
      inboundFileCopyQueue: {
        enqueueInboundFileCopy: async ({ messagePublicId }) => {
          copies.push(messagePublicId);
        },
      },
    };
    const messageId = `m_${nextInstagramObjectId()}`;
    const storyUrl = 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=story';
    const stored = await storeEvent({
      eventKind: 'story_reply',
      eventKey: `message:${messageId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        message: {
          mid: messageId,
          text: 'love it',
          reply_to: { story: { id: '17910000000000001', url: storyUrl } },
        },
      },
    });

    await runJob();

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    const rows = await operatorQuery<
      Array<{ public_id: string; kind: string; text: string | null; attachments: unknown[] }>
    >`SELECT public_id, kind, text, attachments FROM app.instagram_conversation_messages
      WHERE organization_id = ${organization.id}`;
    expect(rows).toMatchObject([
      {
        kind: 'story_reply',
        text: 'love it',
        attachments: [{ type: 'story_reply', upload_id: null, meta_url: storyUrl }],
      },
    ]);
    expect(copies).toEqual([rows[0]?.public_id]);
  });

  it('an event stored skipped never runs, even after the switch is back on', async () => {
    const skipped = await storeEvent({
      eventKind: 'message',
      eventKey: 'message:m_skipped',
      payload: { sender: { id: SENDER }, message: { mid: 'm_skipped', text: 'catalog' } },
      status: 'skipped',
      skipReason: 'automation_disabled',
    });

    await expect(runJob()).resolves.toMatchObject({ outcome: 'drained', processedEventCount: 0 });
    expect(await readTestInstagramWebhookEvent(skipped.id)).toMatchObject({
      status: 'skipped',
      attempt_count: 0,
    });
  });

  it('with the switch off a DM still records her contact and starts no run (I-D22)', async () => {
    processingAccount = { ...processingAccount, isAutomationEnabled: false };
    const stored = await storeDirectMessage('catalog');

    await runJob();

    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
      status: 'skipped',
      skip_reason: 'automation_disabled',
    });
    expect(
      await readAccountContactRows({
        organizationId: organization.id,
        instagramAccountId: account.id,
      }),
    ).toHaveLength(1);
    // The inbox's write itself is asserted end to end (the inbox e2e), where the service is wired.
    expect(await readRunRows(organization.id)).toEqual([]);
  });

  it('an account in error is still taken in — its messages wait in its stopped lanes (WH3)', async () => {
    processingAccount = { ...processingAccount, connectionStatus: 'error' };
    const stored = await storeDirectMessage('hello');

    await runJob();

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
  });

  it('the 5th failed try marks the event failed with its hourly retry, and the group’s next event runs', async () => {
    await liveAutomation({
      trigger_type: 'dm',
      keywords: ['catalog'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const failing = await storeEvent({
      eventKind: 'message',
      eventKey: 'message:m_failing',
      payload: { sender: { id: SENDER }, message: { mid: 'm_failing', text: 'catalog' } },
      attemptCount: 4,
    });
    const next = await storeDirectMessage('catalog again');
    runAccountRead.mockRejectedValueOnce(new TypeError('boom'));

    const result = await runJob();

    expect(result).toMatchObject({ processedEventCount: 1, failedEventCount: 1 });
    const failed = await readTestInstagramWebhookEvent(failing.id);
    expect(failed).toMatchObject({
      status: 'failed',
      attempt_count: 5,
      error_message: 'processing_error:TypeError',
    });
    expect(failed?.next_attempt_at).not.toBeNull();
    expect((await readTestInstagramWebhookEvent(next.id))?.status).toBe('processed');
  });

  it('a failure before the last try keeps the try, ends the lease and holds the group back', async () => {
    const failing = await storeDirectMessage('catalog');
    const next = await storeDirectMessage('catalog again');
    runAccountRead.mockRejectedValueOnce(new TypeError('boom'));

    await expect(runJob()).rejects.toThrow('boom');

    expect(await readTestInstagramWebhookEvent(failing.id)).toMatchObject({
      status: 'received',
      attempt_count: 1,
      last_attempted_at: null,
    });
    expect(await readTestInstagramWebhookEvent(next.id)).toMatchObject({ attempt_count: 0 });
  });

  it('Postgres unreachable gives the claim back without using a try', async () => {
    const stored = await storeEvent({
      eventKind: 'message',
      eventKey: 'message:m_down',
      payload: { sender: { id: SENDER }, message: { mid: 'm_down', text: 'catalog' } },
      attemptCount: 2,
    });
    runAccountRead.mockRejectedValueOnce(
      Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' }),
    );

    await expect(runJob()).rejects.toThrow('connection terminated unexpectedly');

    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
      status: 'received',
      attempt_count: 2,
      last_attempted_at: null,
    });
  });

  it('an owner echo with a photo sent from the Instagram app is stored as a photo and its file copy is enqueued after the commit (fix-lane-twelve-edge-cases AF2, #6)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      instagram_user_id: SENDER,
    });
    const copies: Array<{ organizationPublicId: string; messagePublicId: string }> = [];
    services = {
      ...services,
      instagramConversationMessageService: new InstagramConversationMessageService(
        {} as InstagramConversationMessageServiceDependencies,
      ),
      inboundFileCopyQueue: {
        enqueueInboundFileCopy: async ({ organizationPublicId, messagePublicId }) => {
          // Enqueued after the commit: the message is already there for the copy job to read.
          const rows = await operatorQuery`
            SELECT 1 FROM app.instagram_conversation_messages WHERE public_id = ${messagePublicId}`;
          expect(rows).toHaveLength(1);
          copies.push({ organizationPublicId, messagePublicId });
        },
      },
    };
    const messageId = `m_${nextInstagramObjectId()}`;
    const stored = await storeEvent({
      eventKind: 'echo',
      eventKey: `echo:${messageId}`,
      contactInstagramUserId: SENDER,
      payload: {
        sender: { id: ACCOUNT_INSTAGRAM_USER_ID },
        recipient: { id: SENDER },
        timestamp: Date.now(),
        message: {
          mid: messageId,
          is_echo: true,
          attachments: [
            {
              type: 'image',
              payload: { url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?a=1' },
            },
          ],
        },
      },
    });

    await runJob('messages');

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    const rows = await operatorQuery<
      Array<{ public_id: string; sender_type: string; kind: string; attachments: unknown[] }>
    >`SELECT public_id, sender_type, kind, attachments FROM app.instagram_conversation_messages
      WHERE organization_id = ${organization.id} AND contact_id = ${contact.id}`;
    expect(rows).toMatchObject([
      {
        sender_type: 'instagram_app',
        kind: 'image',
        attachments: [
          {
            type: 'image',
            upload_id: null,
            meta_url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?a=1',
          },
        ],
      },
    ]);
    expect(copies).toEqual([
      { organizationPublicId: organization.public_id, messagePublicId: rows[0]?.public_id },
    ]);
  });

  /**
   * fix-intake-slot-try (AC-1, AC-2): no worker database slot within the limiter's wait is
   * contention, never the event's fault — the claim goes back with its try, like a database outage,
   * on every try (the 5th included), so a slot shortage never spends a try or fails the event.
   */
  describe('no database slot within the wait (fix-intake-slot-try)', () => {
    const slotShortage = () =>
      new WorkerDatabaseSlotUnavailableError(
        INSTAGRAM_DATABASE_SLOT_LIMITER_NAME,
        WORKER_DATABASE_SLOT_WAIT_MILLISECONDS,
      );

    it('gives the claim back without using a try (AC-1)', async () => {
      const stored = await storeEvent({
        eventKind: 'message',
        eventKey: 'message:m_no_slot',
        payload: { sender: { id: SENDER }, message: { mid: 'm_no_slot', text: 'catalog' } },
        attemptCount: 2,
      });
      runAccountRead.mockRejectedValueOnce(slotShortage());

      await expect(runJob()).rejects.toBeInstanceOf(WorkerDatabaseSlotUnavailableError);

      expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
        status: 'received',
        attempt_count: 2,
        last_attempted_at: null,
        error_message: null,
      });
    });

    it('on the 5th try the event is not failed — its try goes back (AC-2)', async () => {
      const stored = await storeEvent({
        eventKind: 'message',
        eventKey: 'message:m_no_slot_last',
        payload: { sender: { id: SENDER }, message: { mid: 'm_no_slot_last', text: 'catalog' } },
        attemptCount: 4,
      });
      runAccountRead.mockRejectedValueOnce(slotShortage());

      await expect(runJob()).rejects.toBeInstanceOf(WorkerDatabaseSlotUnavailableError);

      const event = await readTestInstagramWebhookEvent(stored.id);
      expect(event).toMatchObject({
        status: 'received',
        attempt_count: 4,
        last_attempted_at: null,
        error_message: null,
      });
      expect(event?.next_attempt_at ?? null).toBeNull();
    });
  });

  /**
   * fix-dm-engine-hardening WH2, WC-22, WHC8 (`FAIR_SENDING_ENABLED`, on in the harness): DM intake
   * runs one head per conversation (account, contact) — a stuck head holds back only its own
   * conversation, and a conversation keeps its order.
   */
  describe('per conversation (WH2)', () => {
    const OTHER_SENDER = '17841400000000888';

    function storeMessageFrom({
      sender,
      text,
      secondsAgo,
    }: {
      sender: string;
      text: string;
      secondsAgo: number;
    }) {
      const messageId = `m_${nextInstagramObjectId()}`;
      return storeEvent({
        eventKind: 'message',
        eventKey: `message:${messageId}`,
        payload: {
          sender: { id: sender },
          timestamp: Date.now(),
          message: { mid: messageId, text },
        },
        receivedAt: new Date(Date.now() - secondsAgo * 1_000),
        contactInstagramUserId: sender,
      });
    }

    /** Her head claimed by a run that stalled: its lease is still running. */
    async function leaseAsStuck(eventId: number): Promise<void> {
      await operatorQuery`
        UPDATE app.instagram_webhook_events
           SET attempt_count = 1, last_attempted_at = now()
         WHERE id = ${eventId}`;
    }

    it('a stuck head holds back only her conversation: his DM of the same account is taken in', async () => {
      const herHead = await storeMessageFrom({ sender: SENDER, text: 'hi', secondsAgo: 30 });
      const herNext = await storeMessageFrom({ sender: SENDER, text: 'hello?', secondsAgo: 20 });
      const his = await storeMessageFrom({ sender: OTHER_SENDER, text: 'hey', secondsAgo: 10 });
      await leaseAsStuck(herHead.id);

      const result = await runJob();

      expect(result).toMatchObject({ outcome: 'drained', processedEventCount: 1 });
      expect((await readTestInstagramWebhookEvent(his.id))?.status).toBe('processed');
      // Her order is kept: her next message never runs before her stuck head.
      expect(await readTestInstagramWebhookEvent(herNext.id)).toMatchObject({
        status: 'received',
        attempt_count: 0,
      });
      expect((await readTestInstagramWebhookEvent(herHead.id))?.status).toBe('received');
    });

    it('her temporary failure holds back her conversation for the retry; his DM goes on; the job then fails for its backoff retry', async () => {
      const herHead = await storeMessageFrom({ sender: SENDER, text: 'hi', secondsAgo: 30 });
      const herNext = await storeMessageFrom({ sender: SENDER, text: 'hello?', secondsAgo: 20 });
      const his = await storeMessageFrom({ sender: OTHER_SENDER, text: 'hey', secondsAgo: 10 });
      runAccountRead.mockRejectedValueOnce(new TypeError('boom'));

      await expect(runJob()).rejects.toThrow('boom');

      expect((await readTestInstagramWebhookEvent(his.id))?.status).toBe('processed');
      expect(await readTestInstagramWebhookEvent(herHead.id)).toMatchObject({
        status: 'received',
        attempt_count: 1,
        last_attempted_at: null,
      });
      expect(await readTestInstagramWebhookEvent(herNext.id)).toMatchObject({ attempt_count: 0 });

      // The retry takes her head first, then her next — in order.
      await runJob();
      const herHeadAfter = await readTestInstagramWebhookEvent(herHead.id);
      const herNextAfter = await readTestInstagramWebhookEvent(herNext.id);
      expect(herHeadAfter?.status).toBe('processed');
      expect(herNextAfter?.status).toBe('processed');
      expect(herHeadAfter?.processed_at?.getTime() ?? 0).toBeLessThanOrEqual(
        herNextAfter?.processed_at?.getTime() ?? 0,
      );
    });

    it('flag off — today: a stuck head holds back every DM of the account', async () => {
      const herHead = await storeMessageFrom({ sender: SENDER, text: 'hi', secondsAgo: 30 });
      const his = await storeMessageFrom({ sender: OTHER_SENDER, text: 'hey', secondsAgo: 10 });
      await leaseAsStuck(herHead.id);
      const saved = env.FAIR_SENDING_ENABLED;
      env.FAIR_SENDING_ENABLED = false;
      try {
        expect(await runJob()).toMatchObject({ outcome: 'drained', processedEventCount: 0 });
      } finally {
        env.FAIR_SENDING_ENABLED = saved;
      }
      expect(await readTestInstagramWebhookEvent(his.id)).toMatchObject({
        status: 'received',
        attempt_count: 0,
      });
    });
  });

  it('a failing comment does not hold back her tap: the groups have their own jobs (WH11)', async () => {
    const comment = await storeComment({ text: 'link', postId: nextInstagramObjectId() });
    const message = await storeDirectMessage('hi');
    runAccountRead.mockRejectedValueOnce(new TypeError('boom'));

    await expect(runJob('comments')).rejects.toThrow('boom');
    await runJob('messages');

    expect((await readTestInstagramWebhookEvent(comment.id))?.status).toBe('received');
    expect((await readTestInstagramWebhookEvent(message.id))?.status).toBe('processed');
  });

  it('more than 20 of her message events in a minute: the next is skipped `flood` and starts nothing (AC-16.17)', async () => {
    await liveAutomation({
      trigger_type: 'dm',
      keywords: ['catalog'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    for (let index = 0; index < 21; index += 1) {
      await storeEvent({
        eventKind: 'message',
        eventKey: `message:m_seen_${index}`,
        payload: {},
        status: 'processed',
      });
    }
    const flooded = await storeDirectMessage('catalog');

    await runJob();

    expect(await readTestInstagramWebhookEvent(flooded.id)).toMatchObject({
      status: 'skipped',
      skip_reason: 'flood',
    });
    expect(await readRunRows(organization.id)).toEqual([]);
  });

  describe('her first 20 message events of a minute are never flood (fix-inbound-flood-window, TS-35)', () => {
    /** 26 of her DMs saved before the intake runs — `sameInstant`: one delivery's batch. */
    async function storeBurst({ sameInstant }: { sameInstant: boolean }) {
      const firstSavedAt = Date.now() - 5_000;
      const stored: Array<{ id: number }> = [];
      for (let index = 0; index < 26; index += 1) {
        const messageId = `m_${nextInstagramObjectId()}`;
        stored.push(
          await storeEvent({
            eventKind: 'message',
            eventKey: `message:${messageId}`,
            payload: {
              sender: { id: SENDER },
              timestamp: Date.now(),
              message: { mid: messageId, text: `hello ${index + 1}` },
            },
            receivedAt: new Date(firstSavedAt + (sameInstant ? 0 : index * 50)),
          }),
        );
      }
      return stored;
    }

    async function expectFirstTwentyTaken(stored: Array<{ id: number }>): Promise<void> {
      for (let pass = 0; pass < 5; pass += 1) await runJob();
      const rows = await Promise.all(stored.map(({ id }) => readTestInstagramWebhookEvent(id)));
      expect(rows.slice(0, 20).map((row) => [row?.status, row?.skip_reason])).toEqual(
        Array.from({ length: 20 }, () => ['processed', null]),
      );
      expect(rows.slice(20).map((row) => [row?.status, row?.skip_reason])).toEqual(
        Array.from({ length: 6 }, () => ['skipped', 'flood']),
      );
    }

    it('flag off (the local default): 26 DMs saved one after another — 1–20 processed, 21–26 flood', async () => {
      const stored = await storeBurst({ sameInstant: false });
      const saved = env.SCALED_SWEEPS_ENABLED;
      env.SCALED_SWEEPS_ENABLED = false;
      try {
        await expectFirstTwentyTaken(stored);
      } finally {
        env.SCALED_SWEEPS_ENABLED = saved;
      }
    });

    it('flag on: 26 DMs of one delivery saved in the same instant — 1–20 processed, 21–26 flood', async () => {
      const stored = await storeBurst({ sameInstant: true });
      await expectFirstTwentyTaken(stored);
    });
  });

  it('a stop word opts her out and starts nothing', async () => {
    await liveAutomation({
      trigger_type: 'dm',
      keywords: ['stop'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const stored = await storeDirectMessage(' STOP ');

    await runJob();

    expect((await readTestInstagramWebhookEvent(stored.id))?.status).toBe('processed');
    const [contact] = await readAccountContactRows({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    expect(contact?.opted_out_at).not.toBeNull();
    expect(await readRunRows(organization.id)).toEqual([]);
  });

  /** Sets an event's own time (Meta's), as the receive step stores it. */
  async function setOccurredAt(eventId: number, occurredAt: Date): Promise<void> {
    await operatorQuery`
      UPDATE app.instagram_webhook_events SET occurred_at = ${occurredAt} WHERE id = ${eventId}`;
  }

  it('out of order — her tap stored before the hello’s send result: the tap is kept on the run, the late result applies it once (P263), a repeat tap moves nothing', async () => {
    const automation = await liveAutomation({ keywords: ['link'] });
    await storeComment({ text: 'link', postId: nextInstagramObjectId() });
    await runJob('comments');
    const [running] = await readRunRows(organization.id);
    expect(running).toMatchObject({ status: 'running', current_step: 'comment_reply' });
    const tap = () => {
      const clickId = `m_${nextInstagramObjectId()}`;
      return storeEvent({
        eventKind: 'postback',
        eventKey: `postback:${clickId}`,
        payload: {
          sender: { id: SENDER },
          timestamp: Date.now(),
          postback: { mid: clickId, payload: `${automation.public_id}::${running?.public_id}` },
        },
      });
    };

    // The tap is taken in before the hello's result is saved: it is kept on the run (its
    // `hello_tapped` event) — the event is processed, the run does not move yet.
    const early = await tap();
    await expect(runJob('messages')).resolves.toMatchObject({
      processedEventCount: 1,
      failedEventCount: 0,
    });
    expect((await readTestInstagramWebhookEvent(early.id))?.status).toBe('processed');
    expect(await readRunRows(organization.id)).toMatchObject([
      { status: 'running', current_step: 'comment_reply', waiting_for: null },
    ]);
    expect(port.steps()).toEqual(['hello']);

    // A second early tap keeps nothing more.
    const second = await tap();
    await runJob('messages');
    expect((await readTestInstagramWebhookEvent(second.id))?.status).toBe('processed');
    expect(port.steps()).toEqual(['hello']);

    // The late result: the run takes the kept tap — on to its first message once, never waiting.
    await reportSent('hello');
    expect(port.steps()).toEqual(['hello', 'messages#1']);
    const [continued] = await readRunRows(organization.id);
    expect(continued).toMatchObject({ status: 'running', current_step: 'messages' });
    expect(continued?.waiting_for).toBeNull();

    // A tap after that moves nothing: still one run, one first message.
    const late = await tap();
    await runJob('messages');
    expect((await readTestInstagramWebhookEvent(late.id))?.status).toBe('processed');
    expect(port.steps()).toEqual(['hello', 'messages#1']);
    expect(await readRunRows(organization.id)).toHaveLength(1);
    const taps = await operatorQuery<Array<{ event_type: string }>>`
      SELECT event_type FROM app.automation_run_events
      WHERE organization_id = ${organization.id} AND event_type = 'hello_tapped'`;
    expect(taps).toHaveLength(1);
  });

  it('out of order — her “I’m following” tap stored before the follow ask’s send result: kept, the late result sends the check once, never waiting (fix-loose-ends R5, P264)', async () => {
    const automation = await liveAutomation({
      keywords: ['link'],
      is_follow_required: true,
      follow_request_message: {
        text: 'Follow us first',
        following_button_title: "I'm following",
        profile_button_title: 'Profile',
      },
    });
    await storeComment({ text: 'link', postId: nextInstagramObjectId() });
    await runJob('comments');
    const [running] = await readRunRows(organization.id);
    const tap = () => {
      const clickId = `m_${nextInstagramObjectId()}`;
      return storeEvent({
        eventKind: 'postback',
        eventKey: `postback:${clickId}`,
        payload: {
          sender: { id: SENDER },
          timestamp: Date.now(),
          postback: { mid: clickId, payload: `${automation.public_id}::${running?.public_id}` },
        },
      });
    };
    await reportSent('hello');
    await tap();
    await runJob('messages');
    expect(port.steps().at(-1)).toBe('follow_check');
    await reportMessageResult({
      service: engine,
      scope: { organizationPublicId: organization.public_id, source: 'job' } as never,
      organizationId: organization.id,
      message: port.last('follow_check'),
      result: 'sent',
      reason: 'not_following',
    });
    expect(port.steps().at(-1)).toBe('follow');

    // Her tap is taken in before the ask's result: processed and kept, the run does not move yet.
    const early = await tap();
    await expect(runJob('messages')).resolves.toMatchObject({
      processedEventCount: 1,
      failedEventCount: 0,
    });
    expect((await readTestInstagramWebhookEvent(early.id))?.status).toBe('processed');
    expect(await readRunRows(organization.id)).toMatchObject([
      { status: 'running', current_step: 'follow_check', waiting_for: null },
    ]);
    expect(port.steps().at(-1)).toBe('follow');

    // The late result: the check goes at once — the run never waits for a tap she already gave.
    await reportSent('follow');
    expect(port.steps().filter((step) => step === 'follow_check')).toHaveLength(2);
    expect((await readRunRows(organization.id))[0]?.waiting_for).toBeNull();
    const taps = await operatorQuery<Array<{ event_type: string }>>`
      SELECT event_type FROM app.automation_run_events
      WHERE organization_id = ${organization.id} AND event_type = 'follow_tapped'`;
    expect(taps).toHaveLength(1);
  });

  it('out of order — her DM’s edit taken in before the DM itself: the edit only reaches the team inbox (nothing held yet) and never runs; the DM runs once (R11)', async () => {
    await liveAutomation({
      trigger_type: 'dm',
      keywords: ['catalog'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const messageId = `m_${nextInstagramObjectId()}`;
    // Meta delivers the edit first (its text holds the keyword too); since R11 the receive step
    // stores an edit `received` for the team inbox — it never reaches contacts or the run engine.
    const edit = await storeEvent({
      eventKind: 'edit',
      eventKey: `edit:${messageId}`,
      receivedAt: new Date(Date.now() - 1_000),
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        message_edit: { mid: messageId, text: 'catalog please', num_edit: 1 },
      },
    });
    const message = await storeDirectMessage('catalog', messageId);

    await expect(runJob()).resolves.toMatchObject({ processedEventCount: 2, skippedEventCount: 0 });

    expect((await readTestInstagramWebhookEvent(edit.id))?.status).toBe('processed');
    expect((await readTestInstagramWebhookEvent(message.id))?.status).toBe('processed');
    expect(await readRunRows(organization.id)).toHaveLength(1);
    expect(port.steps()).toEqual(['messages#1']);
    // A second job finds nothing left to claim: still one run.
    await expect(runJob()).resolves.toMatchObject({ processedEventCount: 0 });
    expect(await readRunRows(organization.id)).toHaveLength(1);
  });

  it('out of order — her older comment taken in after her newer one on the same post: one run, the older one `ignored` · `once_per_post`, her last comment time never moves back', async () => {
    const automation = await liveAutomation({ keywords: ['link'] });
    const postId = nextInstagramObjectId();
    const newerAt = new Date(Date.now() - 60_000);
    const olderAt = new Date(Date.now() - 5 * 60_000);
    const newer = await storeComment({ text: 'link now', postId });
    await setOccurredAt(newer.id, newerAt);
    await runJob('comments');
    const older = await storeComment({ text: 'link before', postId });
    await setOccurredAt(older.id, olderAt);

    await expect(runJob('comments')).resolves.toMatchObject({
      processedEventCount: 1,
      failedEventCount: 0,
    });

    expect((await readTestInstagramWebhookEvent(older.id))?.status).toBe('processed');
    const runs = await readRunRows(organization.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      automation_id: automation.id,
      trigger_occurred_at: newerAt,
      status: 'running',
    });
    expect(
      (await readCommentLogRows(organization.id)).map((log) => [
        log.comment_text,
        log.overall_status,
        log.ignored_reason,
      ]),
    ).toEqual([
      ['link now', 'started', null],
      ['link before', 'ignored', 'once_per_post'],
    ]);
    expect(port.steps()).toEqual(['hello']);
    const [activity] = await operatorQuery<Array<{ last_comment_at: Date }>>`
      SELECT last_comment_at FROM app.contact_activities WHERE organization_id = ${organization.id}`;
    expect(activity?.last_comment_at).toEqual(newerAt);
  });

  it('her DM and her comment taken in by two jobs at once never deadlock and lose nothing (WH26, AC-16.8)', async () => {
    await liveAutomation({ keywords: ['link'] });
    await liveAutomation({
      trigger_type: 'dm',
      keywords: ['catalog'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
    const comments = await Promise.all(
      [0, 1, 2].map(() => storeComment({ text: 'link', postId: nextInstagramObjectId() })),
    );
    const messages = await Promise.all([0, 1, 2].map(() => storeDirectMessage('catalog')));

    const results = await Promise.all([runJob('comments'), runJob('messages')]);

    expect(results.map((result) => result.failedEventCount)).toEqual([0, 0]);
    for (const event of [...comments, ...messages]) {
      expect((await readTestInstagramWebhookEvent(event.id))?.status).toBe('processed');
    }
    const contacts = await readAccountContactRows({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    expect(contacts).toHaveLength(1);
    const runs = await readRunRows(organization.id);
    const openRunsPerAutomation = new Map<number, number>();
    for (const run of runs.filter((row) => ['running', 'waiting'].includes(row.status))) {
      openRunsPerAutomation.set(
        run.automation_id,
        (openRunsPerAutomation.get(run.automation_id) ?? 0) + 1,
      );
    }
    expect([...openRunsPerAutomation.values()].every((count) => count === 1)).toBe(true);
  });
});
