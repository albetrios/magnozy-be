import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import {
  contactChatWindowEndsAt,
  contactChatWindowStartedAt,
} from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import {
  CONTACT_AD_CHAT_WINDOW_MS,
  CONTACT_CHAT_WINDOW_MS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE,
  INSTAGRAM_INBOX_FRONTEND_PATH,
} from './instagram-conversation-notice.constants.js';
import {
  type InstagramConversationNoticeSubject,
  InstagramConversationNoticeRepository,
} from './instagram-conversation-notice.repository.js';
import { serverDate } from '@/shared/utils/infrastructure/server-clock.util.js';

/** The window-closing notice's copy key: a named contact, or the fallback without a username. */
function windowClosingNoticeCopy(subject: InstagramConversationNoticeSubject): {
  key: string;
  values?: Record<string, string>;
} {
  const key = 'instagramConversationWindowClosing';
  return subject.contact_username === null
    ? { key: `${key}Unnamed` }
    : { key, values: { username: subject.contact_username } };
}

/**
 * How far back the window-closing check's first read looks at `now` (CV10, fix-automation-leftovers
 * L-D7): the longer of the two windows, so a conversation whose only open window is an ad window
 * (7 days) is still found.
 *
 * @remarks
 * Pure; exported for the unit test and the check's first read — a superset the organization's own
 * read narrows to the exact closing condition.
 */
export function instagramConversationClosingWindowLookback(now: Date): Date {
  return new Date(now.getTime() - Math.max(CONTACT_CHAT_WINDOW_MS, CONTACT_AD_CHAT_WINDOW_MS));
}

/**
 * The team inbox's notice (feat-instagram-inbox CV10, ROUTE row R12): a conversation whose window
 * (24-hour or ad) is closing — to the conversation's holder while she is an active member, else to
 * the `contact:update` holders, each person by their own choices. The new-message email is gone: it
 * was most of the mail sent and used up the daily mail quota.
 *
 * @remarks
 * - **Algorithm:** one read of the closing conversations, then one `notifyOrganizationKind` per
 *   conversation, keyed by the conversation and the start of the window that ends last
 *   (`instagram-conversation-window-closing:<igcv_…>:<start>`) — once per window.
 * - **Failure modes:** the window check's errors propagate to its job.
 * - **Side effects:** notification and outbox rows; mail jobs.
 * - **Notes:** the copy names the contact's username only — never the message text (K2).
 */
export class InstagramConversationNoticeService {
  /**
   * Tells each held conversation of the organization whose window is closing, once per window.
   *
   * @remarks
   * Algorithm: one unit in the job's scope — the organization's closing windows (at most
   * {@link INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE}), then one notice each. Failure modes:
   * propagates. Side effects: the notices. Returns how many conversations were read and how many
   * people were told now.
   */
  async tellClosingWindows({
    scope,
    now = serverDate(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    now?: Date;
  }): Promise<{ checkedCount: number; notifiedCount: number }> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const rows = await new InstagramConversationNoticeRepository().listClosingWindows({
          organizationPublicId: scope.organizationPublicId,
          at: now,
          limit: INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE,
        });
        let notifiedCount = 0;
        for (const row of rows) {
          const windowTimes = {
            lastDirectMessageReceivedAt: row.last_direct_message_received_at,
            adConversationStartedAt: row.ad_conversation_started_at,
          };
          const startedAt = contactChatWindowStartedAt(windowTimes);
          const endsAt = contactChatWindowEndsAt(windowTimes);
          if (startedAt === null || endsAt === null) continue;
          const notified = await notifyOrganizationKind({
            scope,
            type: 'instagram.conversation_window_closing',
            copy: windowClosingNoticeCopy(row),
            dedupeKey: `instagram-conversation-window-closing:${row.public_id}:${startedAt.toISOString()}`,
            actionPath: `${INSTAGRAM_INBOX_FRONTEND_PATH}/${row.public_id}`,
            subjectUserId: row.holder_user_id,
            data: {
              instagram_conversation_id: row.public_id,
              window_ends_at: endsAt.toISOString(),
            },
          });
          if (!notified.deduplicated) notifiedCount += notified.createdCount;
        }
        return { checkedCount: rows.length, notifiedCount };
      },
    });
  }
}
