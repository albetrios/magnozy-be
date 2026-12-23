import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildNotificationEmailHtml } from '@/domains/notify/sub-domains/notification/workers/notification-email-content.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';

vi.mock('@/shared/config/env.config.js', async (importOriginal) => {
  const actual = await importOriginal<{ env: Record<string, unknown> }>();
  return { ...actual, env: { ...actual.env, FRONTEND_URL: 'https://app.example.com/' } };
});

const createAndDispatchNotificationMock = vi.fn();
vi.mock('@/domains/notify/sub-domains/notification/notification-dispatch.service.js', () => ({
  createAndDispatchNotification: (...arguments_: unknown[]) =>
    createAndDispatchNotificationMock(...arguments_),
}));

const invalidateUnreadCountsMock = vi.fn();
vi.mock('@/domains/notify/sub-domains/notification/notification-unread-count.cache.js', () => ({
  invalidateCachedUnreadNotificationCounts: (...arguments_: unknown[]) =>
    invalidateUnreadCountsMock(...arguments_),
}));

beforeAll(async () => {
  await initializeI18nextForBackgroundWork();
});

/** The email's one button, from the notification exactly as the handler asked for it. */
function buttonLinkOf(call: number): string | undefined {
  const input = createAndDispatchNotificationMock.mock.calls[call]?.[0].input as {
    title: string;
    message: string;
    action_url: string;
  };
  const { html } = buildNotificationEmailHtml({ ...input, actionUrl: input.action_url });
  return /<a[^>]*href="([^"]*)"[^>]*>\s*Open in /.exec(html)?.[1];
}

const TEAM_URL = 'https://app.example.com/organization/acme-shop';
const MEMBERS_URL = `${TEAM_URL}/automations#settings/organization/members`;

/** A manager (11) and the member the change is about (22), who manages nobody. */
const basePayload = {
  recipient_user_ids: [11, 22],
  manager_user_ids: [11],
  organization_id: 7,
  organization_name: 'Acme',
  organization_slug: 'acme-shop',
  membership_public_id: 'mem_member000000000000001',
  member_name: 'Dana Scully',
  locale: 'en',
};

describe('membership notice handlers (feat-instagram-dm-sending UN8)', () => {
  let emit: (type: string, payload: unknown) => Promise<void>;
  let EVENT: { ROLE_CHANGED: string; REMOVED: string };

  beforeAll(async () => {
    const { eventBus } = await import('@/core/events/event-bus.js');
    const { MEMBERSHIP_NOTICE_EVENT } = await import(
      '@/domains/tenancy/sub-domains/membership/events/membership-notice.events.js'
    );
    const { registerMembershipNoticeNotificationHandlers } = await import(
      '@/domains/notify/sub-domains/notification/events/membership-notice.event-handlers.js'
    );
    registerMembershipNoticeNotificationHandlers();
    EVENT = MEMBERSHIP_NOTICE_EVENT;
    emit = async (type, payload) => {
      await eventBus.emit({ type, payload, timestamp: new Date() });
    };
  }, 60_000);

  beforeEach(() => {
    createAndDispatchNotificationMock.mockReset();
    createAndDispatchNotificationMock.mockResolvedValue({
      inAppUserIds: [11],
      inAppUserPublicIds: ['usr_first'],
      emailOnlyUserIds: [],
      skippedCount: 0,
      failedCount: 0,
    });
    invalidateUnreadCountsMock.mockReset();
  });

  it('sends membership.role_changed with both role names, once per change', async () => {
    await emit(EVENT.ROLE_CHANGED, {
      ...basePayload,
      manager_user_ids: [11, 22],
      role_name: 'Editor',
      previous_role_name: 'Viewer',
      dedupe_key: 'mem_member000000000000001:2026-11-24T10:00:00.000Z',
    });

    expect(createAndDispatchNotificationMock).toHaveBeenCalledExactlyOnceWith({
      input: {
        recipientUserIds: [11, 22],
        organization_id: 7,
        type: 'membership.role_changed',
        title: 'Role changed',
        message: 'Dana Scully is now Editor in Acme (was Viewer).',
        action_url: MEMBERS_URL,
        channels: ['in_app', 'email'],
        locale: 'en',
        dedupe_key: 'mem_member000000000000001:2026-11-24T10:00:00.000Z',
      },
    });
    expect(invalidateUnreadCountsMock).toHaveBeenCalledWith(['usr_first']);
  });

  it('sends membership.removed', async () => {
    await emit(EVENT.REMOVED, { ...basePayload, dedupe_key: 'mem_member000000000000001:removed' });

    expect(createAndDispatchNotificationMock).toHaveBeenCalledWith({
      input: expect.objectContaining({
        type: 'membership.removed',
        message: 'Dana Scully was removed from Acme.',
        dedupe_key: 'mem_member000000000000001:removed',
      }),
    });
  });

  it('links a role change to the members list for a manager, and to the team for a member who cannot open that list (bug 30)', async () => {
    await emit(EVENT.ROLE_CHANGED, {
      ...basePayload,
      role_name: 'Viewer',
      previous_role_name: 'Editor',
      dedupe_key: 'mem_member000000000000001:2026-12-23T10:00:00.000Z',
    });

    const recipients = createAndDispatchNotificationMock.mock.calls.map(
      ([{ input }]) => input.recipientUserIds,
    );
    expect(recipients).toEqual([[11], [22]]);
    expect(buttonLinkOf(0)).toBe(MEMBERS_URL);
    expect(buttonLinkOf(1)).toBe(TEAM_URL);
  });

  it("links a removal to the members list for a manager, and to the website's root for the removed person (bug 30)", async () => {
    await emit(EVENT.REMOVED, { ...basePayload, dedupe_key: 'mem_member000000000000001:removed' });

    const recipients = createAndDispatchNotificationMock.mock.calls.map(
      ([{ input }]) => input.recipientUserIds,
    );
    expect(recipients).toEqual([[11], [22]]);
    expect(buttonLinkOf(0)).toBe(MEMBERS_URL);
    expect(buttonLinkOf(1)).toBe('https://app.example.com/');
  });

  it('still tells the member when the managers could not be told', async () => {
    createAndDispatchNotificationMock.mockRejectedValueOnce(new Error('boom'));
    await emit(EVENT.REMOVED, { ...basePayload, dedupe_key: 'mem_member000000000000001:removed' });

    expect(createAndDispatchNotificationMock).toHaveBeenCalledTimes(2);
  });

  it('a failed dispatch never throws out of the handler', async () => {
    createAndDispatchNotificationMock.mockRejectedValue(new Error('boom'));
    await expect(
      emit(EVENT.REMOVED, { ...basePayload, dedupe_key: 'x:removed' }),
    ).resolves.not.toThrow();
  });
});
