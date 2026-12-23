import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { InstagramConversationRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import { serializeInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.serializer.js';
import { InstagramConversationMessageRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js';
import { addAnalyticsDayCounts } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedAllPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** A photo on Meta's link, as the echo reader reads an echo's file (before the copy). */
function metaPhoto() {
  return {
    type: 'image',
    upload_id: null,
    meta_url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=echo',
    meta_url_expires_at: null,
  };
}

/**
 * The team inbox's intake writes of ROUTE row R11 against the database: her edit, her unsend and
 * her read receipt applied to the messages the inbox holds (WC-2, CV9), the Instagram app's
 * takeover of a conversation (CV4, WC-4), and our reply's echo settling it with its conversation
 * change (CV5, bug #42).
 */
describe('InstagramConversationMessageService — message changes and the takeover (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contact: { id: number; instagram_user_id: string | null };
  let conversationId: number;
  let membershipId: number;
  const handle = () => getOperatorDatabase() as unknown as WorkerDatabaseHandle;
  const service = new InstagramConversationMessageService(
    {} as InstagramConversationMessageServiceDependencies,
  );

  async function insertMessage({
    metaMessageId,
    senderType,
    sentAgo,
    attachments = [],
  }: {
    metaMessageId: string;
    senderType: 'contact' | 'automation' | 'broadcast';
    sentAgo: string;
    attachments?: unknown[];
  }): Promise<number> {
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
        instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
        attachments, meta_message_id, sent_at)
      VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
        ${conversationId}, ${channelAccountId}, ${contact.id}, ${senderType}, 'text', 'first text',
        ${JSON.stringify(attachments)}::jsonb, ${metaMessageId}, now() - ${sentAgo}::interval)
      RETURNING id::text`;
    return Number(rows[0]?.id);
  }

  async function message(id: number) {
    const rows = await operatorQuery<
      Array<{
        text: string | null;
        is_edited: boolean;
        is_unsent: boolean;
        attachments: unknown[];
        seen_at: Date | null;
      }>
    >`SELECT text, is_edited, is_unsent, attachments, seen_at
      FROM app.instagram_conversation_messages WHERE id = ${id}`;
    return rows[0];
  }

  async function takenBy(): Promise<string | null> {
    const rows = await operatorQuery<Array<{ taken_by: string | null }>>`
      SELECT taken_by FROM app.instagram_conversations WHERE id = ${conversationId}`;
    return rows[0]?.taken_by ?? null;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    await seedAllPermissions();
    // A holder may answer chats (fix-inbox-truth-and-handover D14).
    const role = await createRoleWithPermissions({
      organizationId,
      permissionCodes: [APP_PERMISSIONS.CONTACT_UPDATE],
    });
    membershipId = (await createMembership({ userId: owner.id, organizationId, roleId: role.id }))
      .id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contact = await insertContact({ organizationId, instagramAccountId: account.id });
    const rows = await operatorQuery<Array<{ id: string }>>`
      INSERT INTO app.instagram_conversations (public_id, organization_id, channel_account_id,
        contact_id, last_message_at, last_message_sender_type)
      VALUES (${generatePublicId('instagramConversation')}, ${organizationId}, ${channelAccountId},
        ${contact.id}, now(), 'contact')
      RETURNING id::text`;
    conversationId = Number(rows[0]?.id);
  });

  it("counts her message once on the account's day — the same mid delivered again adds nothing (AN1, WC-4)", async () => {
    const countingService = new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies);
    const record = () =>
      countingService.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId: 'm_counted_once',
          kind: 'text',
          text: 'hello',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: null,
        },
        sentAt: new Date(),
      });
    await record();
    await record();
    const rows = await operatorQuery<Array<{ replies_received: number }>>`
      SELECT coalesce(sum(replies_received), 0)::int AS replies_received
      FROM app.instagram_analytics_day_counts
      WHERE organization_id = ${organizationId} AND channel_account_id = ${channelAccountId}`;
    expect(rows[0]?.replies_received).toBe(1);
  });

  it('her text counts as unread, her reaction after it does not (fix-mark-read-reactions AC-4)', async () => {
    const record = ({
      metaMessageId,
      isReaction,
    }: {
      metaMessageId: string;
      isReaction: boolean;
    }) =>
      service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId,
          kind: isReaction ? 'reaction' : 'text',
          text: isReaction ? null : 'hello',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: isReaction ? { emoji: 'love', target_meta_message_id: 'm_text' } : null,
        },
        sentAt: new Date(),
      });
    await record({ metaMessageId: 'm_text', isReaction: false });
    await record({ metaMessageId: 'm_reaction', isReaction: true });
    const rows = await operatorQuery<Array<{ unread_count: number }>>`
      SELECT unread_count FROM app.instagram_conversations WHERE id = ${conversationId}`;
    expect(rows[0]?.unread_count).toBe(1);
  });

  it('her edit replaces the text and marks it edited (WC-2)', async () => {
    const id = await insertMessage({
      metaMessageId: 'm_hers',
      senderType: 'contact',
      sentAgo: '5 minutes',
    });

    const result = await service.applyMessageChange({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      change: { type: 'edit', metaMessageId: 'm_hers', text: 'second text' },
      occurredAt: new Date(),
    });

    expect(result).toEqual({ isApplied: true, uploadPublicIdsToDelete: [] });
    expect(await message(id)).toMatchObject({ text: 'second text', is_edited: true });
  });

  it('her unsend erases the text and files and answers our copies to remove (WC-2)', async () => {
    const id = await insertMessage({
      metaMessageId: 'm_hers',
      senderType: 'contact',
      sentAgo: '5 minutes',
      attachments: [
        {
          type: 'image',
          upload_id: 'upl_aaaaaaaaaaaaaaaaaaaaa',
          meta_url: null,
          meta_url_expires_at: null,
        },
      ],
    });

    const result = await service.applyMessageChange({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      change: { type: 'unsent', metaMessageId: 'm_hers' },
      occurredAt: new Date(),
    });

    expect(result).toEqual({
      isApplied: true,
      uploadPublicIdsToDelete: ['upl_aaaaaaaaaaaaaaaaaaaaa'],
    });
    expect(await message(id)).toMatchObject({ text: null, is_unsent: true, attachments: [] });
    // A later edit of an unsent message changes nothing.
    await expect(
      service.applyMessageChange({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        change: { type: 'edit', metaMessageId: 'm_hers', text: 'back' },
        occurredAt: new Date(),
      }),
    ).resolves.toMatchObject({ isApplied: false });
  });

  it('her read receipt marks our messages up to the one she read seen, never hers (CV9)', async () => {
    const older = await insertMessage({
      metaMessageId: 'm_ours_1',
      senderType: 'automation',
      sentAgo: '10 minutes',
    });
    const read = await insertMessage({
      metaMessageId: 'm_ours_2',
      senderType: 'automation',
      sentAgo: '5 minutes',
    });
    const newer = await insertMessage({
      metaMessageId: 'm_ours_3',
      senderType: 'automation',
      sentAgo: '1 minute',
    });
    const hers = await insertMessage({
      metaMessageId: 'm_hers',
      senderType: 'contact',
      sentAgo: '7 minutes',
    });

    await service.applyMessageChange({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      change: { type: 'seen', metaMessageId: 'm_ours_2' },
      occurredAt: new Date(),
    });

    expect((await message(older))?.seen_at).not.toBeNull();
    expect((await message(read))?.seen_at).not.toBeNull();
    expect((await message(newer))?.seen_at).toBeNull();
    expect((await message(hers))?.seen_at).toBeNull();
  });

  it('a change to a message the inbox never held does nothing', async () => {
    await expect(
      service.applyMessageChange({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        change: { type: 'edit', metaMessageId: 'm_unknown', text: 'x' },
        occurredAt: new Date(),
      }),
    ).resolves.toEqual({ isApplied: false, uploadPublicIdsToDelete: [] });
  });

  it('an echo typed in the Instagram app takes the conversation (CV4, WC-4)', async () => {
    await service.recordInstagramAppMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactInstagramUserId: contact.instagram_user_id ?? '',
      metaMessageId: 'm_app',
      kind: 'text',
      attachments: [],
      text: 'typed in the app',
      sentAt: new Date(),
    });

    expect(await takenBy()).toBe('instagram_app');
  });

  it('an echo typed in the Instagram app takes nothing with the account’s hand-over off; the message is kept (feat-launch-ui-api-gaps 7-D4)', async () => {
    await operatorQuery`
      INSERT INTO app.instagram_account_settings (organization_id, channel_account_id,
        is_hand_over_enabled)
      VALUES (${organizationId}, ${channelAccountId}, false)`;

    await service.recordInstagramAppMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactInstagramUserId: contact.instagram_user_id ?? '',
      metaMessageId: 'm_app_off',
      kind: 'text',
      attachments: [],
      text: 'typed in the app',
      sentAt: new Date(),
    });

    expect(await takenBy()).toBeNull();
    const rows = await operatorQuery<Array<{ sender_type: string }>>`
      SELECT sender_type FROM app.instagram_conversation_messages
      WHERE meta_message_id = 'm_app_off'`;
    expect(rows).toEqual([{ sender_type: 'instagram_app' }]);
  });

  it('the echo of our reply still `sending` settles it sent and makes its change once: waiting on her, taken by the replier, one response (CV5, bug #42)', async () => {
    const countingService = new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies);
    // Her message a minute before our reply: the reply answers her.
    await operatorQuery`
      UPDATE app.instagram_conversations SET last_message_at = now() - interval '1 minute'
      WHERE id = ${conversationId}`;
    const replySentAt = new Date();
    await operatorQuery`
      INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
        instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
        sent_by_membership_id, send_status, sent_at)
      VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
        ${conversationId}, ${channelAccountId}, ${contact.id}, 'team_member', 'text', 'On its way',
        ${membershipId}, 'sending', ${replySentAt})`;
    const echo = () =>
      countingService.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId: 'm_our_reply',
        kind: 'text',
        attachments: [],
        text: 'On its way',
        sentAt: new Date(),
      });

    await echo();
    // Meta delivers the echo again: the reply is already settled, nothing more changes.
    await echo();

    const replies = await operatorQuery<
      Array<{ sender_type: string; send_status: string; meta_message_id: string | null }>
    >`SELECT sender_type, send_status, meta_message_id FROM app.instagram_conversation_messages
      WHERE instagram_conversation_id = ${conversationId}`;
    expect(replies).toEqual([
      { sender_type: 'team_member', send_status: 'sent', meta_message_id: 'm_our_reply' },
    ]);
    const [row] = await operatorQuery<
      Array<{
        state: string;
        taken_by: string | null;
        taken_by_membership_id: string | null;
        first_response_at: Date | null;
        last_message_sender_type: string;
      }>
    >`SELECT state, taken_by, taken_by_membership_id::text, first_response_at,
        last_message_sender_type
      FROM app.instagram_conversations WHERE id = ${conversationId}`;
    expect(row).toMatchObject({
      state: 'waiting_on_contact',
      taken_by: 'team_member',
      taken_by_membership_id: String(membershipId),
      last_message_sender_type: 'team_member',
    });
    expect(row?.first_response_at?.getTime()).toBe(replySentAt.getTime());
    const [counted] = await operatorQuery<Array<{ responses: number }>>`
      SELECT coalesce(sum(responses), 0)::int AS responses
      FROM app.instagram_analytics_day_counts
      WHERE organization_id = ${organizationId} AND channel_account_id = ${channelAccountId}`;
    expect(counted?.responses).toBe(1);
  });

  it('the echo of a reply whose member was removed before it settled takes nothing; the rest of its change stays (fix-lane-nine-edge-cases C5, #58)', async () => {
    await operatorQuery`
      INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
        instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
        sent_by_membership_id, send_status, sent_at)
      VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
        ${conversationId}, ${channelAccountId}, ${contact.id}, 'team_member', 'text', 'On its way',
        ${membershipId}, 'sending', now())`;
    // The member's removal commits while the reply is still `sending` (its release found nothing).
    await operatorQuery`
      UPDATE tenancy.memberships SET deleted_at = now(), updated_at = now()
      WHERE id = ${membershipId}`;

    await service.recordInstagramAppMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactInstagramUserId: contact.instagram_user_id ?? '',
      metaMessageId: 'm_our_reply',
      kind: 'text',
      attachments: [],
      text: 'On its way',
      sentAt: new Date(),
    });

    const [row] = await operatorQuery<
      Array<{
        state: string;
        taken_by: string | null;
        taken_by_membership_id: string | null;
        last_message_sender_type: string;
      }>
    >`SELECT state, taken_by, taken_by_membership_id::text, last_message_sender_type
      FROM app.instagram_conversations WHERE id = ${conversationId}`;
    expect(row).toEqual({
      state: 'waiting_on_contact',
      taken_by: null,
      taken_by_membership_id: null,
      last_message_sender_type: 'team_member',
    });
  });

  it('a member’s hold stays the member’s when the Instagram app echoes', async () => {
    await operatorQuery`
      UPDATE app.instagram_conversations
      SET taken_by = 'team_member', taken_by_membership_id = ${membershipId}, taken_at = now()
      WHERE id = ${conversationId}`;

    await service.recordInstagramAppMessage({
      databaseHandle: handle(),
      organizationId,
      channelAccountId,
      contactInstagramUserId: contact.instagram_user_id ?? '',
      metaMessageId: 'm_app',
      kind: 'text',
      attachments: [],
      text: 'typed in the app',
      sentAt: new Date(),
    });

    expect(await takenBy()).toBe('team_member');
  });

  /**
   * fix-lane-twelve-edge-cases C3 (#6, AF1–AF2, D18–D19): a message sent from the Instagram app keeps
   * its files and kind, and its file copy is answered as hers is; an echo matched as ours stores
   * nothing.
   */
  describe('the Instagram app’s files (fix-lane-twelve-edge-cases #6)', () => {
    function appMessage({
      metaMessageId,
      withPhoto,
    }: {
      metaMessageId: string;
      withPhoto: boolean;
    }) {
      return service.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId,
        kind: withPhoto ? 'image' : 'text',
        text: withPhoto ? null : 'typed in the app',
        attachments: withPhoto ? [metaPhoto()] : [],
        sentAt: new Date(),
      });
    }

    async function threadRows() {
      return operatorQuery<
        Array<{
          public_id: string;
          sender_type: string;
          kind: string;
          attachments: unknown[];
          sent_at: Date;
        }>
      >`SELECT public_id, sender_type, kind, attachments, sent_at
        FROM app.instagram_conversation_messages
        WHERE instagram_conversation_id = ${conversationId} ORDER BY id`;
    }

    it('a photo sent from the Instagram app is stored as a photo with its file on Meta’s link, and its copy is answered (AF2)', async () => {
      const copy = await appMessage({ metaMessageId: 'm_app_photo', withPhoto: true });

      const [row, ...others] = await threadRows();
      expect(others).toEqual([]);
      expect(row).toMatchObject({
        sender_type: 'instagram_app',
        kind: 'image',
        attachments: [metaPhoto()],
      });
      expect(copy).toEqual({ messagePublicId: row?.public_id, sentAt: row?.sent_at });
      // The same echo delivered again stores nothing and asks for no second copy.
      await expect(
        appMessage({ metaMessageId: 'm_app_photo', withPhoto: true }),
      ).resolves.toBeNull();
      expect(await threadRows()).toHaveLength(1);
    });

    it('a text sent from the Instagram app is a text and answers no copy (AF2)', async () => {
      await expect(
        appMessage({ metaMessageId: 'm_app_text', withPhoto: false }),
      ).resolves.toBeNull();

      expect(await threadRows()).toMatchObject([
        { sender_type: 'instagram_app', kind: 'text', attachments: [] },
      ]);
    });
  });

  /**
   * fix-lane-twelve-edge-cases C2 (#4, RE1–RE4, D15–D17): her newest reaction read for the message
   * she reacted to, and a reaction's emoji as the conversation's preview.
   */
  describe('her reaction (fix-lane-twelve-edge-cases #4)', () => {
    function recordReaction({
      emoji,
      targetMetaMessageId,
      sentAt,
    }: {
      emoji: string;
      targetMetaMessageId: string;
      sentAt: Date;
    }) {
      return service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId: null,
          kind: 'reaction',
          text: null,
          attachments: [],
          replyToMetaMessageId: null,
          reaction: { emoji, target_meta_message_id: targetMetaMessageId },
        },
        sentAt,
      });
    }

    const repository = () =>
      new InstagramConversationMessageRepository(
        getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
      );

    it('reads her newest reaction per message, never another conversation’s or one before the bound (RE2, AC2)', async () => {
      const now = Date.now();
      await recordReaction({
        emoji: '😮',
        targetMetaMessageId: 'm_hearted',
        sentAt: new Date(now - 60_000),
      });
      await recordReaction({ emoji: '❤️', targetMetaMessageId: 'm_hearted', sentAt: new Date(now) });
      await recordReaction({
        emoji: '👍',
        targetMetaMessageId: 'm_old',
        sentAt: new Date(now - 3 * 60 * 60 * 1000),
      });
      // Another contact's conversation on the account, with her reaction to the same Meta id.
      const account = await operatorQuery<Array<{ id: string }>>`
        SELECT id::text FROM app.instagram_accounts WHERE channel_account_id = ${channelAccountId}`;
      const otherContact = await insertContact({
        organizationId,
        instagramAccountId: Number(account[0]?.id),
      });
      const otherRows = await operatorQuery<Array<{ id: string }>>`
        INSERT INTO app.instagram_conversations (public_id, organization_id, channel_account_id,
          contact_id, last_message_at, last_message_sender_type)
        VALUES (${generatePublicId('instagramConversation')}, ${organizationId}, ${channelAccountId},
          ${otherContact.id}, now(), 'contact')
        RETURNING id::text`;
      await operatorQuery`
        INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
          instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, reaction,
          sent_at)
        VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
          ${Number(otherRows[0]?.id)}, ${channelAccountId}, ${otherContact.id}, 'contact', 'reaction',
          ${JSON.stringify({ emoji: '😡', target_meta_message_id: 'm_other' })}::jsonb, now())`;

      const reactions = await repository().findContactReactions({
        organizationId,
        conversationId,
        targetMetaMessageIds: ['m_hearted', 'm_old', 'm_other', 'm_none'],
        since: new Date(now - 60 * 60 * 1000),
      });

      expect(reactions).toEqual(new Map([['m_hearted', '❤️']]));
      await expect(
        repository().findContactReactions({
          organizationId,
          conversationId,
          targetMetaMessageIds: [],
          since: new Date(now),
        }),
      ).resolves.toEqual(new Map());
    });

    it('reads her newest reaction across month parts: a target from an earlier month, reacted to then and now (RE2, R2 review)', async () => {
      const now = Date.now();
      const lastMonth = new Date(now - 35 * 24 * 60 * 60 * 1000);
      await recordReaction({
        emoji: '😮',
        targetMetaMessageId: 'm_last_month',
        sentAt: new Date(lastMonth.getTime() + 60_000),
      });
      await recordReaction({
        emoji: '❤️',
        targetMetaMessageId: 'm_last_month',
        sentAt: new Date(now),
      });

      const reactions = await repository().findContactReactions({
        organizationId,
        conversationId,
        targetMetaMessageIds: ['m_last_month'],
        since: lastMonth,
      });

      expect(reactions).toEqual(new Map([['m_last_month', '❤️']]));
    });

    it('her reaction as the newest message: kind reaction, preview its emoji, no unread (RE4, AC2)', async () => {
      await recordReaction({ emoji: '❤️', targetMetaMessageId: 'm_hearted', sentAt: new Date() });

      const [row] = await operatorQuery<
        Array<{
          last_message_sender_type: string;
          last_message_preview: string | null;
          unread_count: number;
        }>
      >`SELECT last_message_sender_type, last_message_preview, unread_count
        FROM app.instagram_conversations WHERE id = ${conversationId}`;
      expect(row).toEqual({
        last_message_sender_type: 'contact',
        last_message_preview: '❤️',
        unread_count: 0,
      });
    });
  });

  /**
   * fix-lane-twelve-edge-cases C1 (#1, D12–D14): a late echo of a team reply settled `failed` with a
   * maybe-delivered reason confirms it — never an Instagram-app copy, never the Instagram app's take.
   */
  describe('a late echo of a maybe-delivered failed reply (fix-lane-twelve-edge-cases #1)', () => {
    const countingService = new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies);

    async function insertFailedReply({
      text,
      kind = 'text',
      failureReason,
      sentAt,
      sendStatus = 'failed',
    }: {
      text: string | null;
      kind?: 'text' | 'image';
      failureReason: string | null;
      sentAt: Date;
      sendStatus?: 'failed' | 'sending';
    }): Promise<void> {
      await operatorQuery`
        INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
          instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
          sent_by_membership_id, send_status, failure_reason, sent_at)
        VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
          ${conversationId}, ${channelAccountId}, ${contact.id}, 'team_member', ${kind}, ${text},
          ${membershipId}, ${sendStatus}, ${failureReason}, ${sentAt})`;
    }

    function lateEcho({
      metaMessageId,
      text,
      sentAt,
    }: {
      metaMessageId: string;
      text: string | null;
      sentAt: Date;
    }): Promise<unknown> {
      // An echo without text is a photo's: its kind and its file, as the echo reader reads it.
      return countingService.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId,
        kind: text === null ? 'image' : 'text',
        text,
        attachments: text === null ? [metaPhoto()] : [],
        sentAt,
      });
    }

    async function threadMessages() {
      return operatorQuery<
        Array<{
          sender_type: string;
          send_status: string | null;
          failure_reason: string | null;
          meta_message_id: string | null;
        }>
      >`SELECT sender_type, send_status, failure_reason, meta_message_id
        FROM app.instagram_conversation_messages
        WHERE instagram_conversation_id = ${conversationId} ORDER BY sent_at, id`;
    }

    async function responses(): Promise<number> {
      const [counted] = await operatorQuery<Array<{ responses: number }>>`
        SELECT coalesce(sum(responses), 0)::int AS responses
        FROM app.instagram_analytics_day_counts
        WHERE organization_id = ${organizationId} AND channel_account_id = ${channelAccountId}`;
      return counted?.responses ?? 0;
    }

    beforeEach(async () => {
      // Her message a minute before our reply: the reply answers her.
      await operatorQuery`
        UPDATE app.instagram_conversations SET last_message_at = now() - interval '1 minute'
        WHERE id = ${conversationId}`;
    });

    it('a `no_answer` reply its echo comes after turns sent with the echo’s id; no app copy; the accepted change once — waiting on her, taken by the replier, one response (AC1)', async () => {
      const replySentAt = new Date();
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'no_answer',
        sentAt: replySentAt,
      });
      const echo = () =>
        lateEcho({ metaMessageId: 'm_late_echo', text: 'On its way', sentAt: new Date() });

      await echo();
      // Meta delivers the echo again: the reply is already confirmed, nothing more changes.
      await echo();

      expect(await threadMessages()).toEqual([
        {
          sender_type: 'team_member',
          send_status: 'sent',
          failure_reason: null,
          meta_message_id: 'm_late_echo',
        },
      ]);
      const [row] = await operatorQuery<
        Array<{
          state: string;
          taken_by: string | null;
          taken_by_membership_id: string | null;
          first_response_at: Date | null;
          last_message_sender_type: string;
        }>
      >`SELECT state, taken_by, taken_by_membership_id::text, first_response_at,
          last_message_sender_type
        FROM app.instagram_conversations WHERE id = ${conversationId}`;
      expect(row).toMatchObject({
        state: 'waiting_on_contact',
        taken_by: 'team_member',
        taken_by_membership_id: String(membershipId),
        last_message_sender_type: 'team_member',
      });
      expect(row?.first_response_at?.getTime()).toBe(replySentAt.getTime());
      expect(await responses()).toBe(1);
    });

    it('a `worker_lost` file reply is confirmed by its echo without text; with the hand-over off nothing is taken (AC1)', async () => {
      await operatorQuery`
        INSERT INTO app.instagram_account_settings (organization_id, channel_account_id,
          is_hand_over_enabled)
        VALUES (${organizationId}, ${channelAccountId}, false)`;
      await insertFailedReply({
        text: null,
        kind: 'image',
        failureReason: 'worker_lost',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_late_photo', text: null, sentAt: new Date() });

      expect(await threadMessages()).toEqual([
        {
          sender_type: 'team_member',
          send_status: 'sent',
          failure_reason: null,
          meta_message_id: 'm_late_photo',
        },
      ]);
      const [row] = await operatorQuery<Array<{ state: string; taken_by: string | null }>>`
        SELECT state, taken_by FROM app.instagram_conversations WHERE id = ${conversationId}`;
      expect(row).toEqual({ state: 'waiting_on_contact', taken_by: null });
      expect(await responses()).toBe(1);
    });

    it('a held conversation keeps its holder when a late echo confirms the reply (AC1)', async () => {
      await operatorQuery`
        UPDATE app.instagram_conversations
        SET taken_by = 'team_member', taken_by_membership_id = ${membershipId}, taken_at = now()
        WHERE id = ${conversationId}`;
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'no_answer',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_late_held', text: 'On its way', sentAt: new Date() });

      expect(await takenBy()).toBe('team_member');
      expect((await threadMessages()).map((message) => message.sender_type)).toEqual([
        'team_member',
      ]);
    });

    it('an echo with other text is the Instagram app’s message; the failed reply stays failed (AC1)', async () => {
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'no_answer',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_typed', text: 'typed in the app', sentAt: new Date() });

      expect(await threadMessages()).toEqual([
        {
          sender_type: 'team_member',
          send_status: 'failed',
          failure_reason: 'no_answer',
          meta_message_id: null,
        },
        {
          sender_type: 'instagram_app',
          send_status: null,
          failure_reason: null,
          meta_message_id: 'm_typed',
        },
      ]);
      expect(await takenBy()).toBe('instagram_app');
      expect(await responses()).toBe(0);
    });

    it('a reply Meta refused is never matched, even by an echo with its text (AC1)', async () => {
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'window_closed',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_same_text', text: 'On its way', sentAt: new Date() });

      expect((await threadMessages()).map((message) => message.send_status)).toEqual([
        'failed',
        null,
      ]);
      expect(await takenBy()).toBe('instagram_app');
    });

    it('a failed photo reply with a caption confirmed by its file’s echo saves text_not_sent — its caption never left (D28)', async () => {
      await insertFailedReply({
        text: 'Here is your order',
        kind: 'image',
        failureReason: 'no_answer',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_late_captioned', text: null, sentAt: new Date() });

      expect(await threadMessages()).toEqual([
        {
          sender_type: 'team_member',
          send_status: 'sent',
          failure_reason: 'text_not_sent',
          meta_message_id: 'm_late_captioned',
        },
      ]);
    });

    it('the caption’s late echo of a reply its file’s echo saved text_not_sent clears the reason — no app copy, the change once (D35)', async () => {
      await insertFailedReply({
        text: 'Here is your order',
        kind: 'image',
        failureReason: 'worker_lost',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_late_file', text: null, sentAt: new Date() });
      await lateEcho({
        metaMessageId: 'm_late_caption',
        text: 'Here is your order',
        sentAt: new Date(),
      });

      expect(await threadMessages()).toEqual([
        {
          sender_type: 'team_member',
          send_status: 'sent',
          failure_reason: null,
          meta_message_id: 'm_late_file',
        },
      ]);
      expect(await takenBy()).toBe('team_member');
      expect(await responses()).toBe(1);
    });

    it('a retyped reply’s echo settles the new reply still `sending`, never the failed one with the same text — one reply sent, the change once (D34)', async () => {
      // The failed reply 30 seconds ago; the team member typed its text again as a new reply.
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'no_answer',
        sentAt: new Date(Date.now() - 30_000),
      });
      await insertFailedReply({
        text: 'On its way',
        failureReason: null,
        sendStatus: 'sending',
        sentAt: new Date(),
      });

      await lateEcho({ metaMessageId: 'm_retyped', text: 'On its way', sentAt: new Date() });

      expect(await threadMessages()).toEqual([
        {
          sender_type: 'team_member',
          send_status: 'failed',
          failure_reason: 'no_answer',
          meta_message_id: null,
        },
        {
          sender_type: 'team_member',
          send_status: 'sent',
          failure_reason: null,
          meta_message_id: 'm_retyped',
        },
      ]);
      expect(await responses()).toBe(1);
    });

    it('a reply confirmed late after a newer reply never moves the team and response times back (D29)', async () => {
      const olderReplyAt = new Date(Date.now() - 30_000);
      const newerReplyAt = new Date();
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'no_answer',
        sentAt: olderReplyAt,
      });
      // A newer reply Instagram took since: the conversation's times are its.
      await operatorQuery`
        UPDATE app.instagram_conversations
        SET last_message_at = ${newerReplyAt}, last_message_sender_type = 'team_member',
          last_team_message_at = ${newerReplyAt}, last_response_at = ${newerReplyAt},
          first_response_at = ${newerReplyAt}, state = 'waiting_on_contact'
        WHERE id = ${conversationId}`;

      await lateEcho({ metaMessageId: 'm_late_older', text: 'On its way', sentAt: olderReplyAt });

      const [row] = await operatorQuery<
        Array<{
          last_team_message_at: Date;
          last_response_at: Date;
          last_message_at: Date;
        }>
      >`SELECT last_team_message_at, last_response_at, last_message_at
        FROM app.instagram_conversations WHERE id = ${conversationId}`;
      expect(row?.last_team_message_at.getTime()).toBe(newerReplyAt.getTime());
      expect(row?.last_response_at.getTime()).toBe(newerReplyAt.getTime());
      expect(row?.last_message_at.getTime()).toBe(newerReplyAt.getTime());
      expect((await threadMessages())[0]?.send_status).toBe('sent');
    });

    it('a failed reply older than the echo’s two minutes is never matched (AC1)', async () => {
      await insertFailedReply({
        text: 'On its way',
        failureReason: 'no_answer',
        sentAt: new Date(Date.now() - 3 * 60 * 1000),
      });

      await lateEcho({ metaMessageId: 'm_too_late', text: 'On its way', sentAt: new Date() });

      expect((await threadMessages()).map((message) => message.sender_type)).toEqual([
        'team_member',
        'instagram_app',
      ]);
    });
  });

  /**
   * fix-inbox-truth-and-handover R2 (bug #2, IL1): the chat list's line follows an unsend and an
   * edit of the newest message, and only of the newest.
   */
  describe('the list line follows an unsend and an edit (fix-inbox-truth-and-handover #2)', () => {
    function receive({
      metaMessageId,
      text,
      sentAt,
    }: Record<'metaMessageId' | 'text', string> & { sentAt: Date }) {
      return service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          kind: 'text',
          metaMessageId,
          text,
          attachments: [],
          replyToMetaMessageId: null,
          reaction: null,
        },
        sentAt,
      });
    }

    function change(
      input: { metaMessageId: string } & (
        | { type: 'unsent' }
        | { type: 'edit'; text: string | null }
      ),
    ) {
      return service.applyMessageChange({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        change: input,
        occurredAt: new Date(),
      });
    }

    async function listLine(): Promise<unknown> {
      const [row] = await operatorQuery<Array<{ public_id: string }>>`
        SELECT public_id FROM app.instagram_conversations WHERE id = ${conversationId}`;
      const view = await new InstagramConversationRepository(
        getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
      ).findViewByPublicId({ organizationId, conversationPublicId: row?.public_id ?? '' });
      if (view === null) throw new Error('the conversation is gone');
      const { preview, is_unsent, sender_type } = serializeInstagramConversation({
        row: view,
        now: new Date(),
      }).last_message;
      return { preview, is_unsent, sender_type };
    }

    async function storedPreview(): Promise<string | null | undefined> {
      const [row] = await operatorQuery<Array<{ last_message_preview: string | null }>>`
        SELECT last_message_preview FROM app.instagram_conversations WHERE id = ${conversationId}`;
      return row?.last_message_preview;
    }

    const later = (seconds: number) => new Date(Date.now() + seconds * 1000);

    it('drops the words of the newest message she takes back, in the row too', async () => {
      await receive({
        metaMessageId: 'm_secret',
        text: 'My card PIN is 4321 secret',
        sentAt: later(1),
      });

      await change({ type: 'unsent', metaMessageId: 'm_secret' });

      expect(await listLine()).toEqual({ preview: null, is_unsent: true, sender_type: 'contact' });
      expect(await storedPreview()).toBeNull();
    });

    it('shows the new words of the newest message she edits, cut as any preview', async () => {
      await receive({ metaMessageId: 'm_size', text: 'I want size M', sentAt: later(1) });

      await change({ type: 'edit', metaMessageId: 'm_size', text: 'Sorry I want size XL' });
      expect(await listLine()).toEqual({
        preview: 'Sorry I want size XL',
        is_unsent: false,
        sender_type: 'contact',
      });

      await change({ type: 'edit', metaMessageId: 'm_size', text: 'é'.repeat(300) });
      expect(await storedPreview()).toBe('é'.repeat(200));
    });

    it.each([{ type: 'unsent' as const }, { type: 'edit' as const, text: 'changed later' }])(
      'leaves the line alone when an older message changes ($type)',
      async (older) => {
        await receive({ metaMessageId: 'm_old', text: 'old message', sentAt: later(1) });
        await receive({ metaMessageId: 'm_new', text: 'newest message', sentAt: later(2) });

        await change({ ...older, metaMessageId: 'm_old' });

        expect(await listLine()).toEqual({
          preview: 'newest message',
          is_unsent: false,
          sender_type: 'contact',
        });
      },
    );

    it('a new message after the unsend takes the line again', async () => {
      await receive({ metaMessageId: 'm_gone', text: 'oops', sentAt: later(1) });
      await change({ type: 'unsent', metaMessageId: 'm_gone' });

      await receive({ metaMessageId: 'm_next', text: 'What is the price?', sentAt: later(2) });

      expect(await listLine()).toMatchObject({ preview: 'What is the price?', is_unsent: false });
    });
  });

  /**
   * fix-inbox-truth-and-handover R1 (bug #1, IE1–IE2): an echo is the team's reply only by Meta's id
   * or by its words; anything else is the owner's message and is kept.
   */
  describe('an echo is ours only by its id or its words (fix-inbox-truth-and-handover #1)', () => {
    const service = new InstagramConversationMessageService({
      dayCounts: addAnalyticsDayCounts,
    } as unknown as InstagramConversationMessageServiceDependencies);
    const ourPhoto = (fileMetaMessageId?: string) => [
      {
        type: 'image',
        upload_id: 'upl_ours',
        meta_url: null,
        meta_url_expires_at: null,
        ...(fileMetaMessageId === undefined ? {} : { meta_message_id: fileMetaMessageId }),
      },
    ];

    async function insertReply({
      text,
      kind,
      sendStatus,
      metaMessageId = null,
      attachments = [],
    }: {
      text: string | null;
      kind: 'text' | 'image';
      sendStatus: 'sending' | 'sent';
      metaMessageId?: string | null;
      attachments?: unknown[];
    }): Promise<void> {
      await operatorQuery`
        INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
          instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
          attachments, sent_by_membership_id, send_status, meta_message_id, sent_at)
        VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
          ${conversationId}, ${channelAccountId}, ${contact.id}, 'team_member', ${kind}, ${text},
          ${JSON.stringify(attachments)}::jsonb, ${membershipId}, ${sendStatus}, ${metaMessageId},
          now() - interval '20 seconds')`;
    }

    function echo({
      metaMessageId,
      text,
    }: {
      metaMessageId: string;
      text: string | null;
    }): Promise<unknown> {
      return service.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId,
        kind: text === null ? 'image' : 'text',
        text,
        attachments: text === null ? [metaPhoto()] : [],
        sentAt: new Date(),
      });
    }

    async function thread() {
      return operatorQuery<
        Array<{
          sender_type: string;
          text: string | null;
          send_status: string | null;
          meta_message_id: string | null;
        }>
      >`SELECT sender_type, text, send_status, meta_message_id
        FROM app.instagram_conversation_messages
        WHERE instagram_conversation_id = ${conversationId} AND sender_type <> 'contact'
        ORDER BY sent_at, id`;
    }

    it.each([
      { owner: 'words', text: 'Price is 1500 rupees, free delivery' },
      { owner: 'a photo', text: null },
    ])('keeps $owner the owner sends from the phone right after a team photo', async ({ text }) => {
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sent',
        metaMessageId: 'm_team_photo',
        attachments: ourPhoto('m_team_photo'),
      });

      await echo({ metaMessageId: 'm_owner', text });
      // Meta delivers it again: still once.
      await echo({ metaMessageId: 'm_owner', text });

      expect(await thread()).toEqual([
        {
          sender_type: 'team_member',
          text: null,
          send_status: 'sent',
          meta_message_id: 'm_team_photo',
        },
        { sender_type: 'instagram_app', text, send_status: null, meta_message_id: 'm_owner' },
      ]);
    });

    it('keeps the owner’s words while a team photo is still being sent, and leaves the photo `sending`', async () => {
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await echo({ metaMessageId: 'm_owner', text: 'only 2 left!' });

      expect(await thread()).toMatchObject([
        { sender_type: 'team_member', send_status: 'sending', meta_message_id: null },
        { sender_type: 'instagram_app', text: 'only 2 left!' },
      ]);
    });

    /** Settles the reply `sending` as Meta's answer does, through the real settlement. */
    async function answer({
      metaMessageId,
      fileMetaMessageId = null,
      failureReason = null,
    }: {
      metaMessageId: string | null;
      fileMetaMessageId?: string | null;
      failureReason?: string | null;
    }): Promise<void> {
      const [reply] = await operatorQuery<
        Array<{ id: string; text: string | null; sent_at: Date; public_id: string }>
      >`SELECT message.id::text, message.text, message.sent_at, organization.public_id
        FROM app.instagram_conversation_messages AS message
        INNER JOIN tenancy.organizations AS organization ON organization.id = message.organization_id
        WHERE message.instagram_conversation_id = ${conversationId}
          AND message.sender_type = 'team_member'
        ORDER BY message.id LIMIT 1`;
      const conversation = await new InstagramConversationRepository(
        getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
      ).lockById({ organizationId, conversationId });
      const settle = (
        service as unknown as { settleTeamReply(input: unknown): Promise<boolean> }
      ).settleTeamReply.bind(service);
      const isSettled = await settle({
        scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: reply?.public_id ?? '' }),
        key: { organizationId, messageId: Number(reply?.id), sentAt: reply?.sent_at },
        conversation,
        settlement: {
          sendStatus: metaMessageId === null ? 'failed' : 'sent',
          metaMessageId,
          fileMetaMessageId,
          failureReason,
        },
        isFileReply: true,
        accepted: {
          membershipId,
          text: reply?.text,
          sentAt: reply?.sent_at,
          isHandOverEnabled: true,
        },
      });
      expect(isSettled).toBe(true);
    }

    /** Her message a minute ago, the newest: the reply answers it. */
    async function sheAsked(): Promise<void> {
      await insertMessage({
        metaMessageId: 'm_question',
        senderType: 'contact',
        sentAgo: '1 minute',
      });
      await operatorQuery`
        UPDATE app.instagram_conversations SET state = 'waiting_on_us', last_message_preview = 'first text',
          last_message_at = (SELECT max(sent_at) FROM app.instagram_conversation_messages
            WHERE instagram_conversation_id = ${conversationId})
        WHERE id = ${conversationId}`;
    }

    async function responses(): Promise<number> {
      const [counted] = await operatorQuery<Array<{ responses: number }>>`
        SELECT coalesce(sum(responses), 0)::int AS responses
        FROM app.instagram_analytics_day_counts WHERE organization_id = ${organizationId}`;
      return counted?.responses ?? 0;
    }

    async function conversationNow() {
      const [row] = await operatorQuery<
        Array<{
          state: string;
          taken_by: string | null;
          last_message_sender_type: string;
          last_message_preview: string | null;
        }>
      >`SELECT state, taken_by, last_message_sender_type, last_message_preview
        FROM app.instagram_conversations WHERE id = ${conversationId}`;
      return row;
    }

    it('keeps the owner’s message at once while a reply with other words is being sent; the reply’s own answer settles the reply', async () => {
      await sheAsked();
      await insertReply({ text: 'Yes, red is in stock', kind: 'text', sendStatus: 'sending' });

      await echo({ metaMessageId: 'm_owner', text: 'only 2 left!' });
      await answer({ metaMessageId: 'm_team' });
      await echo({ metaMessageId: 'm_team', text: 'Yes, red is in stock' });

      expect(await thread()).toMatchObject([
        {
          sender_type: 'team_member',
          text: 'Yes, red is in stock',
          send_status: 'sent',
          meta_message_id: 'm_team',
        },
        { sender_type: 'instagram_app', text: 'only 2 left!', meta_message_id: 'm_owner' },
      ]);
      // The owner wrote after the reply, but she wrote nothing since: it is her turn, one response.
      expect(await conversationNow()).toMatchObject({
        state: 'waiting_on_contact',
        last_message_preview: 'only 2 left!',
      });
      expect(await responses()).toBe(1);
    });

    it('a photo’s copy that comes before its answer is gone once the answer names it: one photo, the line and the take the reply’s (IE3)', async () => {
      await sheAsked();
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await echo({ metaMessageId: 'm_team_photo', text: null });
      // Not told yet: the photo is kept, the line and the holder stay as they were.
      expect(await conversationNow()).toMatchObject({
        state: 'waiting_on_us',
        taken_by: null,
        last_message_preview: 'first text',
      });
      await answer({ metaMessageId: 'm_team_photo', fileMetaMessageId: 'm_team_photo' });
      await echo({ metaMessageId: 'm_team_photo', text: null });

      expect(await thread()).toEqual([
        {
          sender_type: 'team_member',
          text: null,
          send_status: 'sent',
          meta_message_id: 'm_team_photo',
        },
      ]);
      expect(await responses()).toBe(1);
      expect(await conversationNow()).toEqual({
        state: 'waiting_on_contact',
        taken_by: 'team_member',
        last_message_sender_type: 'team_member',
        last_message_preview: null,
      });
    });

    it('two photos in the same seconds: only the team’s own copy goes, the owner’s photo stays', async () => {
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await echo({ metaMessageId: 'm_owner', text: null });
      await echo({ metaMessageId: 'm_team_photo', text: null });
      await answer({ metaMessageId: 'm_team_photo', fileMetaMessageId: 'm_team_photo' });

      expect(await thread()).toMatchObject([
        { sender_type: 'team_member', meta_message_id: 'm_team_photo', send_status: 'sent' },
        { sender_type: 'instagram_app', meta_message_id: 'm_owner' },
      ]);
      // The owner's photo is the newest: it is the line, and the member who answered holds the chat.
      expect(await conversationNow()).toMatchObject({
        last_message_sender_type: 'instagram_app',
        taken_by: 'team_member',
      });
    });

    it.each([false, true])(
      'a photo the owner sent while a team photo was on its way shows and takes the chat once that photo fails (she wrote after it: %s)',
      async (didSheWriteAfter) => {
        await sheAsked();
        await insertReply({
          text: null,
          kind: 'image',
          sendStatus: 'sending',
          attachments: ourPhoto(),
        });
        await echo({ metaMessageId: 'm_owner', text: null });
        if (didSheWriteAfter) {
          await service.recordInboundMessage({
            databaseHandle: handle(),
            organizationId,
            channelAccountId,
            contactId: contact.id,
            message: {
              kind: 'text',
              metaMessageId: 'm_hers',
              text: 'Hello?',
              attachments: [],
              replyToMetaMessageId: null,
              reaction: null,
            },
            sentAt: new Date(Date.now() + 1_000),
          });
        }

        await answer({ metaMessageId: null, failureReason: 'bad_text' });

        expect(await conversationNow()).toMatchObject({
          taken_by: 'instagram_app',
          last_message_sender_type: didSheWriteAfter ? 'contact' : 'instagram_app',
        });
      },
    );

    it('a reply confirmed late, after a newer reply and the owner’s message, counts no second response', async () => {
      await sheAsked();
      await insertReply({ text: 'On its way', kind: 'text', sendStatus: 'sending' });
      await operatorQuery`
        UPDATE app.instagram_conversation_messages SET send_status = 'failed', failure_reason = 'no_answer'
        WHERE instagram_conversation_id = ${conversationId} AND sender_type = 'team_member'`;
      await operatorQuery`
        INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
          instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
          sent_by_membership_id, send_status, meta_message_id, sent_at)
        VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
          ${conversationId}, ${channelAccountId}, ${contact.id}, 'team_member', 'text', 'Second',
          ${membershipId}, 'sent', 'm_second', now() - interval '10 seconds')`;
      await echo({ metaMessageId: 'm_owner', text: 'I called her' });
      await operatorQuery`
        UPDATE app.instagram_conversations SET state = 'closed' WHERE id = ${conversationId}`;

      await echo({ metaMessageId: 'm_first', text: 'On its way' });

      expect(await responses()).toBe(0);
      expect((await conversationNow())?.state).toBe('closed');
    });

    it('knows its own reply when Instagram trims the spaces around it', async () => {
      await insertReply({ text: 'On its way \n', kind: 'text', sendStatus: 'sending' });

      await echo({ metaMessageId: 'm_team', text: 'On its way' });

      expect(await thread()).toMatchObject([
        { sender_type: 'team_member', send_status: 'sent', meta_message_id: 'm_team' },
      ]);
    });

    it.each(['closed', 'answered', 'shown before'] as const)(
      'a chat %s is not taken back for the owner’s photo when a team photo fails later',
      async (what) => {
        await sheAsked();
        const isShownBefore = what === 'shown before';
        if (isShownBefore) await echo({ metaMessageId: 'm_owner', text: null });
        await insertReply({
          text: null,
          kind: 'image',
          sendStatus: 'sending',
          attachments: ourPhoto(),
        });
        if (!isShownBefore) await echo({ metaMessageId: 'm_owner', text: null });
        if (what === 'answered') {
          await operatorQuery`
            INSERT INTO app.instagram_conversation_messages (public_id, organization_id,
              instagram_conversation_id, channel_account_id, contact_id, sender_type, kind, text,
              send_status, meta_message_id, sent_at)
            VALUES (${generatePublicId('instagramConversationMessage')}, ${organizationId},
              ${conversationId}, ${channelAccountId}, ${contact.id}, 'team_member', 'text', 'Done',
              'sent', 'm_done', now() + interval '1 second')`;
        }
        // A member released it meanwhile (closing releases too).
        await operatorQuery`
          UPDATE app.instagram_conversations SET taken_by = NULL, taken_at = NULL,
            state = ${what === 'closed' ? 'closed' : 'open'} WHERE id = ${conversationId}`;

        await answer({ metaMessageId: null, failureReason: 'bad_text' });

        expect((await conversationNow())?.taken_by).toBeNull();
      },
    );

    it('a photo Instagram delivers late, sent well before the team photo, is the owner’s at once', async () => {
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await service.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId: 'm_owner_late',
        kind: 'image',
        attachments: ourPhoto(),
        text: null,
        sentAt: new Date(Date.now() - 10 * 60_000),
      });

      expect((await conversationNow())?.taken_by).toBe('instagram_app');
    });

    it.each(['automation', 'broadcast'] as const)(
      'a reply an %s message overtook while it was being sent still answers her (bug #4)',
      async (senderType) => {
        await sheAsked();
        await insertReply({ text: 'On its way', kind: 'text', sendStatus: 'sending' });
        await insertMessage({ metaMessageId: 'm_automation', senderType, sentAgo: '0 seconds' });
        await operatorQuery`
          UPDATE app.instagram_conversation_messages SET sent_at = now() + interval '1 second'
          WHERE meta_message_id = 'm_automation'`;
        await operatorQuery`
          UPDATE app.instagram_conversations SET last_message_sender_type = ${senderType},
            last_message_at = now() + interval '1 second' WHERE id = ${conversationId}`;

        await answer({ metaMessageId: 'm_team' });

        expect(await conversationNow()).toMatchObject({
          state: 'waiting_on_contact',
          taken_by: 'team_member',
          last_message_sender_type: senderType,
        });
        expect(await responses()).toBe(1);
      },
    );

    it('stops her automation when the photo reply failed between the echo’s check and its lock (bug #4)', async () => {
      const handOverPort = vi.fn(async () => 1);
      const stopping = new InstagramConversationMessageService({
        dayCounts: addAnalyticsDayCounts,
        handOverPort,
      } as unknown as InstagramConversationMessageServiceDependencies);
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });
      await operatorQuery`
        UPDATE app.instagram_conversation_messages SET send_status = 'failed', failure_reason = 'no_answer'
        WHERE instagram_conversation_id = ${conversationId} AND sender_type = 'team_member'`;
      const check = vi
        .spyOn(InstagramConversationMessageRepository.prototype, 'hasTeamReplyToSettle')
        .mockResolvedValueOnce(false);

      await stopping.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId: 'm_team_photo',
        kind: 'image',
        attachments: ourPhoto(),
        text: null,
        sentAt: new Date(),
      });
      check.mockRestore();

      expect(handOverPort).toHaveBeenCalledTimes(1);
      expect(await thread()).toMatchObject([{ sender_type: 'team_member', send_status: 'sent' }]);
    });

    it('a hold the owner already had survives an early copy of a team photo', async () => {
      await echo({ metaMessageId: 'm_owner_before', text: 'I will help her' });
      await operatorQuery`
        UPDATE app.instagram_conversation_messages SET sent_at = now() - interval '1 minute'
        WHERE meta_message_id = 'm_owner_before'`;
      await operatorQuery`
        UPDATE app.instagram_conversations SET last_message_at = now() - interval '1 minute'
        WHERE id = ${conversationId}`;
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await echo({ metaMessageId: 'm_team_photo', text: null });
      await answer({ metaMessageId: 'm_team_photo', fileMetaMessageId: 'm_team_photo' });

      expect((await conversationNow())?.taken_by).toBe('instagram_app');
    });

    it('a photo and caption reply whose caption’s echo settled it first still ends one message, and the owner’s next photo stays', async () => {
      await sheAsked();
      await insertReply({
        text: 'Here is the bag',
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await echo({ metaMessageId: 'm_file', text: null });
      await echo({ metaMessageId: 'm_caption', text: 'Here is the bag' });
      await answer({ metaMessageId: 'm_caption', fileMetaMessageId: 'm_file' });
      expect(await thread()).toHaveLength(1);
      expect(await responses()).toBe(1);
      expect(await conversationNow()).toMatchObject({
        state: 'waiting_on_contact',
        taken_by: 'team_member',
        last_message_sender_type: 'team_member',
        last_message_preview: 'Here is the bag',
      });

      await echo({ metaMessageId: 'm_owner', text: null });
      expect(await thread()).toMatchObject([
        { sender_type: 'team_member' },
        { sender_type: 'instagram_app', meta_message_id: 'm_owner' },
      ]);
    });

    it.each([null, 'Here is the bag'])(
      'after a late echo confirmed a `no_answer` photo (caption %s), the owner’s next photo stays',
      async (text) => {
        await insertReply({
          text,
          kind: 'image',
          sendStatus: 'sending',
          attachments: ourPhoto(),
        });
        await operatorQuery`
          UPDATE app.instagram_conversation_messages
          SET send_status = 'failed', failure_reason = 'no_answer'
          WHERE instagram_conversation_id = ${conversationId}`;

        await echo({ metaMessageId: 'm_file', text: null });
        await echo({ metaMessageId: 'm_owner', text: null });

        expect(await thread()).toMatchObject([
          { sender_type: 'team_member', send_status: 'sent', meta_message_id: 'm_file' },
          { sender_type: 'instagram_app', meta_message_id: 'm_owner' },
        ]);
      },
    );

    it('a voice note of the owner never confirms a photo that may not have arrived', async () => {
      await insertReply({
        text: null,
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });
      await operatorQuery`
        UPDATE app.instagram_conversation_messages
        SET send_status = 'failed', failure_reason = 'no_answer'
        WHERE instagram_conversation_id = ${conversationId}`;

      await service.recordInstagramAppMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactInstagramUserId: contact.instagram_user_id ?? '',
        metaMessageId: 'm_voice',
        kind: 'audio',
        text: null,
        attachments: [{ ...metaPhoto(), type: 'audio' }],
        sentAt: new Date(),
      });

      expect(await thread()).toMatchObject([
        { sender_type: 'team_member', send_status: 'failed' },
        { sender_type: 'instagram_app', meta_message_id: 'm_voice' },
      ]);
    });

    it('takes both messages of one photo and caption reply as the reply, and the owner’s next photo as the owner’s', async () => {
      await insertReply({
        text: 'Here is the bag',
        kind: 'image',
        sendStatus: 'sent',
        metaMessageId: 'm_caption',
        attachments: ourPhoto('m_file'),
      });

      await echo({ metaMessageId: 'm_file', text: null });
      await echo({ metaMessageId: 'm_caption', text: 'Here is the bag' });
      expect(await thread()).toHaveLength(1);

      await echo({ metaMessageId: 'm_owner', text: null });
      expect(await thread()).toMatchObject([
        { sender_type: 'team_member' },
        { sender_type: 'instagram_app', meta_message_id: 'm_owner' },
      ]);
    });

    it('a settled file reply keeps the id its file went out as, beside the caption’s (IE2)', async () => {
      await insertReply({
        text: 'Here is the bag',
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });
      const [saved] = await operatorQuery<Array<{ id: string; sent_at: Date }>>`
        SELECT id::text, sent_at FROM app.instagram_conversation_messages
        WHERE instagram_conversation_id = ${conversationId}`;

      await new InstagramConversationMessageRepository(
        getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
      ).finishTeamReply({
        organizationId,
        messageId: Number(saved?.id),
        sentAt: saved?.sent_at ?? new Date(),
        sendStatus: 'sent',
        metaMessageId: 'm_caption',
        fileMetaMessageId: 'm_file',
        failureReason: null,
      });

      const rows = await operatorQuery<Array<{ meta_message_id: string; attachments: unknown[] }>>`
        SELECT meta_message_id, attachments FROM app.instagram_conversation_messages
        WHERE instagram_conversation_id = ${conversationId}`;
      expect(rows).toEqual([{ meta_message_id: 'm_caption', attachments: ourPhoto('m_file') }]);
    });

    it('a file’s copy after its caption’s echo settled the reply is kept with nothing changed, and goes with the answer', async () => {
      await sheAsked();
      await insertReply({
        text: 'Here is the bag',
        kind: 'image',
        sendStatus: 'sending',
        attachments: ourPhoto(),
      });

      await echo({ metaMessageId: 'm_caption', text: 'Here is the bag' });
      await echo({ metaMessageId: 'm_file', text: null });
      expect(await conversationNow()).toMatchObject({
        taken_by: 'team_member',
        last_message_sender_type: 'team_member',
      });
      await answer({ metaMessageId: 'm_caption', fileMetaMessageId: 'm_file' });

      expect(await thread()).toHaveLength(1);
      expect(await responses()).toBe(1);
    });
  });

  /**
   * fix-late-inbound-reopen AC-1–AC-5: only her newest message moves the conversation's state and
   * snooze; a late one — sent before the conversation's newest message, processed after it — is
   * stored and counted unread, and leaves both as they are.
   */
  describe('a late, older inbound message (fix-late-inbound-reopen)', () => {
    const newestAt = new Date(Date.now() - 60_000);
    const snoozedUntil = new Date(Date.now() + 3_600_000);

    async function setConversation({
      state,
      isSnoozed = false,
    }: {
      state: 'waiting_on_contact' | 'closed';
      isSnoozed?: boolean;
    }): Promise<void> {
      await operatorQuery`
        UPDATE app.instagram_conversations
        SET state = ${state}, last_message_at = ${newestAt},
          last_message_sender_type = 'team_member', last_team_message_at = ${newestAt},
          snoozed_until = ${isSnoozed ? snoozedUntil : null}, unread_count = 0
        WHERE id = ${conversationId}`;
    }

    function recordInbound({ metaMessageId, sentAt }: { metaMessageId: string; sentAt: Date }) {
      return service.recordInboundMessage({
        databaseHandle: handle(),
        organizationId,
        channelAccountId,
        contactId: contact.id,
        message: {
          metaMessageId,
          kind: 'text',
          text: 'sent before your reply',
          attachments: [],
          replyToMetaMessageId: null,
          reaction: null,
        },
        sentAt,
      });
    }

    async function conversation() {
      const rows = await operatorQuery<
        Array<{
          state: string;
          snoozed_until: Date | null;
          unread_count: number;
          last_message_at: Date;
          last_message_sender_type: string;
        }>
      >`SELECT state, snoozed_until, unread_count, last_message_at, last_message_sender_type
        FROM app.instagram_conversations
        WHERE organization_id = ${organizationId} AND contact_id = ${contact.id}`;
      return rows[0];
    }

    async function storedCount(metaMessageId: string): Promise<number> {
      const rows = await operatorQuery<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM app.instagram_conversation_messages
        WHERE organization_id = ${organizationId} AND meta_message_id = ${metaMessageId}`;
      return rows[0]?.count ?? 0;
    }

    it('leaves a conversation answered after it waiting on her — stored, unread + 1 (AC-1)', async () => {
      await setConversation({ state: 'waiting_on_contact' });

      await recordInbound({
        metaMessageId: 'm_late',
        sentAt: new Date(newestAt.getTime() - 300_000),
      });

      expect(await conversation()).toMatchObject({
        state: 'waiting_on_contact',
        unread_count: 1,
        last_message_at: newestAt,
        last_message_sender_type: 'team_member',
      });
      expect(await storedCount('m_late')).toBe(1);
    });

    it('leaves a closed conversation closed (AC-2)', async () => {
      await setConversation({ state: 'closed' });

      await recordInbound({
        metaMessageId: 'm_late',
        sentAt: new Date(newestAt.getTime() - 300_000),
      });

      expect(await conversation()).toMatchObject({ state: 'closed', unread_count: 1 });
    });

    it('keeps a snoozed conversation snoozed (AC-3)', async () => {
      await setConversation({ state: 'waiting_on_contact', isSnoozed: true });

      await recordInbound({
        metaMessageId: 'm_late',
        sentAt: new Date(newestAt.getTime() - 300_000),
      });

      expect(await conversation()).toMatchObject({
        state: 'waiting_on_contact',
        snoozed_until: snoozedUntil,
        unread_count: 1,
      });
    });

    it.each([
      ['newer', 60_000],
      ['same-time', 0],
    ])(
      'a %s message still waits on us, wakes the snooze and adds 1 unread (AC-4)',
      async (_label, after) => {
        await setConversation({ state: 'waiting_on_contact', isSnoozed: true });

        await recordInbound({
          metaMessageId: 'm_new',
          sentAt: new Date(newestAt.getTime() + after),
        });

        expect(await conversation()).toMatchObject({
          state: 'waiting_on_us',
          snoozed_until: null,
          unread_count: 1,
          last_message_sender_type: 'contact',
        });
      },
    );

    it('a first message creates her conversation waiting on us (AC-5)', async () => {
      await operatorQuery`DELETE FROM app.instagram_conversations WHERE id = ${conversationId}`;

      await recordInbound({ metaMessageId: 'm_first', sentAt: newestAt });

      expect(await conversation()).toMatchObject({ state: 'waiting_on_us', unread_count: 1 });
      expect(await storedCount('m_first')).toBe(1);
    });
  });
});
