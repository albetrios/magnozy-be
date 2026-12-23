import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/shared/errors/index.js';
import type {
  InstagramConversationRepository,
  InstagramConversationViewRow,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import { InstagramConversationService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.service.js';
import { INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import { decodeListCursor, encodeListCursor } from '@/shared/utils/http/pagination.util.js';
import type {
  InstagramConversationListQuery,
  InstagramConversationUpdateInput,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';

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

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const CONVERSATION_PUBLIC_ID = 'igcv_abcdefghij0123456789k';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };
const apiKeyCaller = { scope, userPublicId: null };
const at = new Date('2026-11-27T08:00:00.000Z');

/** A conversation view row as the repository reads it, any column overridden. */
function conversationRow(
  overrides: Partial<InstagramConversationViewRow> = {},
): InstagramConversationViewRow {
  return {
    id: 4,
    public_id: CONVERSATION_PUBLIC_ID,
    organization_id: 7,
    channel_account_id: 3,
    contact_id: 9,
    state: 'waiting_on_us',
    taken_by: null,
    taken_by_membership_id: null,
    taken_at: null,
    last_team_message_at: null,
    snoozed_until: null,
    unread_count: 2,
    last_read_at: null,
    last_message_at: at,
    last_message_sender_type: 'contact',
    last_message_preview: 'Hello',
    first_response_at: null,
    last_response_at: null,
    meta_conversation_id: null,
    created_at: at,
    updated_at: at,
    contact_public_id: 'con_abcdefghij0123456789k',
    contact_username: 'jane.doe',
    contact_full_name: 'Jane Doe',
    contact_profile_picture_url: null,
    channel_account_public_id: 'cha_abcdefghij0123456789k',
    taken_by_membership_public_id: null,
    last_direct_message_received_at: at,
    ad_conversation_started_at: null,
    last_message_kind: 'text',
    last_message_is_unsent: false,
    contact_instagram_user_id: '17841400000000001',
    ...overrides,
  };
}

/** Route 155's parsed query with no filter, any field overridden. */
function listQuery(
  overrides: Partial<InstagramConversationListQuery> = {},
): InstagramConversationListQuery {
  return {
    state: undefined,
    assignee: undefined,
    isUnread: undefined,
    isWindowClosing: undefined,
    channelAccountPublicId: undefined,
    tag: undefined,
    q: undefined,
    limit: 25,
    after: undefined,
    ...overrides,
  };
}

/** Route 159's parsed body with nothing to change, any field overridden. */
function updateInput(
  overrides: Partial<InstagramConversationUpdateInput> = {},
): InstagramConversationUpdateInput {
  return {
    state: undefined,
    takenByMemberPublicId: undefined,
    snoozedUntil: undefined,
    expectedUpdatedAt: undefined,
    ...overrides,
  };
}

/** The reason a refused call answered. */
async function reasonOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { reason?: string }).reason;
  }
}

/**
 * The team inbox's conversation service (feat-instagram-inbox routes-final § 2.A, routes 155–162)
 * with the repository mocked: the team check, the assignee and account filters, the changes
 * cursor, the 404, the change rules, take / release, mark read, and feat-launch-ui-api-gaps § 8's
 * mark unread and per-account counts.
 */
describe('InstagramConversationService', () => {
  let repository: Record<string, ReturnType<typeof vi.fn>>;
  let organizationType: string;
  const markSeen = vi.fn(async () => undefined);
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: organizationType })),
    resolveUserPublicIdByInternalId: vi.fn(async () => caller.userPublicId),
  } as unknown as OrganizationService;

  function service() {
    return new InstagramConversationService(
      repository as unknown as InstagramConversationRepository,
      organizationService,
      { sendMarkSeenOnOpen: markSeen },
    );
  }

  beforeEach(() => {
    organizationType = 'TEAM';
    markSeen.mockClear();
    repository = {
      findSummaryByContactId: vi.fn(async () => null),
      list: vi.fn(async () => ({ items: [], limit: 25, has_more: false, next_cursor: null })),
      counts: vi.fn(async () => ({ unread: 1, mine: 2, unassigned: 3, waiting_on_us: 4 })),
      listChangedAfter: vi.fn(async () => []),
      findViewByPublicId: vi.fn(async () => conversationRow()),
      findActiveMembershipId: vi.fn(async () => 12),
      findActiveMembershipIdOfUser: vi.fn(async () => 11),
      findChannelAccountId: vi.fn(async () => 3),
      findMessageSentAt: vi.fn(async () => at),
      countContactMessagesAfter: vi.fn(async () => 1),
      update: vi.fn(async () => true),
      releaseHeldByMembership: vi.fn(async () => []),
    };
  });

  describe('reads', () => {
    it('lists with the organization id and the caller as "me"', async () => {
      await service().listConversations({ caller, query: listQuery({ assignee: 'me' }) });

      // A read never locks the membership row (C5 locks only the take and the assign).
      expect(repository.findActiveMembershipIdOfUser).toHaveBeenCalledWith({
        organizationId: 7,
        userPublicId: caller.userPublicId,
        isShareLocked: false,
      });
      expect(repository.list).toHaveBeenCalledWith({
        organizationId: 7,
        query: expect.objectContaining({ takenByMembershipId: 11, limit: 25 }),
      });
    });

    it('gives an empty page for "me" from an API key, an unknown member or an unknown account', async () => {
      const empty = { items: [], limit: 25, has_more: false, next_cursor: null };
      await expect(
        service().listConversations({ caller: apiKeyCaller, query: listQuery({ assignee: 'me' }) }),
      ).resolves.toEqual(empty);
      repository.findActiveMembershipId?.mockResolvedValueOnce(null);
      await expect(
        service().listConversations({
          caller,
          query: listQuery({ assignee: 'mem_abcdefghij0123456789k' }),
        }),
      ).resolves.toEqual(empty);
      repository.findChannelAccountId?.mockResolvedValueOnce(null);
      await expect(
        service().listConversations({
          caller,
          query: listQuery({ channelAccountPublicId: 'cha_abcdefghij0123456789k' }),
        }),
      ).resolves.toEqual(empty);
      expect(repository.list).not.toHaveBeenCalled();
    });

    it('answers 404 team_organization_required on a personal organization', async () => {
      organizationType = 'PERSONAL';
      expect(await reasonOf(service().listConversations({ caller, query: listQuery() }))).toBe(
        'team_organization_required',
      );
    });

    it('counts with the caller membership', async () => {
      await expect(service().getCounts({ caller })).resolves.toEqual({
        unread: 1,
        mine: 2,
        unassigned: 3,
        waiting_on_us: 4,
      });
      expect(repository.counts).toHaveBeenCalledWith({
        organizationId: 7,
        callerMembershipId: 11,
        channelAccountId: undefined,
      });
      expect(repository.findChannelAccountId).not.toHaveBeenCalled();
    });

    it('counts one account with channel_account_id, resolved as the list resolves it (8-D3)', async () => {
      await service().getCounts({ caller, channelAccountPublicId: 'cha_abcdefghij0123456789k' });
      expect(repository.findChannelAccountId).toHaveBeenCalledWith({
        organizationId: 7,
        channelAccountPublicId: 'cha_abcdefghij0123456789k',
      });
      expect(repository.counts).toHaveBeenCalledWith({
        organizationId: 7,
        callerMembershipId: 11,
        channelAccountId: 3,
      });
    });

    it("answers all four 0 for an unknown or another organization's account, as the list answers an empty page (8-Q2)", async () => {
      repository.findChannelAccountId?.mockResolvedValueOnce(null);
      await expect(
        service().getCounts({ caller, channelAccountPublicId: 'cha_abcdefghij0123456789k' }),
      ).resolves.toEqual({ unread: 0, mine: 0, unassigned: 0, waiting_on_us: 0 });
      expect(repository.counts).not.toHaveBeenCalled();
    });

    it('polls changes after a first-poll time, and asks for a full reload past 24 hours', async () => {
      const recent = new Date(Date.now() - 60_000).toISOString();
      const changes = await service().listChanges({ caller, since: recent });
      expect(changes.is_full_reload_needed).toBe(false);
      expect(repository.listChangedAfter).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, changedAfter: recent, afterId: 0 }),
      );

      const old = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
      const reload = await service().listChanges({ caller, since: old });
      expect(reload).toMatchObject({ items: [], is_full_reload_needed: true });
      expect(repository.listChangedAfter).toHaveBeenCalledTimes(1);
    });

    it("asks for a full reload with next_since at the server's now minus the settle window — for a cursor too old and one later than now, a device clock ahead (fix-lane-nine-edge-cases C3, D20)", async () => {
      const now = new Date('2026-12-21T10:00:00.000Z');
      const settled = new Date(
        now.getTime() - INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS * 1_000,
      ).toISOString();
      vi.useFakeTimers({ now, toFake: ['Date'] });
      try {
        for (const since of [
          new Date(now.getTime() + 60 * 60_000).toISOString(),
          new Date(now.getTime() + 1_000).toISOString(),
          new Date(now.getTime() - 25 * 60 * 60_000).toISOString(),
        ]) {
          const reload = await service().listChanges({ caller, since });
          expect(reload, since).toMatchObject({ items: [], is_full_reload_needed: true });
          expect(decodeListCursor(reload.next_since)?.created_at, since).toBe(settled);
        }
        expect(repository.listChangedAfter).not.toHaveBeenCalled();

        // The server's own cursor polls as usual; so does a since exactly at now.
        const reloaded = await service().listChanges({
          caller,
          since: encodeListCursor({ created_at: now.toISOString() }),
        });
        expect(reloaded.is_full_reload_needed).toBe(false);
        expect(repository.listChangedAfter).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuses a malformed cursor with 400 on since', async () => {
      await expect(service().listChanges({ caller, since: 'not-a-cursor' })).rejects.toBeInstanceOf(
        ValidationError,
      );
    });

    it('opens one conversation, else 404 instagram_conversation_not_found', async () => {
      await expect(
        service().getConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).resolves.toMatchObject({ id: CONVERSATION_PUBLIC_ID, unread_count: 2 });
      repository.findViewByPublicId?.mockResolvedValueOnce(null);
      const refused = service().getConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(NotFoundError);
    });

    it('hands the contact summary through to the repository', async () => {
      await service().findContactSummary({ organizationId: 7, contactId: 9 });
      expect(repository.findSummaryByContactId).toHaveBeenCalledWith({
        organizationId: 7,
        contactId: 9,
      });
    });
  });

  describe('route 159 — the change', () => {
    it('writes only the fields that differ and names them', async () => {
      const result = await service().updateConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: updateInput({ state: 'closed', takenByMemberPublicId: 'mem_abcdefghij0123456789k' }),
      });

      expect(result.changedFields).toEqual(['state', 'taken_by_member_id']);
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: expect.objectContaining({
          state: 'closed',
          taken_by: 'team_member',
          taken_by_membership_id: 12,
        }),
      });
      // The new holder's membership is locked FOR SHARE: a removal in flight is waited for (C5).
      expect(repository.findActiveMembershipId).toHaveBeenCalledWith({
        organizationId: 7,
        membership: { publicId: 'mem_abcdefghij0123456789k' },
        isShareLocked: true,
      });
      // The membership before the conversation — the order of the take and of a role change's release.
      const [membershipOrder] = repository.findActiveMembershipId?.mock.invocationCallOrder ?? [];
      const [conversationOrder] = repository.findViewByPublicId?.mock.invocationCallOrder ?? [];
      expect(membershipOrder).toBeLessThan(conversationOrder ?? 0);
    });

    it('writes nothing when nothing changed', async () => {
      const result = await service().updateConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: updateInput({ state: 'waiting_on_us' }),
      });
      expect(result.changedFields).toEqual([]);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 409 record_changed on a stale expected_updated_at', async () => {
      expect(
        await reasonOf(
          service().updateConversation({
            caller,
            conversationPublicId: CONVERSATION_PUBLIC_ID,
            input: updateInput({ state: 'closed', expectedUpdatedAt: '2026-11-26T08:00:00.000Z' }),
          }),
        ),
      ).toBe('record_changed');
    });

    it('answers 400 for a holder who is not an active member here', async () => {
      repository.findActiveMembershipId?.mockResolvedValueOnce(null);
      await expect(
        service().updateConversation({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          input: updateInput({ takenByMemberPublicId: 'mem_abcdefghij0123456789k' }),
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });
  });

  describe('routes 160–161 — take and release', () => {
    it('takes a conversation nobody holds', async () => {
      const result = await service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(result.isChanged).toBe(true);
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: expect.objectContaining({ taken_by: 'team_member', taken_by_membership_id: 11 }),
      });
      // The caller's membership is locked FOR SHARE: their removal in flight is waited for (C5).
      expect(repository.findActiveMembershipIdOfUser).toHaveBeenCalledWith({
        organizationId: 7,
        userPublicId: caller.userPublicId,
        isShareLocked: true,
      });
    });

    it('takes over one the Instagram app holds', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'instagram_app', taken_at: at }),
      );
      const result = await service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(result.isChanged).toBe(true);
    });

    it('keeps a repeat by the holder unchanged', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'team_member', taken_by_membership_id: 11, taken_at: at }),
      );
      const result = await service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(result.isChanged).toBe(false);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 409 instagram_conversation_taken when another member holds it', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'team_member', taken_by_membership_id: 99, taken_at: at }),
      );
      const refused = service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(ConflictError);
      expect(await reasonOf(refused)).toBe('instagram_conversation_taken');
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 403 membership_required for an API key', async () => {
      const refused = service().takeConversation({
        caller: apiKeyCaller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('answers 403 missing_permission for a member who lost the right to answer meanwhile (fix-inbox-truth-and-handover D14)', async () => {
      // The locked read refuses them; they are still an active member.
      repository.findActiveMembershipIdOfUser?.mockResolvedValueOnce(null);
      const refused = service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(ForbiddenError);
      expect(await reasonOf(refused)).toBe('missing_permission');
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 422 for a personal organization on a write', async () => {
      organizationType = 'PERSONAL';
      await expect(
        service().takeConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).rejects.toMatchObject({ statusCode: 422 });
    });

    it('releases a held conversation, and answers 409 instagram_conversation_not_taken when nobody holds it', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'team_member', taken_by_membership_id: 99, taken_at: at }),
      );
      await service().releaseConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID });
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: { taken_by: null, taken_by_membership_id: null, taken_at: null },
      });

      expect(
        await reasonOf(
          service().releaseConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
        ),
      ).toBe('instagram_conversation_not_taken');
    });
  });

  describe("a membership's ending — its holds released (fix-lane-nine-edge-cases C5, #58)", () => {
    const wakeContactHeldMessages = vi.fn(async () => undefined);
    const endingInput = { scope, organizationId: 7, membershipId: 11 };

    function serviceWithWaker() {
      return new InstagramConversationService(
        repository as unknown as InstagramConversationRepository,
        organizationService,
        { sendMarkSeenOnOpen: markSeen },
        { wakeContactHeldMessages },
      );
    }

    beforeEach(() => {
      wakeContactHeldMessages.mockClear();
      vi.mocked(withAppDatabaseContext).mockClear();
      vi.mocked(organizationService.requireOrganizationByPublicId).mockClear();
    });

    it('releases every conversation the membership holds in the ending scope and wakes each one', async () => {
      repository.releaseHeldByMembership?.mockResolvedValueOnce([
        {
          channel_account_id: 3,
          channel_account_public_id: 'cha_abcdefghij0123456789k',
          contact_id: 9,
        },
        {
          channel_account_id: 5,
          channel_account_public_id: 'cha_bcdefghij0123456789kl',
          contact_id: 10,
        },
      ]);

      await serviceWithWaker().releaseEndedMembership(endingInput);

      expect(withAppDatabaseContext).toHaveBeenCalledWith(expect.objectContaining({ scope }));
      expect(repository.releaseHeldByMembership).toHaveBeenCalledWith({
        organizationId: 7,
        membershipId: 11,
      });
      expect(wakeContactHeldMessages).toHaveBeenCalledTimes(2);
      expect(wakeContactHeldMessages).toHaveBeenCalledWith({
        scope,
        organizationId: 7,
        channelAccountId: 3,
        channelAccountPublicId: 'cha_abcdefghij0123456789k',
        contactId: 9,
      });
      expect(wakeContactHeldMessages).toHaveBeenCalledWith({
        scope,
        organizationId: 7,
        channelAccountId: 5,
        channelAccountPublicId: 'cha_bcdefghij0123456789kl',
        contactId: 10,
      });
      // No team check: an ending in any organization runs it.
      expect(organizationService.requireOrganizationByPublicId).not.toHaveBeenCalled();
    });

    it('wakes nothing when the membership holds no conversation (an invited member)', async () => {
      await serviceWithWaker().releaseEndedMembership(endingInput);
      expect(repository.releaseHeldByMembership).toHaveBeenCalledTimes(1);
      expect(wakeContactHeldMessages).not.toHaveBeenCalled();
    });

    it('lets a failed release reject, so the ending rolls back', async () => {
      repository.releaseHeldByMembership?.mockRejectedValueOnce(new Error('connection lost'));
      await expect(serviceWithWaker().releaseEndedMembership(endingInput)).rejects.toThrow(
        'connection lost',
      );
      expect(wakeContactHeldMessages).not.toHaveBeenCalled();
    });

    it('logs a failed wake and never fails the ending', async () => {
      repository.releaseHeldByMembership?.mockResolvedValueOnce([
        {
          channel_account_id: 3,
          channel_account_public_id: 'cha_abcdefghij0123456789k',
          contact_id: 9,
        },
      ]);
      wakeContactHeldMessages.mockRejectedValueOnce(new Error('redis down'));
      await expect(serviceWithWaker().releaseEndedMembership(endingInput)).resolves.toBeUndefined();
    });
  });

  describe('a role change — holds released when the right to answer is gone (fix-inbox-truth-and-handover MR1, bug #5)', () => {
    const roleChange = { scope, organizationId: 7, membershipId: 11 };

    it('releases what the member holds when contact:update is not among their codes', async () => {
      await service().releaseMembershipHolds({ ...roleChange, permissionCodes: ['contact:read'] });
      expect(repository.releaseHeldByMembership).toHaveBeenCalledWith({
        organizationId: 7,
        membershipId: 11,
      });
    });

    it('releases nothing while the member may answer chats', async () => {
      await service().releaseMembershipHolds({
        ...roleChange,
        permissionCodes: ['contact:read', 'contact:update'],
      });
      expect(repository.releaseHeldByMembership).not.toHaveBeenCalled();
    });

    it('lets a failed release reject, so the role change rolls back', async () => {
      repository.releaseHeldByMembership?.mockRejectedValueOnce(new Error('connection lost'));
      await expect(
        service().releaseMembershipHolds({ ...roleChange, permissionCodes: [] }),
      ).rejects.toThrow('connection lost');
    });
  });

  describe('route 162 — mark read', () => {
    it('marks all read and hands the read conversation to the mark-seen sender after the unit', async () => {
      await service().markConversationRead({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        upToMessagePublicId: undefined,
      });
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: expect.objectContaining({ unread_count: 0 }),
      });
      expect(markSeen).toHaveBeenCalledWith({
        scope,
        conversation: expect.objectContaining({ id: 4 }),
      });
    });

    it('keeps her messages after the one read unread', async () => {
      await service().markConversationRead({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        upToMessagePublicId: 'igcm_abcdefghij0123456789k',
      });
      expect(repository.update).toHaveBeenCalledWith(
        expect.objectContaining({ change: expect.objectContaining({ unread_count: 1 }) }),
      );
    });

    it('answers 404 instagram_conversation_message_not_found for a message not of this conversation', async () => {
      repository.findMessageSentAt?.mockResolvedValueOnce(null);
      expect(
        await reasonOf(
          service().markConversationRead({
            caller,
            conversationPublicId: CONVERSATION_PUBLIC_ID,
            upToMessagePublicId: 'igcm_abcdefghij0123456789k',
          }),
        ),
      ).toBe('instagram_conversation_message_not_found');
      expect(markSeen).not.toHaveBeenCalled();
    });
  });

  describe('8-R1 — mark unread (feat-launch-ui-api-gaps, D23)', () => {
    it('sets a read conversation to 1 unread, keeps last_read_at and sends nothing to Meta', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ unread_count: 0, last_read_at: at }),
      );
      await service().markConversationUnread({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(repository.findViewByPublicId).toHaveBeenNthCalledWith(1, {
        organizationId: 7,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        lock: true,
      });
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: { unread_count: 1 },
      });
      expect(markSeen).not.toHaveBeenCalled();
    });

    it('keeps the count of a conversation already unread (greatest, 8-Q3)', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(conversationRow({ unread_count: 3 }));
      await service().markConversationUnread({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(repository.update).toHaveBeenCalledWith(
        expect.objectContaining({ change: { unread_count: 3 } }),
      );
    });

    it('answers the conversation read back after the write', async () => {
      repository.findViewByPublicId
        ?.mockResolvedValueOnce(conversationRow({ unread_count: 0 }))
        .mockResolvedValueOnce(conversationRow({ unread_count: 1 }));
      await expect(
        service().markConversationUnread({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).resolves.toMatchObject({ id: CONVERSATION_PUBLIC_ID, unread_count: 1 });
    });

    it('answers 404 instagram_conversation_not_found and writes nothing', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(null);
      expect(
        await reasonOf(
          service().markConversationUnread({
            caller,
            conversationPublicId: CONVERSATION_PUBLIC_ID,
          }),
        ),
      ).toBe('instagram_conversation_not_found');
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 422 for a personal organization (a write, as mark read)', async () => {
      organizationType = 'PERSONAL';
      await expect(
        service().markConversationUnread({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).rejects.toMatchObject({ statusCode: 422 });
      expect(repository.update).not.toHaveBeenCalled();
    });
  });
});
