import i18next from 'i18next';
import { eventBus, runEnqueueAfterCommit, type DomainEvent } from '@/core/events/event-bus.js';
import { createAndDispatchNotification } from '@/domains/notify/sub-domains/notification/notification-dispatch.service.js';
import { buildNotificationActionUrl } from '@/domains/notify/sub-domains/notification/notification.service.js';
import { invalidateCachedUnreadNotificationCounts } from '@/domains/notify/sub-domains/notification/notification-unread-count.cache.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  MEMBERSHIP_NOTICE_EVENT,
  type MembershipNoticePayload,
  type MembershipRemovedPayload,
  type MembershipRoleChangedPayload,
} from '@/domains/tenancy/sub-domains/membership/events/membership-notice.events.js';
import { MEMBERS_FRONTEND_PATH } from './membership-notice-pages.constants.js';

/** One membership notice: its copy, and the link of the member it is about. */
interface MembershipNotice {
  event: DomainEvent;
  payload: MembershipNoticePayload;
  type: 'membership.role_changed' | 'membership.removed';
  title: string;
  message: string;
  /** The absolute link for the member when they manage nobody: a page they can open. */
  memberActionUrl: string;
}

/**
 * Sends one membership notice (in-app + email, as the team-change kind allows) to the recipients
 * tenancy resolved: the managers are linked to the members list, the member the notice is about to
 * `memberActionUrl` — the members list is closed to them.
 */
async function sendMembershipNotice(notice: MembershipNotice): Promise<void> {
  const { payload } = notice;
  const managerUserIds = new Set(payload.manager_user_ids);
  await dispatchMembershipNotice({
    notice,
    recipientUserIds: payload.recipient_user_ids.filter((userId) => managerUserIds.has(userId)),
    actionUrl: buildNotificationActionUrl({
      slug: payload.organization_slug,
      page: MEMBERS_FRONTEND_PATH,
    }),
  });
  await dispatchMembershipNotice({
    notice,
    recipientUserIds: payload.recipient_user_ids.filter((userId) => !managerUserIds.has(userId)),
    actionUrl: notice.memberActionUrl,
  });
}

/**
 * Dispatches the notice to the recipients of one link, after the check before send (UN11), once per
 * change and recipient (the payload's `dedupe_key`); no recipient, nothing.
 *
 * @remarks Runs synchronously inside the membership write's organization context (the event is
 * awaited there); the dispatch keeps its reads and writes in savepoints and any error is logged
 * here, so the notice never fails the write. The inbox recipients' cached unread counts are
 * dropped after the commit.
 */
async function dispatchMembershipNotice({
  notice,
  recipientUserIds,
  actionUrl,
}: {
  notice: MembershipNotice;
  recipientUserIds: number[];
  actionUrl: string;
}): Promise<void> {
  if (recipientUserIds.length === 0) return;
  try {
    const dispatched = await createAndDispatchNotification({
      input: {
        recipientUserIds,
        organization_id: notice.payload.organization_id,
        type: notice.type,
        title: notice.title,
        message: notice.message,
        action_url: actionUrl,
        channels: ['in_app', 'email'],
        locale: notice.payload.locale,
        dedupe_key: notice.payload.dedupe_key,
      },
    });
    await runEnqueueAfterCommit(async () => {
      await invalidateCachedUnreadNotificationCounts(dispatched.inAppUserPublicIds);
    });
  } catch (error) {
    logger.error(
      { err: error, eventType: notice.event.type },
      'notify.membership_notice.dispatch.failed',
    );
  }
}

/** Plain-text i18next options in the organization's language (the inbox and email escape it). */
function plainText(locale: string) {
  return { lng: locale, interpolation: { escapeValue: false } };
}

/** `membership.role_changed` — a live member's main role changed (UN8). */
async function onMembershipRoleChangedEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as MembershipRoleChangedPayload;
  await sendMembershipNotice({
    event,
    payload,
    type: 'membership.role_changed',
    title: i18next.t('common:notifications.membershipRoleChangedTitle', plainText(payload.locale)),
    message: i18next.t('common:notifications.membershipRoleChangedMessage', {
      ...plainText(payload.locale),
      memberName: payload.member_name,
      roleName: payload.role_name,
      previousRoleName: payload.previous_role_name,
      organizationName: payload.organization_name,
    }),
    // Still in the team: its home.
    memberActionUrl: buildNotificationActionUrl({ slug: payload.organization_slug }),
  });
}

/** `membership.removed` — a manager removed a member (UN8). */
async function onMembershipRemovedEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as MembershipRemovedPayload;
  await sendMembershipNotice({
    event,
    payload,
    type: 'membership.removed',
    title: i18next.t('common:notifications.membershipRemovedTitle', plainText(payload.locale)),
    message: i18next.t('common:notifications.membershipRemovedMessage', {
      ...plainText(payload.locale),
      memberName: payload.member_name,
      organizationName: payload.organization_name,
    }),
    // Every page of the team is "not found" to them now: the website's root opens what they have.
    memberActionUrl: buildNotificationActionUrl({ slug: null }),
  });
}

let membershipNoticeHandlersRegistered = false;

/**
 * Idempotent registrar subscribing the in-process listeners for
 * {@link MEMBERSHIP_NOTICE_EVENT.ROLE_CHANGED} and `REMOVED`, so a main-role change or a removal
 * notifies the team (`membership.role_changed` / `membership.removed`, feat-instagram-dm-sending UN8).
 */
export function registerMembershipNoticeNotificationHandlers(): void {
  if (membershipNoticeHandlersRegistered) return;
  membershipNoticeHandlersRegistered = true;
  eventBus.on({
    eventType: MEMBERSHIP_NOTICE_EVENT.ROLE_CHANGED,
    handler: onMembershipRoleChangedEvent,
  });
  eventBus.on({ eventType: MEMBERSHIP_NOTICE_EVENT.REMOVED, handler: onMembershipRemovedEvent });
}
