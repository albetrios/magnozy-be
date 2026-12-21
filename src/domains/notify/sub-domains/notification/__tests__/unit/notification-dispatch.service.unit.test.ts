import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import type { NotificationRepository } from '@/domains/notify/sub-domains/notification/notification.repository.js';

const { scheduleCommitDispatchMock, recordOutboxEmailMock, isMailConfiguredMock } = vi.hoisted(
  () => ({
    scheduleCommitDispatchMock: vi.fn(),
    recordOutboxEmailMock: vi.fn(),
    isMailConfiguredMock: vi.fn(),
  }),
);

vi.mock('@/core/events/event-bus.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, scheduleCommitDispatch: scheduleCommitDispatchMock };
});
// No Postgres in the unit lane: each savepoint runs its callback directly.
vi.mock('@/infrastructure/database/transaction.js', () => ({
  withSavepoint: vi.fn(async (callback: () => Promise<unknown>) => callback()),
}));
vi.mock('@/infrastructure/mail/queues/mail.queue.js', () => ({
  recordOutboxEmail: recordOutboxEmailMock,
}));
vi.mock('@/infrastructure/mail/mail.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isMailConfigured: isMailConfiguredMock,
}));

import {
  findNotificationKindForType,
  NOTIFICATION_KINDS,
  type NotificationType,
} from '@/shared/constants/notification.constants.js';
import {
  buildNotificationEmailDedupeKey,
  createNotificationDispatch,
  type DispatchNotificationInput,
} from '@/domains/notify/sub-domains/notification/notification-dispatch.service.js';

const NOTIFICATION_PUBLIC_ID = 'ntf_9z3rura5kqvcv8zggriym';
const MAIL_OUTBOX_TOKEN = '6b1d2e8f-3c4a-4b5d-8e9f-0a1b2c3d4e5f'; // gitleaks:allow

type Choice = { user_id: number; notification_type: string; channel: string; is_enabled: boolean };
type Rule = {
  channel: string;
  default_enabled: boolean;
  is_mandatory: boolean;
  is_muted: boolean;
};

/** An organization rule row as the repository answers it: the column defaults, then `overrides`. */
function rule(channel: string, overrides: Partial<Omit<Rule, 'channel'>> = {}): Rule {
  return { channel, default_enabled: true, is_mandatory: false, is_muted: false, ...overrides };
}

function setup({
  choices = [] as Choice[],
  rules = [] as Rule[],
  recipients = [
    { id: 1, publicId: 'usr_one', email: 'one@example.com' },
    { id: 2, publicId: 'usr_two', email: 'two@example.com' },
  ] as { id: number; publicId: string; email: string | null }[],
} = {}) {
  const repository = {
    findOrganizationPublicIdByOrganizationId: vi.fn(async () => 'org_public'),
    resolveRecipientsForDispatch: vi.fn(async () => recipients),
    listNotificationChoices: vi.fn(async () => choices),
    listOrganizationNotificationRules: vi.fn(async () => rules),
    create: vi.fn(async () => ({ publicId: NOTIFICATION_PUBLIC_ID })),
  };
  const dispatch = createNotificationDispatch(repository as unknown as NotificationRepository);
  return { repository, dispatch };
}

function input(overrides: Partial<DispatchNotificationInput> = {}): DispatchNotificationInput {
  return {
    recipientUserIds: [1, 2],
    organization_id: 7,
    type: 'automation.stopped',
    title: 'Automation stopped',
    message: 'Body',
    action_url: 'https://app.example.com/automations',
    channels: ['in_app', 'email'],
    locale: 'en',
    dedupe_key: 'aut_once:stop-1',
    ...overrides,
  };
}

// The email template's own copy comes from the locale files.
beforeAll(async () => {
  await initializeI18nextForBackgroundWork();
});

describe('NotificationDispatch — the check before send (UN11, AC-14.7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isMailConfiguredMock.mockReturnValue(true);
    recordOutboxEmailMock.mockResolvedValue(MAIL_OUTBOX_TOKEN);
  });

  it('reads every recipient’s choices for the kind’s types in ONE query', async () => {
    const { dispatch, repository } = setup();
    await dispatch.createAndDispatchNotification({ input: input() });
    expect(repository.listNotificationChoices).toHaveBeenCalledExactlyOnceWith({
      userInternalIds: [1, 2],
      types: [
        'automation.stopped',
        'instagram.reconnect_required',
        'automation.delivery_failing',
        'automation.delivery_stopped',
        'instagram.token_expiring',
        'instagram.permission_missing',
        'instagram.insights_refused',
        'instagram.webhooks_silent',
        'instagram.conversation_routing',
        'automation.post_unavailable',
        'broadcast.stopped',
      ],
    });
  });

  it('a type in no kind (security.alert) writes the inbox row carrying the email channel and the dedupe key', async () => {
    const { dispatch, repository } = setup();
    const result = await dispatch.createAndDispatchNotification({
      input: input({ type: 'security.alert' }),
    });

    expect(repository.create).toHaveBeenCalledTimes(2);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 1,
        organization_id: 7,
        type: 'security.alert',
        data: { channels: ['in_app', 'email'], locale: 'en', dedupe_key: 'aut_once:stop-1' },
      }),
    );
    expect(scheduleCommitDispatchMock).toHaveBeenCalledWith({
      task: {
        type: 'notification',
        notificationPublicId: NOTIFICATION_PUBLIC_ID,
        organizationPublicId: 'org_public',
        userPublicId: 'usr_one',
      },
      options: undefined,
    });
    expect(recordOutboxEmailMock).not.toHaveBeenCalled();
    expect(result.inAppUserPublicIds).toEqual(['usr_one', 'usr_two']);
  });

  it.each(
    NOTIFICATION_KINDS.filter((definition) => definition.kind !== 'automation_problem').flatMap(
      (definition) => [...definition.types],
    ),
  )('the email-only kinds: %s writes no inbox row, only the email (NT1)', async (type) => {
    const { dispatch, repository } = setup();
    const result = await dispatch.createAndDispatchNotification({ input: input({ type }) });

    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ inAppUserIds: [], emailOnlyUserIds: [1, 2] });
  });

  it.each(findNotificationKindForType('automation.stopped')!.types)(
    'automation_problem is in-app and email by default: %s writes the inbox row carrying the email channel (S-INTAKE-26)',
    async (type) => {
      const { dispatch, repository } = setup();
      const result = await dispatch.createAndDispatchNotification({
        input: input({ type, data: { problem: 'missed_comments_found', count: 2 } }),
      });

      expect(repository.create).toHaveBeenCalledTimes(2);
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 1,
          type,
          data: {
            problem: 'missed_comments_found',
            count: 2,
            channels: ['in_app', 'email'],
            locale: 'en',
            dedupe_key: 'aut_once:stop-1',
          },
        }),
      );
      // The email leaves through the notification worker, keyed by the same outbox key.
      expect(recordOutboxEmailMock).not.toHaveBeenCalled();
      expect(result).toMatchObject({ inAppUserIds: [1, 2], emailOnlyUserIds: [] });
    },
  );

  it('a stored in-app row off keeps automation_problem email only: one email with the caller’s dedupe key', async () => {
    const { dispatch, repository } = setup({
      choices: findNotificationKindForType('automation.stopped')!.types.map(
        (notification_type) => ({
          user_id: 1,
          notification_type,
          channel: 'IN_APP',
          is_enabled: false,
        }),
      ),
      recipients: [{ id: 1, publicId: 'usr_one', email: 'one@example.com' }],
    });

    const result = await dispatch.createAndDispatchNotification({
      input: input({ recipientUserIds: [1] }),
    });

    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: 'one@example.com',
        subject: 'Automation stopped',
        dedupeKey: 'notification:automation.stopped:aut_once:stop-1:usr_one',
      }),
    );
    expect(scheduleCommitDispatchMock).toHaveBeenCalledWith({
      task: { type: 'mail_outbox', mailOutboxToken: MAIL_OUTBOX_TOKEN, lane: 'bulk' },
      options: undefined,
    });
    expect(result.emailOnlyUserIds).toEqual([1]);
  });

  it('both off: nothing is written or sent', async () => {
    const { dispatch, repository } = setup({
      choices: ['IN_APP', 'EMAIL'].flatMap((channel) =>
        ['automation.stopped', 'instagram.reconnect_required'].map((notification_type) => ({
          user_id: 1,
          notification_type,
          channel,
          is_enabled: false,
        })),
      ),
      recipients: [{ id: 1, publicId: 'usr_one', email: 'one@example.com' }],
    });
    const result = await dispatch.createAndDispatchNotification({
      input: input({ recipientUserIds: [1] }),
    });
    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).not.toHaveBeenCalled();
    expect(scheduleCommitDispatchMock).not.toHaveBeenCalled();
    expect(result.skippedCount).toBe(1);
  });

  it('a kind’s default applies: contact details go by email unless switched off (NT4)', async () => {
    const { dispatch, repository } = setup();
    await dispatch.createAndDispatchNotification({
      input: input({ type: 'contact.details_left' }),
    });
    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).toHaveBeenCalledTimes(2);
  });

  it('a person who switched the inbox email off keeps it off (stored row wins)', async () => {
    const { dispatch, repository } = setup({
      choices: [
        {
          user_id: 1,
          notification_type: 'instagram.conversation_window_closing',
          channel: 'EMAIL',
          is_enabled: false,
        },
      ],
      recipients: [{ id: 1, publicId: 'usr_one', email: 'one@example.com' }],
    });
    const result = await dispatch.createAndDispatchNotification({
      input: input({ recipientUserIds: [1], type: 'instagram.conversation_window_closing' }),
    });
    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).not.toHaveBeenCalled();
    expect(result.skippedCount).toBe(1);
  });

  it('the organization’s mute wins over a person’s choice', async () => {
    const { dispatch, repository } = setup({ rules: [rule('IN_APP', { is_muted: true })] });
    await dispatch.createAndDispatchNotification({ input: input({ type: 'security.alert' }) });
    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).toHaveBeenCalledTimes(2);
  });

  it('a muted email sends nothing for an email-only kind', async () => {
    const { dispatch, repository } = setup({ rules: [rule('EMAIL', { is_muted: true })] });
    const result = await dispatch.createAndDispatchNotification({
      input: input({ type: 'contact.details_left' }),
    });
    expect(repository.create).not.toHaveBeenCalled();
    expect(recordOutboxEmailMock).not.toHaveBeenCalled();
    expect(result.skippedCount).toBe(2);
  });

  it('billing email is locked on: sent whatever a stored row says', async () => {
    const { dispatch } = setup({
      choices: [
        {
          user_id: 1,
          notification_type: 'billing.payment_failed',
          channel: 'EMAIL',
          is_enabled: false,
        },
        {
          user_id: 1,
          notification_type: 'billing.payment_failed',
          channel: 'IN_APP',
          is_enabled: false,
        },
      ],
      recipients: [{ id: 1, publicId: 'usr_one', email: 'one@example.com' }],
    });
    await dispatch.createAndDispatchNotification({
      input: input({ recipientUserIds: [1], type: 'billing.payment_failed' }),
    });
    expect(recordOutboxEmailMock).toHaveBeenCalledOnce();
  });

  it('a type outside the grid (security.alert) goes out on every offered channel', async () => {
    const { dispatch, repository } = setup();
    await dispatch.createAndDispatchNotification({ input: input({ type: 'security.alert' }) });
    expect(repository.listNotificationChoices).not.toHaveBeenCalled();
    expect(repository.create).toHaveBeenCalledTimes(2);
  });

  it('the emitter’s offered channels stay an upper bound (an in-app-only notice sends no email)', async () => {
    const { dispatch, repository } = setup();
    await dispatch.createAndDispatchNotification({
      input: input({ type: 'security.alert', channels: ['in_app'] }),
    });
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ channels: ['in_app'] }) }),
    );
  });

  it('one unresolved recipient is skipped and counted; all failing rethrows', async () => {
    const { dispatch } = setup({ recipients: [{ id: 1, publicId: 'usr_one', email: null }] });
    const result = await dispatch.createAndDispatchNotification({
      input: input({ type: 'security.alert' }),
    });
    expect(result).toMatchObject({ inAppUserIds: [1], failedCount: 1 });

    await expect(
      dispatch.createAndDispatchNotification({
        input: input({ type: 'security.alert', recipientUserIds: [2] }),
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('a missing organization fails before any write', async () => {
    const { dispatch, repository } = setup();
    repository.findOrganizationPublicIdByOrganizationId.mockResolvedValueOnce(null as never);
    await expect(dispatch.createAndDispatchNotification({ input: input() })).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('the email dedupe key is the same for a replay — the outbox keeps it once', () => {
    const key = (userPublicId: string) =>
      buildNotificationEmailDedupeKey({ type: 'broadcast.done', dedupeKey: 'brd_1', userPublicId });
    expect(key('usr_one')).toBe('notification:broadcast.done:brd_1:usr_one');
    expect(key('usr_one')).toBe(key('usr_one'));
    expect(key('usr_two')).not.toBe(key('usr_one'));
  });
});

/** One person's stored choice for a channel, written for every type of the kind (as a save does). */
function kindChoices({
  type,
  channel,
  isEnabled,
}: {
  type: NotificationType;
  channel: string;
  isEnabled: boolean;
}): Choice[] {
  return findNotificationKindForType(type)!.types.map((notification_type) => ({
    user_id: 1,
    notification_type,
    channel,
    is_enabled: isEnabled,
  }));
}

/** What the one recipient got: an inbox row (carrying the email or not), the email alone, or nothing. */
function decisionOf(repository: ReturnType<typeof setup>['repository']): {
  inApp: boolean;
  email: boolean;
} {
  const createdRows = repository.create.mock.calls as unknown as [
    { data: { channels: string[] } },
  ][];
  const created = createdRows[0]?.[0];
  if (created !== undefined) return { inApp: true, email: created.data.channels.includes('email') };
  return { inApp: false, email: recordOutboxEmailMock.mock.calls.length > 0 };
}

const NOTHING = { inApp: false, email: false };
const EMAIL_ONLY = { inApp: false, email: true };
const INBOX_ROW_WITHOUT_EMAIL = { inApp: true, email: false };
const INBOX_ROW_WITH_EMAIL = { inApp: true, email: true };

describe('NotificationDispatch — the organization’s rule decides each channel (D13, #31)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isMailConfiguredMock.mockReturnValue(true);
    recordOutboxEmailMock.mockResolvedValue(MAIL_OUTBOX_TOKEN);
  });

  it('reads the organization’s rules for the type in ONE query', async () => {
    const { dispatch, repository } = setup();
    await dispatch.createAndDispatchNotification({ input: input() });
    expect(repository.listOrganizationNotificationRules).toHaveBeenCalledExactlyOnceWith({
      organization_id: 7,
      type: 'automation.stopped',
    });
  });

  it('a notification with no organization reads no rule', async () => {
    const { dispatch, repository } = setup();
    const { organization_id: _organizationId, ...personal } = input({ type: 'security.alert' });
    await dispatch.createAndDispatchNotification({ input: personal });
    expect(repository.listOrganizationNotificationRules).not.toHaveBeenCalled();
    expect(repository.create).toHaveBeenCalledTimes(2);
  });

  it.each<{
    name: string;
    type: NotificationType;
    choices?: Choice[];
    rules: Rule[];
    expected: { inApp: boolean; email: boolean };
  }>([
    {
      name: 'a live mute wins over a mandatory rule',
      type: 'contact.details_left',
      rules: [rule('EMAIL', { is_mandatory: true, is_muted: true })],
      expected: NOTHING,
    },
    {
      name: 'a live mute wins over a locked channel (billing email)',
      type: 'billing.payment_failed',
      rules: [rule('EMAIL', { is_muted: true })],
      expected: NOTHING,
    },
    {
      name: 'a mandatory rule beats a stored off',
      type: 'contact.details_left',
      choices: kindChoices({ type: 'contact.details_left', channel: 'EMAIL', isEnabled: false }),
      rules: [rule('EMAIL', { is_mandatory: true })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'a mandatory rule beats its own off default',
      type: 'contact.details_left',
      rules: [rule('EMAIL', { is_mandatory: true, default_enabled: false })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'a mandatory in-app rule beats a stored in-app off (automation_problem)',
      type: 'automation.stopped',
      choices: kindChoices({ type: 'automation.stopped', channel: 'IN_APP', isEnabled: false }),
      rules: [rule('IN_APP', { is_mandatory: true })],
      expected: INBOX_ROW_WITH_EMAIL,
    },
    {
      name: 'a stored on beats an off-by-default rule',
      type: 'contact.details_left',
      choices: kindChoices({ type: 'contact.details_left', channel: 'EMAIL', isEnabled: true }),
      rules: [rule('EMAIL', { default_enabled: false })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'a stored off stays off under an on-by-default rule',
      type: 'contact.details_left',
      choices: kindChoices({ type: 'contact.details_left', channel: 'EMAIL', isEnabled: false }),
      rules: [rule('EMAIL', { default_enabled: true })],
      expected: NOTHING,
    },
    {
      name: 'no stored choice and an off-by-default rule: off',
      type: 'contact.details_left',
      rules: [rule('EMAIL', { default_enabled: false })],
      expected: NOTHING,
    },
    {
      name: 'an off-by-default in-app rule keeps automation_problem email only',
      type: 'automation.stopped',
      rules: [rule('IN_APP', { default_enabled: false })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'an off-by-default email rule leaves the automation_problem inbox row without the email',
      type: 'automation.stopped',
      rules: [rule('EMAIL', { default_enabled: false })],
      expected: INBOX_ROW_WITHOUT_EMAIL,
    },
    {
      name: 'no rule: the kind’s default (contact details by email)',
      type: 'contact.details_left',
      rules: [],
      expected: EMAIL_ONLY,
    },
    {
      name: 'no rule: the kind’s default (automation_problem in-app and email)',
      type: 'automation.stopped',
      rules: [],
      expected: INBOX_ROW_WITH_EMAIL,
    },
    {
      name: 'an expired mute is no mute: the rule’s default applies',
      type: 'contact.details_left',
      rules: [rule('EMAIL', { is_muted: false, default_enabled: true })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'a locked channel stays on under an off-by-default rule and a stored off',
      type: 'billing.payment_failed',
      choices: kindChoices({ type: 'billing.payment_failed', channel: 'EMAIL', isEnabled: false }),
      rules: [rule('EMAIL', { default_enabled: false })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'a mandatory rule never adds a channel the kind does not offer (in-app, email-only kind)',
      type: 'broadcast.done',
      rules: [rule('IN_APP', { is_mandatory: true })],
      expected: EMAIL_ONLY,
    },
    {
      name: 'a type outside the grid (security.alert) ignores an off-by-default rule',
      type: 'security.alert',
      rules: [
        rule('IN_APP', { default_enabled: false }),
        rule('EMAIL', { default_enabled: false }),
      ],
      expected: INBOX_ROW_WITH_EMAIL,
    },
    {
      name: 'a type outside the grid (system.maintenance) is still silenced by a live mute',
      type: 'system.maintenance',
      rules: [rule('IN_APP', { is_muted: true })],
      expected: EMAIL_ONLY,
    },
  ])('$name', async ({ type, choices = [], rules, expected }) => {
    const { dispatch, repository } = setup({
      choices,
      rules,
      recipients: [{ id: 1, publicId: 'usr_one', email: 'one@example.com' }],
    });
    await dispatch.createAndDispatchNotification({
      input: input({ recipientUserIds: [1], type }),
    });
    expect(decisionOf(repository)).toEqual(expected);
  });

  it('each person decides under an off-by-default rule: the one who chose on gets it, the one who never chose does not', async () => {
    const { dispatch } = setup({
      choices: kindChoices({ type: 'contact.details_left', channel: 'EMAIL', isEnabled: true }),
      rules: [rule('EMAIL', { default_enabled: false })],
    });
    const result = await dispatch.createAndDispatchNotification({
      input: input({ type: 'contact.details_left' }),
    });
    expect(result).toMatchObject({ emailOnlyUserIds: [1], skippedCount: 1 });
    expect(recordOutboxEmailMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ to: 'one@example.com' }),
    );
  });
});

describe('createAndDispatchNotification (module singleton)', () => {
  it('refuses to run before the container wired the dispatch', async () => {
    vi.resetModules();
    const fresh = await import(
      '@/domains/notify/sub-domains/notification/notification-dispatch.service.js'
    );
    await expect(fresh.createAndDispatchNotification({ input: input() })).rejects.toThrow(
      /Notification dispatch is not configured/,
    );
  });
});
