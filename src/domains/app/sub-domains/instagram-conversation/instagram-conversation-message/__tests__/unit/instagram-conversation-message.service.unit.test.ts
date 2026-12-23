import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import {
  resetShutdownBudgetForTests,
  startShutdownBudget,
} from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { serverDate } from '@/shared/utils/infrastructure/server-clock.util.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type { InstagramConversationViewRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
  teamReplyChange,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';

/** The repositories the service builds with `new`, and the untested-Meta-feature list. */
const mocks = vi.hoisted(() => ({
  conversations: {
    findViewByPublicId: vi.fn(),
    findActiveMembershipIdOfUser: vi.fn(),
    lockById: vi.fn(),
    findActiveMembershipId: vi.fn(),
    update: vi.fn(),
  },
  messages: {
    list: vi.fn(),
    insert: vi.fn(),
    finishTeamReply: vi.fn(),
    deleteUnsentTeamReply: vi.fn(),
    removeEchoCopies: vi.fn(),
    findNewest: vi.fn(),
    claimFailedTeamReply: vi.fn(),
    findViewByPublicId: vi.fn(),
    findTapNames: vi.fn(),
    findContactReactions: vi.fn(),
  },
  savedReplies: {
    findByPublicId: vi.fn(),
    recordUse: vi.fn(),
  },
  untested: { features: ['mark_seen'] as string[] },
  /** A result group forced onto the real reading, for a group no Meta code maps to today. */
  classifier: { group: null as string | null },
  /** The Redis of the reply lock: the keys held now, behind `SET NX` and the compare-and-del. */
  lockRedis: { held: new Map<string, string>(), set: vi.fn(), eval: vi.fn() },
}));

vi.mock('@/infrastructure/cache/redis.client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  redisConnection: mocks.lockRedis,
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    InstagramConversationRepository: class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: the shared mock stands in for every instance.
        return mocks.conversations;
      }
    },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    InstagramConversationMessageRepository: class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: the shared mock stands in for every instance.
        return mocks.messages;
      }
    },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/saved-reply/saved-reply.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    SavedReplyRepository: class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: the shared mock stands in for every instance.
        return mocks.savedReplies;
      }
    },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js')
      >();
    return {
      ...actual,
      // The real table reads every error; one test forces `account_not_shared`, which the token
      // check sets and no Meta send code maps to today.
      classifyInstagramSendError: (
        input: Parameters<typeof actual.classifyInstagramSendError>[0],
      ) => {
        const reading = actual.classifyInstagramSendError(input);
        return mocks.classifier.group === null
          ? reading
          : { ...reading, group: mocks.classifier.group as typeof reading.group };
      },
    };
  },
);

vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      get APP_UNTESTED_META_FEATURES() {
        return mocks.untested.features;
      },
    };
  },
);

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const CONVERSATION_PUBLIC_ID = 'igcv_a1b2c3d4e5f6g7h8i9j0k';
const MESSAGE_PUBLIC_ID = 'igcm_a1b2c3d4e5f6g7h8i9j0k';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };

/** Her conversation as the repository reads it; her last DM `minutesAgo` ago (the window's start). */
function conversationRow(
  overrides: Partial<InstagramConversationViewRow> & { minutesAgo?: number } = {},
): InstagramConversationViewRow {
  const { minutesAgo = 10, ...rest } = overrides;
  return {
    id: 31,
    public_id: CONVERSATION_PUBLIC_ID,
    organization_id: 7,
    channel_account_id: 5,
    contact_id: 41,
    state: 'waiting_on_us',
    taken_by: null,
    taken_by_membership_id: null,
    taken_at: null,
    last_team_message_at: null,
    snoozed_until: null,
    unread_count: 1,
    last_read_at: null,
    last_message_at: new Date(Date.now() - minutesAgo * 60_000),
    last_message_sender_type: 'contact',
    last_message_preview: 'Hello',
    first_response_at: null,
    last_response_at: null,
    meta_conversation_id: null,
    created_at: new Date('2026-11-27T09:00:00.000Z'),
    updated_at: new Date('2026-11-27T09:00:00.000Z'),
    contact_public_id: 'con_a1b2c3d4e5f6g7h8i9j0k',
    contact_username: 'riya',
    contact_full_name: 'Riya Shah',
    contact_profile_picture_url: null,
    channel_account_public_id: 'cha_a1b2c3d4e5f6g7h8i9j0k',
    taken_by_membership_public_id: null,
    last_direct_message_received_at: new Date(Date.now() - minutesAgo * 60_000),
    last_message_kind: 'text',
    contact_instagram_user_id: '17841400000000001',
    ...rest,
  } as InstagramConversationViewRow;
}

/** One message view row as the repository reads it. */
function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 51,
    public_id: MESSAGE_PUBLIC_ID,
    organization_id: 7,
    instagram_conversation_id: 31,
    channel_account_id: 5,
    contact_id: 41,
    sender_type: 'team_member',
    kind: 'text',
    text: 'On its way',
    attachments: [],
    sent_content: null,
    tap_payload: null,
    reply_to_meta_message_id: null,
    reaction: null,
    meta_message_id: 'm_meta_1',
    automation_id: null,
    automation_run_id: null,
    broadcast_id: null,
    instagram_outgoing_message_id: null,
    sent_by_membership_id: 61,
    send_status: 'sent',
    failure_reason: null,
    is_edited: false,
    edited_at: null,
    is_unsent: false,
    seen_at: null,
    sent_at: new Date('2026-11-28T09:00:00.000Z'),
    created_at: new Date('2026-11-28T09:00:00.000Z'),
    automation_public_id: null,
    automation_name: null,
    broadcast_public_id: null,
    broadcast_name: null,
    sent_by_membership_public_id: 'mem_a1b2c3d4e5f6g7h8i9j0k',
    sent_by_first_name: 'Ada',
    sent_by_last_name: null,
    reply_to_public_id: null,
    ...overrides,
  };
}

/** The account's send access: sendable with a token. */
const access = {
  channelAccount: { organizationId: 7, channelAccountId: 5 },
  channelAccountPublicId: 'cha_a1b2c3d4e5f6g7h8i9j0k',
  channelConnection: { organizationId: 7, channelConnectionId: 3 },
  channelConnectionPublicId: 'chc_a1b2c3d4e5f6g7h8i9j0k',
  clientBusinessId: null,
  instagramUserId: '17841400000000099',
  encryptedAccessToken: 'encrypted-token',
  isSendable: true,
};

/** The team reply's parsed body. */
function replyInput(overrides: Record<string, unknown> = {}) {
  return {
    text: 'On its way',
    uploadPublicId: undefined,
    replyToMessagePublicId: undefined,
    savedReplyPublicId: undefined,
    ...overrides,
  };
}

/**
 * The team inbox's message service decisions (feat-instagram-inbox routes-final § 2.B, ROUTE row
 * R8, I-D9, I-D10) with every repository, the send access and Meta mocked: the team reply's guards
 * (the window, the account's stops, Meta's usage), its direct send and saved result, the saved-reply
 * use, one reply at a time per conversation (bug 12), the thread list, reactions and typing inside
 * the window, and mark seen behind its setting and Meta's test.
 */
describe('InstagramConversationMessageService', () => {
  let dependencies: {
    organizationService: {
      requireOrganizationByPublicId: ReturnType<typeof vi.fn>;
      resolveUserNamesByInternalIds: ReturnType<typeof vi.fn>;
    };
    sendAccessService: {
      readSendAccess: ReturnType<typeof vi.fn>;
      readSendPace: ReturnType<typeof vi.fn>;
      buildUsageRecorder: ReturnType<typeof vi.fn>;
    };
    laneService: { readActiveStop: ReturnType<typeof vi.fn> };
    breakPort: {
      markConnectionBroken: ReturnType<typeof vi.fn>;
      markAccountBroken: ReturnType<typeof vi.fn>;
    };
    attachmentService: { findOrUploadAttachment: ReturnType<typeof vi.fn> };
    filePort: { findUsableMessageFile: ReturnType<typeof vi.fn> };
    settingsService: { findSettings: ReturnType<typeof vi.fn> };
    metaClient: {
      sendMessage: ReturnType<typeof vi.fn>;
      sendSenderAction: ReturnType<typeof vi.fn>;
      sendReaction: ReturnType<typeof vi.fn>;
    };
  };

  function service() {
    return new InstagramConversationMessageService(
      dependencies as unknown as InstagramConversationMessageServiceDependencies,
    );
  }

  beforeEach(() => {
    mocks.untested.features = ['mark_seen'];
    mocks.classifier.group = null;
    for (const group of [mocks.conversations, mocks.messages, mocks.savedReplies]) {
      for (const fn of Object.values(group)) fn.mockReset();
    }
    const { lockRedis } = mocks;
    lockRedis.held.clear();
    lockRedis.set.mockReset().mockImplementation(async (key: string, nonce: string) => {
      if (lockRedis.held.has(key)) return null;
      lockRedis.held.set(key, nonce);
      return 'OK';
    });
    lockRedis.eval
      .mockReset()
      .mockImplementation(async (_script: string, _keyCount: number, key: string, nonce: string) =>
        lockRedis.held.get(key) === nonce && lockRedis.held.delete(key) ? 1 : 0,
      );
    mocks.conversations.findViewByPublicId.mockResolvedValue(conversationRow());
    mocks.conversations.findActiveMembershipIdOfUser.mockResolvedValue(61);
    mocks.conversations.findActiveMembershipId.mockResolvedValue(61);
    mocks.conversations.update.mockResolvedValue(true);
    mocks.conversations.lockById.mockResolvedValue(conversationRow());
    mocks.messages.insert.mockResolvedValue({ id: 51, public_id: MESSAGE_PUBLIC_ID });
    mocks.messages.finishTeamReply.mockResolvedValue(true);
    mocks.messages.deleteUnsentTeamReply.mockResolvedValue(true);
    mocks.messages.removeEchoCopies.mockResolvedValue([]);
    mocks.messages.findNewest.mockResolvedValue(null);
    mocks.messages.findViewByPublicId.mockResolvedValue(messageRow());
    mocks.messages.findTapNames.mockResolvedValue({
      automations: new Map(),
      broadcasts: new Map(),
    });
    mocks.messages.findContactReactions.mockResolvedValue(new Map());
    dependencies = {
      organizationService: {
        requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: 'TEAM' })),
        resolveUserNamesByInternalIds: vi.fn(async () => new Map()),
      },
      sendAccessService: {
        readSendAccess: vi.fn(async () => access),
        readSendPace: vi.fn(async () => ({ pace: 'go', waitUntil: null })),
        buildUsageRecorder: vi.fn(() => vi.fn()),
      },
      laneService: { readActiveStop: vi.fn(async () => null) },
      breakPort: { markConnectionBroken: vi.fn(), markAccountBroken: vi.fn() },
      attachmentService: { findOrUploadAttachment: vi.fn() },
      filePort: { findUsableMessageFile: vi.fn() },
      settingsService: {
        findSettings: vi.fn(async () => ({ is_mark_seen_on_open_enabled: true })),
      },
      metaClient: {
        sendMessage: vi.fn(async () => ({ messageId: 'm_meta_1' })),
        sendSenderAction: vi.fn(async () => undefined),
        sendReaction: vi.fn(async () => undefined),
      },
    };
  });

  describe('sendTeamReply (route 165)', () => {
    function sendReply(input = replyInput()) {
      return service().sendTeamReply({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input,
      });
    }

    it('sends directly, saves it sending first, then sent with Meta’s id, and takes a free conversation', async () => {
      const answer = await sendReply();

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: { id: '17841400000000001' },
          message: { text: 'On its way' },
        }),
      );
      expect(mocks.messages.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          sender_type: 'team_member',
          send_status: 'sending',
          sent_by_membership_id: 61,
          text: 'On its way',
        }),
      );
      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({
          sendStatus: 'sent',
          metaMessageId: 'm_meta_1',
          failureReason: null,
        }),
      );
      expect(mocks.conversations.update).toHaveBeenCalledWith(
        expect.objectContaining({
          change: expect.objectContaining({
            state: 'waiting_on_contact',
            taken_by: 'team_member',
            taken_by_membership_id: 61,
          }),
        }),
      );
      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID, send_status: 'sent' });
    });

    it('changes the conversation only once Instagram took the reply, in the commit that settles it sent (bug #42)', async () => {
      await sendReply();

      const [sendOrder] = dependencies.metaClient.sendMessage.mock.invocationCallOrder;
      const [finishOrder] = mocks.messages.finishTeamReply.mock.invocationCallOrder;
      const [updateOrder] = mocks.conversations.update.mock.invocationCallOrder;
      expect(sendOrder).toBeLessThan(finishOrder!);
      expect(finishOrder).toBeLessThan(updateOrder!);
      // The settlement locks the conversation before it settles the message (the echo's order).
      const lockOrders = mocks.conversations.findViewByPublicId.mock.calls.flatMap(
        ([input], index) =>
          (input as { lock?: boolean }).lock === true
            ? [mocks.conversations.findViewByPublicId.mock.invocationCallOrder[index]!]
            : [],
      );
      expect(lockOrders).toHaveLength(2);
      expect(lockOrders[1]).toBeGreaterThan(sendOrder!);
      expect(lockOrders[1]).toBeLessThan(finishOrder!);
    });

    it('leaves the conversation as it was when her echo settled the reply first (no second change)', async () => {
      const dayCounts = vi.fn(async () => undefined);
      (dependencies as unknown as { dayCounts: typeof dayCounts }).dayCounts = dayCounts;
      mocks.messages.finishTeamReply.mockResolvedValue(false);

      await sendReply();

      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({ sendStatus: 'sent' }),
      );
      expect(mocks.conversations.update).not.toHaveBeenCalled();
      expect(dayCounts).not.toHaveBeenCalled();
    });

    describe('hand-over (feat-launch-ui-api-gaps D9, 7-D2, 7-D3)', () => {
      /** The reply sent with a recording hand-over port. */
      async function sendWithHandOver() {
        const handOverPort = vi.fn(async () => 1);
        await new InstagramConversationMessageService({
          ...dependencies,
          handOverPort,
        } as unknown as InstagramConversationMessageServiceDependencies).sendTeamReply({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          input: replyInput(),
        });
        return handOverPort;
      }

      it('on (no settings row counts as on): stops her open runs once Instagram took the reply, before the settlement’s conversation lock, and takes it (fix-inbox-truth-and-handover IH1)', async () => {
        dependencies.settingsService.findSettings.mockResolvedValue(null);

        const handOverPort = await sendWithHandOver();

        expect(dependencies.settingsService.findSettings).toHaveBeenCalledWith({
          scope,
          channelAccount: { organizationId: 7, channelAccountId: 5 },
        });
        expect(handOverPort).toHaveBeenCalledWith({
          databaseHandle: {},
          organizationId: 7,
          contactId: 41,
        });
        expect(handOverPort).toHaveBeenCalledTimes(1);
        const [stopOrder] = handOverPort.mock.invocationCallOrder;
        const [sendOrder] = dependencies.metaClient.sendMessage.mock.invocationCallOrder;
        expect(stopOrder).toBeGreaterThan(sendOrder!);
        // The save locks it first, the settlement last: the stop comes before the last lock.
        const lockOrders = mocks.conversations.findViewByPublicId.mock.calls.flatMap(
          ([input], index) =>
            (input as { lock?: boolean }).lock === true
              ? [mocks.conversations.findViewByPublicId.mock.invocationCallOrder[index]!]
              : [],
        );
        expect(lockOrders).toHaveLength(2);
        expect(stopOrder).toBeLessThan(lockOrders[1]!);
        expect(mocks.conversations.update).toHaveBeenCalledWith(
          expect.objectContaining({
            change: expect.objectContaining({
              taken_by: 'team_member',
              taken_by_membership_id: 61,
            }),
          }),
        );
      });

      it('a stop that fails never costs the reply its ids: settled `sent` without it, then stopped on its own', async () => {
        const handOverPort = vi
          .fn()
          .mockRejectedValueOnce(new Error('lock timeout'))
          .mockRejectedValueOnce(new Error('lock timeout'))
          .mockResolvedValue(1);
        const answer = await new InstagramConversationMessageService({
          ...dependencies,
          handOverPort,
        } as unknown as InstagramConversationMessageServiceDependencies).sendTeamReply({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          input: replyInput(),
        });

        expect(answer).toMatchObject({ send_status: 'sent' });
        expect(mocks.messages.finishTeamReply).toHaveBeenCalledTimes(1);
        expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
          expect.objectContaining({ sendStatus: 'sent', metaMessageId: 'm_meta_1' }),
        );
        expect(handOverPort).toHaveBeenCalledTimes(3);
      });

      it('off: records the reply and waiting on her, but takes nothing and stops no run', async () => {
        dependencies.settingsService.findSettings.mockResolvedValue({
          is_hand_over_enabled: false,
        });

        const handOverPort = await sendWithHandOver();

        expect(handOverPort).not.toHaveBeenCalled();
        const [updateInput] = mocks.conversations.update.mock.calls[0] ?? [];
        const change = (updateInput as { change: Record<string, unknown> }).change;
        expect(change).toMatchObject({ state: 'waiting_on_contact' });
        expect(change).not.toHaveProperty('taken_by');
        expect(change).not.toHaveProperty('taken_by_membership_id');
        expect(dependencies.metaClient.sendMessage).toHaveBeenCalled();
        // No take, so the member is not re-read.
        expect(mocks.conversations.findActiveMembershipId).not.toHaveBeenCalled();
      });

      it('takes nothing for a member removed before the reply settled — re-read FOR SHARE in the settling commit; the rest of the change stays (fix-lane-nine-edge-cases C5, #58)', async () => {
        mocks.conversations.findActiveMembershipId.mockResolvedValue(null);

        await sendWithHandOver();

        expect(mocks.conversations.findActiveMembershipId).toHaveBeenCalledWith({
          organizationId: 7,
          membership: { id: 61 },
          isShareLocked: true,
        });
        const [finishOrder] = mocks.messages.finishTeamReply.mock.invocationCallOrder;
        const [lookupOrder] = mocks.conversations.findActiveMembershipId.mock.invocationCallOrder;
        expect(finishOrder).toBeLessThan(lookupOrder!);
        const [updateInput] = mocks.conversations.update.mock.calls[0] ?? [];
        const change = (updateInput as { change: Record<string, unknown> }).change;
        expect(change).toMatchObject({ state: 'waiting_on_contact' });
        expect(change).not.toHaveProperty('taken_by');
        expect(change).not.toHaveProperty('taken_by_membership_id');
      });

      it('re-reads no member for a conversation someone already holds (C5)', async () => {
        mocks.conversations.findViewByPublicId.mockResolvedValue(
          conversationRow({ taken_by: 'team_member', taken_by_membership_id: 62 }),
        );

        await sendWithHandOver();

        expect(mocks.conversations.findActiveMembershipId).not.toHaveBeenCalled();
        expect(mocks.conversations.update).toHaveBeenCalledWith(
          expect.objectContaining({
            change: expect.not.objectContaining({ taken_by_membership_id: 61 }),
          }),
        );
      });
    });

    it('answers 409 instagram_conversation_window_closed with window_ends_at outside the 24-hour window and saves nothing', async () => {
      const lastReceivedAt = new Date(Date.now() - CONTACT_CHAT_WINDOW_MS - 60_000);
      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ last_direct_message_received_at: lastReceivedAt }),
      );

      await expect(sendReply()).rejects.toMatchObject({
        statusCode: 409,
        reason: 'instagram_conversation_window_closed',
        fields: {
          window_ends_at: new Date(lastReceivedAt.getTime() + CONTACT_CHAT_WINDOW_MS).toISOString(),
        },
      });
      expect(mocks.messages.insert).not.toHaveBeenCalled();
      expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
    });

    it.each(['login_expired', 'access_off', 'account_not_shared'])(
      'answers 409 instagram_account_sending_stopped for the account’s %s stop',
      async (stopReason) => {
        dependencies.laneService.readActiveStop.mockResolvedValue({ reason: stopReason });

        await expect(sendReply()).rejects.toMatchObject({
          statusCode: 409,
          reason: 'instagram_account_sending_stopped',
          fields: { stop_reason: stopReason },
        });
        expect(mocks.messages.insert).not.toHaveBeenCalled();
      },
    );

    it('answers 409 login_expired when the account is not sendable', async () => {
      dependencies.sendAccessService.readSendAccess.mockResolvedValue({
        ...access,
        isSendable: false,
      });

      await expect(sendReply()).rejects.toMatchObject({
        reason: 'instagram_account_sending_stopped',
        fields: { stop_reason: 'login_expired' },
      });
    });

    it('answers 429 meta_usage_wait with a Retry-After while Meta’s usage is at the wait percent', async () => {
      dependencies.sendAccessService.readSendPace.mockResolvedValue({
        pace: 'wait',
        waitUntil: new Date(Date.now() + 90_000),
      });

      const refusal = sendReply();

      await expect(refusal).rejects.toMatchObject({ statusCode: 429, reason: 'meta_usage_wait' });
      const error = (await refusal.catch((caught: unknown) => caught)) as {
        retryAfterSeconds: number;
      };
      expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(89);
      expect(mocks.messages.insert).not.toHaveBeenCalled();
    });

    describe('a send that did not reach her (bugs #34, #42)', () => {
      let dayCounts: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        dayCounts = vi.fn(async () => undefined);
        (dependencies as unknown as { dayCounts: typeof dayCounts }).dayCounts = dayCounts;
        mocks.savedReplies.findByPublicId.mockResolvedValue({ id: 4, text: 'Thanks!' });
      });

      /** The conversation, the response count and the saved reply's use all untouched. */
      function expectNothingChanged() {
        expect(mocks.conversations.update).not.toHaveBeenCalled();
        expect(dayCounts).not.toHaveBeenCalled();
        // Only the first unit's lock: a reply Instagram did not take settles without one.
        expect(
          mocks.conversations.findViewByPublicId.mock.calls.filter(
            ([input]) => (input as { lock?: boolean }).lock === true,
          ),
        ).toHaveLength(2);
      }

      it('answers 503 instagram_unavailable when Meta is down and removes the reply, so the resend its freed key allows is the one copy', async () => {
        dependencies.metaClient.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));

        await expect(
          sendReply(replyInput({ savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' })),
        ).rejects.toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });

        expect(mocks.messages.deleteUnsentTeamReply).toHaveBeenCalledWith({
          organizationId: 7,
          messageId: 51,
          sentAt: expect.any(Date),
        });
        expect(mocks.messages.finishTeamReply).not.toHaveBeenCalled();
        expect(mocks.savedReplies.recordUse).not.toHaveBeenCalled();
        expectNothingChanged();
      });

      it('still answers the 503 when the removal fails twice (logged; the upkeep settles the row worker_lost)', async () => {
        dependencies.metaClient.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));
        mocks.messages.deleteUnsentTeamReply.mockRejectedValue(new Error('connection reset'));

        await expect(sendReply()).rejects.toMatchObject({ statusCode: 503 });
        expect(mocks.messages.deleteUnsentTeamReply).toHaveBeenCalledTimes(2);
      });

      it('removes the reply on a stop Meta answered (409 login_expired)', async () => {
        dependencies.metaClient.sendMessage.mockRejectedValue(
          new MetaGraphApiError({
            errorClass: 'auth',
            category: 'http_4xx',
            httpStatus: 401,
            details: { code: 190, subcode: null, type: 'OAuthException', fbtraceId: null },
            fallbackMessage: 'Error validating access token',
          }),
        );

        await expect(sendReply()).rejects.toMatchObject({
          statusCode: 409,
          reason: 'instagram_account_sending_stopped',
        });
        expect(mocks.messages.deleteUnsentTeamReply).toHaveBeenCalledTimes(1);
        expectNothingChanged();
      });

      it('still answers the 409 when marking the connection broken fails (best effort, logged)', async () => {
        dependencies.metaClient.sendMessage.mockRejectedValue(
          new MetaGraphApiError({
            errorClass: 'auth',
            category: 'http_4xx',
            httpStatus: 401,
            details: { code: 190, subcode: null, type: 'OAuthException', fbtraceId: null },
            fallbackMessage: 'Error validating access token',
          }),
        );
        dependencies.breakPort.markConnectionBroken.mockRejectedValue(
          new Error('connection reset'),
        );

        await expect(sendReply()).rejects.toMatchObject({
          statusCode: 409,
          reason: 'instagram_account_sending_stopped',
        });
        expect(dependencies.breakPort.markConnectionBroken).toHaveBeenCalledTimes(1);
        expect(mocks.messages.deleteUnsentTeamReply).toHaveBeenCalledTimes(1);
      });

      it('removes the reply and breaks the account on a stop for the account (409 account_not_shared)', async () => {
        mocks.classifier.group = 'account_not_shared';
        dependencies.metaClient.sendMessage.mockRejectedValue(
          new MetaGraphApiError({
            errorClass: 'refused',
            category: 'http_4xx',
            httpStatus: 403,
            details: { code: 10, subcode: null, type: 'OAuthException', fbtraceId: null },
            fallbackMessage: 'The account is no longer shared with the app',
          }),
        );

        await expect(sendReply()).rejects.toMatchObject({
          statusCode: 409,
          reason: 'instagram_account_sending_stopped',
        });
        expect(dependencies.breakPort.markAccountBroken).toHaveBeenCalledWith(
          expect.objectContaining({ stopReason: 'account_not_shared' }),
        );
        expect(mocks.messages.deleteUnsentTeamReply).toHaveBeenCalledTimes(1);
        expectNothingChanged();
      });

      it('answers Meta’s refusal of the reply (her window closed) as a 200 failed reply and changes nothing else', async () => {
        dependencies.metaClient.sendMessage.mockRejectedValue(
          new MetaGraphApiError({
            errorClass: 'refused',
            category: 'http_4xx',
            httpStatus: 400,
            details: { code: 10, subcode: 2_018_278, type: 'OAuthException', fbtraceId: null },
            fallbackMessage: 'This message is sent outside of allowed window.',
          }),
        );
        mocks.messages.findViewByPublicId.mockResolvedValue(
          messageRow({
            send_status: 'failed',
            failure_reason: 'window_closed',
            meta_message_id: null,
          }),
        );

        const answer = await sendReply(
          replyInput({ savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' }),
        );

        expect(answer).toMatchObject({ send_status: 'failed', failure_reason: 'window_closed' });
        expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
          expect.objectContaining({ sendStatus: 'failed', failureReason: 'window_closed' }),
        );
        expect(mocks.messages.deleteUnsentTeamReply).not.toHaveBeenCalled();
        // The kept reply counts its saved reply's use, once.
        expect(mocks.savedReplies.recordUse).toHaveBeenCalledTimes(1);
        expectNothingChanged();
      });

      it('keeps a maybe-delivered reply failed no_answer as a 200 (never removed, never resent) and changes nothing else', async () => {
        dependencies.metaClient.sendMessage.mockRejectedValue(
          new MetaGraphApiError({
            errorClass: 'outage',
            category: 'timeout',
            fallbackMessage: 'Meta did not answer in time',
          }),
        );

        await sendReply();

        expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
          expect.objectContaining({ sendStatus: 'failed', failureReason: 'no_answer' }),
        );
        expect(mocks.messages.deleteUnsentTeamReply).not.toHaveBeenCalled();
        expectNothingChanged();
      });
    });

    it('answers a file + text reply whose file went and whose text did not as sent text_not_sent — never a 503 that would let a retry send the file twice', async () => {
      dependencies.filePort.findUsableMessageFile.mockResolvedValue({ content_type: 'image/png' });
      dependencies.attachmentService.findOrUploadAttachment.mockResolvedValue({
        status: 'ready',
        attachmentId: 'att_1',
      });
      dependencies.metaClient.sendMessage
        .mockResolvedValueOnce({ messageId: 'm_file' })
        .mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

      const answer = await sendReply(replyInput({ uploadPublicId: 'upl_a1b2c3d4e5f6g7h8i9j0k' }));

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledTimes(2);
      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({
          sendStatus: 'sent',
          metaMessageId: 'm_file',
          failureReason: 'text_not_sent',
        }),
      );
      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID });
    });

    it('never answers an error once Meta took the reply: a failing save is tried twice, twice again without the hand-over’s stop, then the reply is answered from memory', async () => {
      mocks.messages.insert.mockResolvedValue(
        messageRow({ id: 51, public_id: MESSAGE_PUBLIC_ID, send_status: 'sending' }),
      );
      mocks.messages.finishTeamReply.mockRejectedValue(new Error('connection reset'));

      const answer = await sendReply();

      expect(mocks.messages.finishTeamReply).toHaveBeenCalledTimes(4);
      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID, send_status: 'sent' });
    });

    it('counts one response for a reply answering her, and none for a second reply after ours (AN1, WC-4)', async () => {
      const dayCounts = vi.fn(async () => undefined);
      (dependencies as unknown as { dayCounts: typeof dayCounts }).dayCounts = dayCounts;
      await sendReply();
      expect(dayCounts).toHaveBeenCalledTimes(1);
      expect(dayCounts).toHaveBeenCalledWith(
        expect.objectContaining({
          contactId: 41,
          counts: expect.objectContaining({ responses: 1 }),
        }),
      );
      // The first reply made the team the last sender: the next reply answers no one.
      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ last_message_sender_type: 'team_member' }),
      );
      await sendReply(replyInput());
      expect(dayCounts).toHaveBeenCalledTimes(1);
    });

    it('counts no response for a reply settled after a newer message of hers: that message still waits (bug #42)', async () => {
      const dayCounts = vi.fn(async () => undefined);
      (dependencies as unknown as { dayCounts: typeof dayCounts }).dayCounts = dayCounts;
      // Her next DM lands while the reply is on its way: the settlement's locked read sees it.
      mocks.messages.insert.mockImplementationOnce(async () => {
        mocks.conversations.findViewByPublicId.mockResolvedValue(
          conversationRow({ minutesAgo: -1, last_message_preview: 'One more thing' }),
        );
        return { id: 51, public_id: MESSAGE_PUBLIC_ID };
      });

      const answer = await sendReply();

      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID, send_status: 'sent' });
      expect(dayCounts).not.toHaveBeenCalled();
    });

    it('answers 403 membership_required for a caller without a membership (an API key)', async () => {
      await expect(
        service().sendTeamReply({
          caller: { scope, userPublicId: null },
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          input: replyInput(),
        }),
      ).rejects.toMatchObject({ statusCode: 403, reason: 'membership_required' });
    });

    it('fills a saved reply’s placeholders and counts its use in the reply’s commit', async () => {
      mocks.savedReplies.findByPublicId.mockResolvedValue({
        id: 4,
        text: 'Hi {first_name}, thanks!',
      });

      await sendReply(
        replyInput({ text: undefined, savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' }),
      );

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ message: { text: 'Hi Riya, thanks!' } }),
      );
      expect(mocks.savedReplies.recordUse).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, savedReplyId: 4 }),
      );
    });

    it('answers 400 "write a message first" on text for a saved reply whose text shows nothing, and sends nothing (bug #40)', async () => {
      mocks.savedReplies.findByPublicId.mockResolvedValue({ id: 4, text: '\u200B\u200B' });

      await expect(
        sendReply(replyInput({ text: undefined, savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' })),
      ).rejects.toMatchObject({
        statusCode: 400,
        errors: [
          { field: 'text', messageKey: 'errors:validation.instagramConversationReplyTextBlank' },
        ],
      });
      expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
      expect(mocks.messages.insert).not.toHaveBeenCalled();
      expect(mocks.savedReplies.recordUse).not.toHaveBeenCalled();
    });

    it('answers 404 saved_reply_not_found for another organization’s saved reply and sends nothing', async () => {
      mocks.savedReplies.findByPublicId.mockResolvedValue(null);

      await expect(
        sendReply(replyInput({ savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' })),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'saved_reply_not_found' });
      expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
      expect(mocks.messages.insert).not.toHaveBeenCalled();
    });

    it('answers 404 instagram_conversation_not_found for another organization’s conversation', async () => {
      mocks.conversations.findViewByPublicId.mockResolvedValue(null);

      await expect(sendReply()).rejects.toMatchObject({
        statusCode: 404,
        reason: 'instagram_conversation_not_found',
      });
    });
  });

  describe('retryTeamReply (A4 route 7, bug #42)', () => {
    let dayCounts: ReturnType<typeof vi.fn>;
    const failedSentAt = new Date(Date.now() - 5 * 60_000);

    beforeEach(() => {
      dayCounts = vi.fn(async () => undefined);
      (dependencies as unknown as { dayCounts: typeof dayCounts }).dayCounts = dayCounts;
      const failed = messageRow({
        send_status: 'failed',
        failure_reason: 'try_later',
        meta_message_id: null,
        sent_at: failedSentAt,
      });
      mocks.messages.findViewByPublicId.mockResolvedValue(failed);
      mocks.messages.claimFailedTeamReply.mockResolvedValue({ ...failed, send_status: 'sending' });
    });

    function retry() {
      return service().retryTeamReply({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        messagePublicId: MESSAGE_PUBLIC_ID,
        input: { confirmResend: false },
      });
    }

    it('a retry Instagram takes makes the change its failed first try did not: waiting on her, the take, one response', async () => {
      await retry();

      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({ messageId: 51, sendStatus: 'sent', metaMessageId: 'm_meta_1' }),
      );
      expect(mocks.conversations.update).toHaveBeenCalledWith(
        expect.objectContaining({
          change: expect.objectContaining({
            state: 'waiting_on_contact',
            taken_by: 'team_member',
            taken_by_membership_id: 61,
            first_response_at: expect.any(Date),
          }),
        }),
      );
      expect(dayCounts).toHaveBeenCalledWith(
        expect.objectContaining({ counts: expect.objectContaining({ responses: 1 }) }),
      );
      expect(mocks.savedReplies.recordUse).not.toHaveBeenCalled();
    });

    it('a retry that fails again keeps its one row failed, puts its time back and changes nothing else', async () => {
      dependencies.metaClient.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(retry()).rejects.toMatchObject({
        statusCode: 503,
        reason: 'instagram_unavailable',
      });

      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({ sendStatus: 'failed', restoreSentAt: failedSentAt }),
      );
      expect(mocks.messages.deleteUnsentTeamReply).not.toHaveBeenCalled();
      expect(mocks.conversations.update).not.toHaveBeenCalled();
      expect(dayCounts).not.toHaveBeenCalled();
    });

    it('a retry Meta may have taken (no answer) stays failed no_answer at the retry time, so its late echo finds it (fix-lane-twelve-edge-cases D26, bug #1)', async () => {
      dependencies.metaClient.sendMessage.mockRejectedValue(
        new MetaGraphApiError({
          errorClass: 'outage',
          category: 'timeout',
          fallbackMessage: 'Meta did not answer in time',
        }),
      );

      // Maybe delivered: answered as the message (a 200 the key replays), never an error.
      await expect(retry()).resolves.toBeDefined();

      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({
          sendStatus: 'failed',
          failureReason: 'no_answer',
          restoreSentAt: undefined,
        }),
      );
      const [settled] = mocks.messages.finishTeamReply.mock.calls[0] ?? [];
      expect((settled as { sentAt: Date }).sentAt.getTime()).toBeGreaterThan(
        failedSentAt.getTime(),
      );
      expect(mocks.conversations.update).not.toHaveBeenCalled();
    });

    it.each(['no_answer', 'worker_lost'])(
      'a confirmed retry of a %s reply that reaches nothing keeps that reason and puts its time back — its first send may still arrive (fix-lane-twelve-edge-cases D27, bug #1)',
      async (failureReason) => {
        const maybeDelivered = messageRow({
          send_status: 'failed',
          failure_reason: failureReason,
          meta_message_id: null,
          sent_at: failedSentAt,
        });
        mocks.messages.findViewByPublicId.mockResolvedValue(maybeDelivered);
        mocks.messages.claimFailedTeamReply.mockResolvedValue({
          ...maybeDelivered,
          send_status: 'sending',
        });
        dependencies.metaClient.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));

        await expect(
          service().retryTeamReply({
            caller,
            conversationPublicId: CONVERSATION_PUBLIC_ID,
            messagePublicId: MESSAGE_PUBLIC_ID,
            input: { confirmResend: true },
          }),
        ).rejects.toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });

        expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
          expect.objectContaining({
            sendStatus: 'failed',
            failureReason,
            restoreSentAt: failedSentAt,
          }),
        );
      },
    );
  });

  describe('one reply at a time per conversation (bug 12, IM1–IM3)', () => {
    const LOCK_KEY = `app:instagram_conversation_reply_lock:${ORGANIZATION_PUBLIC_ID}:${CONVERSATION_PUBLIC_ID}`;
    const failedReply = messageRow({
      send_status: 'failed',
      failure_reason: 'try_later',
      meta_message_id: null,
    });

    beforeEach(() => {
      mocks.messages.claimFailedTeamReply.mockResolvedValue({
        ...failedReply,
        send_status: 'sending',
      });
    });

    function sendText(text: string) {
      return service().sendTeamReply({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: replyInput({ text }),
      });
    }

    function retry() {
      return service().retryTeamReply({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        messagePublicId: MESSAGE_PUBLIC_ID,
        input: { confirmResend: false },
      });
    }

    it('holds the conversation’s lock over the save, the send and the settlement, then releases it', async () => {
      const heldAt: Record<string, boolean> = {};
      const note = (step: string) => {
        heldAt[step] = mocks.lockRedis.held.has(LOCK_KEY);
      };
      dependencies.sendAccessService.readSendAccess.mockImplementation(async () => {
        note('guards');
        return access;
      });
      mocks.messages.insert.mockImplementation(async () => {
        note('save');
        return { id: 51, public_id: MESSAGE_PUBLIC_ID };
      });
      dependencies.metaClient.sendMessage.mockImplementation(async () => {
        note('send');
        return { messageId: 'm_meta_1' };
      });
      mocks.messages.finishTeamReply.mockImplementation(async () => {
        note('settlement');
        return true;
      });

      await sendText('On its way');

      expect(heldAt).toEqual({ guards: false, save: true, send: true, settlement: true });
      expect(mocks.lockRedis.set).toHaveBeenCalledWith(
        LOCK_KEY,
        expect.any(String),
        'EX',
        60,
        'NX',
      );
      expect(mocks.lockRedis.held.size).toBe(0);
    });

    it('stamps a waiting reply at its own turn: after the one before it was settled', async () => {
      let settledAt = 0;
      dependencies.metaClient.sendMessage.mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return { messageId: 'm_meta_1' };
      });
      mocks.messages.insert
        .mockResolvedValueOnce({ id: 51, public_id: MESSAGE_PUBLIC_ID })
        .mockResolvedValueOnce({ id: 52, public_id: MESSAGE_PUBLIC_ID });
      mocks.messages.finishTeamReply.mockImplementation(
        async ({ messageId }: { messageId: number }) => {
          if (messageId === 51) settledAt = serverDate().getTime();
          return true;
        },
      );

      const first = sendText('First');
      await vi.waitFor(() => expect(dependencies.metaClient.sendMessage).toHaveBeenCalledOnce());
      await Promise.all([first, sendText('Second')]);

      const saved = mocks.messages.insert.mock.calls.map(
        ([row]) => row as { text: string; sent_at: Date },
      );
      expect(saved.map((row) => row.text)).toEqual(['First', 'Second']);
      expect(saved[1]!.sent_at.getTime()).toBeGreaterThanOrEqual(settledAt);
    });

    it('takes its turn before its file goes to Instagram, so a later text never passes it', async () => {
      dependencies.filePort.findUsableMessageFile.mockResolvedValue({ content_type: 'image/png' });
      dependencies.attachmentService.findOrUploadAttachment.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return { status: 'ready', attachmentId: 'att_1' };
      });
      mocks.messages.insert.mockResolvedValue({ id: 51, public_id: MESSAGE_PUBLIC_ID });

      const file = service().sendTeamReply({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: replyInput({ text: null, uploadPublicId: 'upl_a1b2c3d4e5f6g7h8i9j0k' }),
      });
      await vi.waitFor(() =>
        expect(dependencies.attachmentService.findOrUploadAttachment).toHaveBeenCalledOnce(),
      );
      await Promise.all([file, sendText('Second')]);

      const sent = dependencies.metaClient.sendMessage.mock.calls.map(
        ([call]) => (call as { message: { text?: string } }).message.text ?? 'file',
      );
      expect(sent).toEqual(['file', 'Second']);
    });

    describe('the turn does not come within 15 seconds', () => {
      beforeEach(() => {
        mocks.lockRedis.held.set(LOCK_KEY, 'another reply');
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      /** The refusal of a reply whose lock never frees, and that it came only after 15 seconds. */
      async function refusalAfterTheWait(reply: Promise<unknown>) {
        let refusal: unknown = null;
        const done = reply.catch((error: unknown) => {
          refusal = error;
        });
        await vi.advanceTimersByTimeAsync(14_000);
        expect(refusal).toBeNull();
        await vi.advanceTimersByTimeAsync(1_500);
        await done;
        return refusal;
      }

      it('answers a reply 503 instagram_unavailable: nothing saved, no run stopped, nothing sent', async () => {
        const handOverPort = vi.fn(async () => 1);
        (dependencies as unknown as { handOverPort: typeof handOverPort }).handOverPort =
          handOverPort;

        expect(await refusalAfterTheWait(sendText('Too late'))).toMatchObject({
          statusCode: 503,
          reason: 'instagram_unavailable',
        });

        expect(handOverPort).not.toHaveBeenCalled();
        expect(mocks.messages.insert).not.toHaveBeenCalled();
        expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
        // The other reply's lock is left alone.
        expect(mocks.lockRedis.held.get(LOCK_KEY)).toBe('another reply');
      });

      it('answers a retry the same and leaves its reply failed as it was', async () => {
        mocks.messages.findViewByPublicId.mockResolvedValue(failedReply);

        expect(await refusalAfterTheWait(retry())).toMatchObject({
          statusCode: 503,
          reason: 'instagram_unavailable',
        });

        expect(mocks.messages.claimFailedTeamReply).not.toHaveBeenCalled();
        expect(mocks.messages.finishTeamReply).not.toHaveBeenCalled();
        expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
      });
    });

    it('counts what the request already took against the 15 seconds', async () => {
      mocks.lockRedis.held.set(LOCK_KEY, 'another reply');
      vi.useFakeTimers();
      try {
        dependencies.sendAccessService.readSendAccess.mockImplementation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          return access;
        });
        let refusal: unknown = null;
        const done = sendText('Slow start').catch((error: unknown) => {
          refusal = error;
        });
        await vi.advanceTimersByTimeAsync(14_000);
        expect(refusal).toBeNull();
        await vi.advanceTimersByTimeAsync(1_500);
        await done;
        expect(refusal).toMatchObject({ statusCode: 503, reason: 'instagram_unavailable' });
        expect(mocks.messages.insert).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('saves and sends nothing once the process is closing down', async () => {
      startShutdownBudget();
      try {
        await expect(sendText('Too late')).rejects.toMatchObject({
          statusCode: 503,
          reason: 'instagram_unavailable',
        });
        expect(mocks.messages.insert).not.toHaveBeenCalled();
        expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
        expect(mocks.lockRedis.held.size).toBe(0);
      } finally {
        resetShutdownBudgetForTests();
      }
    });

    it('sends without the lock on a transient Redis error — fail open, logged by the lock key only', async () => {
      mocks.lockRedis.set.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
      const warn = vi.spyOn(logger, 'warn');

      expect(await sendText('On its way')).toMatchObject({ send_status: 'sent' });

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(
        { key: LOCK_KEY, errorName: 'Error' },
        'redis-lock.acquire.failed_open',
      );
      warn.mockRestore();
    });

    it('releases the lock after a send that reached nothing, once the reply is removed', async () => {
      dependencies.metaClient.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));
      mocks.messages.deleteUnsentTeamReply.mockImplementation(async () => {
        expect(mocks.lockRedis.held.has(LOCK_KEY)).toBe(true);
        return true;
      });

      await expect(sendText('On its way')).rejects.toMatchObject({ statusCode: 503 });

      expect(mocks.messages.deleteUnsentTeamReply).toHaveBeenCalledOnce();
      expect(mocks.lockRedis.held.size).toBe(0);
    });

    it('takes no lock for a reaction or typing', async () => {
      await service().reactToMessage({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        messagePublicId: MESSAGE_PUBLIC_ID,
        input: { reaction: 'love' },
      });
      await service().sendTyping({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID });

      expect(mocks.lockRedis.set).not.toHaveBeenCalled();
    });
  });

  describe('listMessages (route 164)', () => {
    it('reads the thread of this organization’s conversation with its filters and serializes each row', async () => {
      mocks.messages.list.mockResolvedValue({
        items: [messageRow()],
        limit: 25,
        has_more: false,
        next_cursor: null,
      });

      const page = await service().listMessages({
        scope,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        query: { kind: 'text', senderType: 'contact', limit: 25, after: undefined },
      });

      expect(mocks.messages.list).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 31,
        query: { kind: 'text', senderType: 'contact', limit: 25, after: undefined },
      });
      expect(page).toMatchObject({
        limit: 25,
        has_more: false,
        items: [{ id: MESSAGE_PUBLIC_ID }],
      });
    });

    it('reads her newest reaction to the page’s messages from the oldest of them, less the echo hold, on — never for a reaction row, an unsent message or one without Meta’s id (fix-lane-twelve-edge-cases RE1–RE2)', async () => {
      const older = new Date('2026-11-27T08:00:00.000Z');
      mocks.messages.list.mockResolvedValue({
        items: [
          messageRow({ public_id: 'igcm_newer', meta_message_id: 'm_newer' }),
          messageRow({ public_id: 'igcm_older', meta_message_id: 'm_older', sent_at: older }),
          messageRow({ public_id: 'igcm_unsent', meta_message_id: 'm_unsent', is_unsent: true }),
          messageRow({ public_id: 'igcm_without_id', meta_message_id: null }),
          messageRow({
            public_id: 'igcm_reaction',
            kind: 'reaction',
            meta_message_id: 'm_reaction',
            sent_at: new Date('2026-11-27T07:00:00.000Z'),
            reaction: { emoji: '😮', target_meta_message_id: 'm_newer' },
          }),
        ],
        limit: 25,
        has_more: false,
        next_cursor: null,
      });
      mocks.messages.findContactReactions.mockResolvedValue(new Map([['m_older', '❤️']]));

      const page = await service().listMessages({
        scope,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        query: { kind: undefined, senderType: undefined, limit: 25, after: undefined },
      });

      expect(mocks.messages.findContactReactions).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 31,
        targetMetaMessageIds: ['m_newer', 'm_older'],
        // The oldest target less the echo hold: a late send proof stores our copy up to then (D16).
        since: new Date(older.getTime() - 15 * 60_000),
      });
      expect(page.items.map((item) => [item.id, item.reaction])).toEqual([
        ['igcm_newer', null],
        ['igcm_older', { emoji: '❤️' }],
        ['igcm_unsent', null],
        ['igcm_without_id', null],
        ['igcm_reaction', { emoji: '😮' }],
      ]);
    });
  });

  describe('reactToMessage (route 166) and sendTyping (route 163)', () => {
    it('reacts inside the window through Meta', async () => {
      await service().reactToMessage({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        messagePublicId: MESSAGE_PUBLIC_ID,
        input: { reaction: 'love' },
      });

      expect(dependencies.metaClient.sendReaction).toHaveBeenCalledWith(
        expect.objectContaining({ metaMessageId: 'm_meta_1', reaction: 'love' }),
      );
    });

    it('answers the message with her own reaction to it (fix-lane-twelve-edge-cases RE3)', async () => {
      mocks.messages.findContactReactions.mockResolvedValue(new Map([['m_meta_1', '❤️']]));

      const answer = await service().reactToMessage({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        messagePublicId: MESSAGE_PUBLIC_ID,
        input: { reaction: 'love' },
      });

      expect(mocks.messages.findContactReactions).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, targetMetaMessageIds: ['m_meta_1'] }),
      );
      expect(answer.reaction).toEqual({ emoji: '❤️' });
    });

    it('answers 404 for a message without Meta’s id, and 409 window closed outside the window', async () => {
      mocks.messages.findViewByPublicId.mockResolvedValueOnce(
        messageRow({ meta_message_id: null }),
      );
      await expect(
        service().reactToMessage({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          messagePublicId: MESSAGE_PUBLIC_ID,
          input: { reaction: 'love' },
        }),
      ).rejects.toMatchObject({ reason: 'instagram_conversation_message_not_found' });

      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ last_direct_message_received_at: null }),
      );
      await expect(
        service().reactToMessage({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          messagePublicId: MESSAGE_PUBLIC_ID,
          input: { reaction: 'love' },
        }),
      ).rejects.toMatchObject({ reason: 'instagram_conversation_window_closed' });
      expect(dependencies.metaClient.sendReaction).not.toHaveBeenCalled();
    });

    it('sends typing inside the window and refuses it once the window closed', async () => {
      await service().sendTyping({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID });
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'typing_on' }),
      );

      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ minutesAgo: CONTACT_CHAT_WINDOW_MS / 60_000 + 5 }),
      );
      await expect(
        service().sendTyping({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).rejects.toMatchObject({ statusCode: 409, reason: 'instagram_conversation_window_closed' });
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledTimes(1);
    });
  });

  describe('sendMarkSeenOnOpen (route 162)', () => {
    it('is off while Meta’s test of mark_seen has not passed — no settings read, no Meta call', async () => {
      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('off');

      expect(dependencies.settingsService.findSettings).not.toHaveBeenCalled();
      expect(dependencies.metaClient.sendSenderAction).not.toHaveBeenCalled();
    });

    it('once the test passed, sends mark_seen only when the account’s setting is on', async () => {
      mocks.untested.features = [];

      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('sent');
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'mark_seen' }),
      );

      dependencies.settingsService.findSettings.mockResolvedValue({
        is_mark_seen_on_open_enabled: false,
      });
      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('off');
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledTimes(1);
    });

    it('answers failed, never throws, when Meta refuses it', async () => {
      mocks.untested.features = [];
      dependencies.metaClient.sendSenderAction.mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('failed');
    });
  });
});

/**
 * A team reply's conversation change by the account's hand-over switch (feat-launch-ui-api-gaps
 * 7-D2, 7-D3, 7-C7), made once Instagram took the reply (bug #42): on — taken by the replier when
 * nobody holds it; off — the times and `waiting_on_contact` only; a hold already there stays either
 * way; a reply settled after a newer message of hers leaves her waiting on the team.
 */
describe('teamReplyChange', () => {
  const sentAt = new Date('2026-12-13T10:00:00.000Z');
  /** Her conversation with her newest message a minute before the reply. */
  const answered = (overrides: Partial<InstagramConversationViewRow> = {}) =>
    conversationRow({ last_message_at: new Date(sentAt.getTime() - 60_000), ...overrides });

  it('on: waiting on her, the times, and taken by the replier when nobody holds it', () => {
    expect(
      teamReplyChange({
        conversation: answered(),
        membershipId: 61,
        text: 'On its way',
        sentAt,
        isHandOverEnabled: true,
      }),
    ).toMatchObject({
      state: 'waiting_on_contact',
      snoozed_until: null,
      last_message_at: sentAt,
      last_message_sender_type: 'team_member',
      last_team_message_at: sentAt,
      first_response_at: sentAt,
      taken_by: 'team_member',
      taken_by_membership_id: 61,
      taken_at: sentAt,
    });
  });

  it('off: waiting on her and the times, nothing taken', () => {
    const change = teamReplyChange({
      conversation: answered(),
      membershipId: 61,
      text: 'On its way',
      sentAt,
      isHandOverEnabled: false,
    });

    expect(change).toMatchObject({
      state: 'waiting_on_contact',
      last_team_message_at: sentAt,
      last_response_at: sentAt,
    });
    expect(change).not.toHaveProperty('taken_by');
    expect(change).not.toHaveProperty('taken_at');
  });

  it('on: a hold already there stays (no new take)', () => {
    const change = teamReplyChange({
      conversation: answered({ taken_by: 'instagram_app', taken_at: sentAt }),
      membershipId: 61,
      text: null,
      sentAt,
      isHandOverEnabled: true,
    });

    expect(change).not.toHaveProperty('taken_by');
  });

  it('a reply settled after a newer message of hers leaves her waiting on the team (state and newest message unchanged)', () => {
    const change = teamReplyChange({
      conversation: answered({ last_message_at: new Date(sentAt.getTime() + 60_000) }),
      membershipId: 61,
      text: 'On its way',
      sentAt,
      isHandOverEnabled: true,
    });

    expect(change).not.toHaveProperty('state');
    expect(change).not.toHaveProperty('last_message_at');
    expect(change).toMatchObject({ last_team_message_at: sentAt, taken_by: 'team_member' });
  });

  it('a reply a late echo confirms after a newer reply never moves the team and response times back (fix-lane-twelve-edge-cases D29)', () => {
    const newerReplyAt = new Date(sentAt.getTime() + 60_000);
    const change = teamReplyChange({
      conversation: answered({
        last_message_at: newerReplyAt,
        last_team_message_at: newerReplyAt,
        last_response_at: newerReplyAt,
        first_response_at: newerReplyAt,
        taken_by: 'team_member',
      }),
      membershipId: 61,
      text: 'On its way',
      sentAt,
      isHandOverEnabled: true,
    });

    expect(change).not.toHaveProperty('last_team_message_at');
    expect(change).not.toHaveProperty('last_response_at');
    expect(change).not.toHaveProperty('first_response_at');
    expect(change).not.toHaveProperty('last_message_at');
  });

  it('a reply a late echo confirms moves the times forward from older ones', () => {
    const olderReplyAt = new Date(sentAt.getTime() - 120_000);
    const change = teamReplyChange({
      conversation: answered({
        last_team_message_at: olderReplyAt,
        last_response_at: olderReplyAt,
      }),
      membershipId: 61,
      text: 'On its way',
      sentAt,
      isHandOverEnabled: true,
    });

    expect(change).toMatchObject({ last_team_message_at: sentAt, last_response_at: sentAt });
  });

  it('a reply whose member is gone takes nothing', () => {
    const change = teamReplyChange({
      conversation: answered(),
      membershipId: null,
      text: 'On its way',
      sentAt,
      isHandOverEnabled: true,
    });

    expect(change).toMatchObject({ state: 'waiting_on_contact' });
    expect(change).not.toHaveProperty('taken_by');
  });
});
