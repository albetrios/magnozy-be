import { beforeEach, describe, expect, it, vi } from 'vitest';

const { notices, stops } = vi.hoisted(() => ({
  notices: [] as Array<{ type: string; actionPath: string | undefined }>,
  stops: [] as unknown[],
}));

// Every notice of a kind goes through this seam; it records the page each emitter names.
vi.mock('@/domains/notify/sub-domains/notification/notification-notice.service.js', () => ({
  notifyOrganizationKind: async (input: { type: string; actionPath?: string }) => {
    notices.push({ type: input.type, actionPath: input.actionPath });
    return { createdCount: 1, failedCount: 0, deduplicated: false, recipientCount: 1 };
  },
  sendTeamAlertEmail: async () => 0,
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/infrastructure/database/contexts/database-context.js')>();
  return {
    ...actual,
    withAppDatabaseContext: async ({ callback }: { callback: () => Promise<unknown> }) =>
      callback(),
  };
});

vi.mock('@/infrastructure/queue/worker-runtime/worker-processor.util.js', () => ({
  runOrganizationScopedWorkerJob: ({
    processor,
  }: {
    processor: (databaseHandle: unknown) => Promise<unknown>;
  }) => processor({}),
  runGlobalRetentionWorkerJob: (callback: (databaseHandle: unknown) => Promise<unknown>) =>
    callback({}),
}));

vi.mock('@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js', () => ({
  createRetentionInstagramSendStopRepository: () => ({
    listStartedSinceAcrossOrganizations: async () => stops,
  }),
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { INSTAGRAM_ACCOUNT_FRONTEND_PATH } from '@/domains/app/sub-domains/instagram-account/instagram-account.constants.js';
import { INSTAGRAM_INBOX_FRONTEND_PATH } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.constants.js';
import { runInstagramOwnerProblemEmailJob } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-owner-problem-email.processor.js';
import { BILLING_FRONTEND_PATH } from '@/domains/billing/sub-domains/subscription/workers/subscription-plan-state-check.constants.js';
import { MEMBERS_FRONTEND_PATH } from '@/domains/notify/sub-domains/notification/events/membership-notice-pages.constants.js';
import { processNotificationContactDetailsJob } from '@/domains/notify/sub-domains/notification/workers/notification-contact-details.processor.js';
import { processNotificationWeeklySummaryJob } from '@/domains/notify/sub-domains/notification/workers/notification-weekly-summary.processor.js';

const ORGANIZATION_PUBLIC_ID = 'org_noticepagetest0000001';
const ACCOUNT_PUBLIC_ID = 'cha_noticepagetest0000001';

/**
 * The page in the team each notice links to (contract C1, fix-lane-eight-edge-cases AC5, NL2):
 * the page constants as C1 names them, and the emitters run through their seams with the page
 * they hand to `notifyOrganizationKind` recorded. The health problems' `/automations` is pinned by
 * the health-problem service's injected notice; the token check's by its injected notice; the
 * reconnect, account-task and plan-state notices pass their page to the notification service.
 */
describe('notice pages (contract C1)', () => {
  beforeEach(() => {
    notices.length = 0;
    stops.length = 0;
  });

  it.each([
    [
      'the billing settings (plan changes, Stripe, the plan-state check)',
      BILLING_FRONTEND_PATH,
      '/automations#settings/organization/billing',
    ],
    [
      'the connected accounts (reconnect, token check, owner problems, missed comments, weekly summary)',
      INSTAGRAM_ACCOUNT_FRONTEND_PATH,
      '/automations#settings/organization/connected-accounts',
    ],
    ['the inbox (a chat — `/inbox/<igcv_…>`)', INSTAGRAM_INBOX_FRONTEND_PATH, '/inbox'],
    [
      'the members list (role changed, member removed, invitation accepted)',
      MEMBERS_FRONTEND_PATH,
      '/automations#settings/organization/members',
    ],
  ])('%s is %s', (_page, constant, page) => {
    expect(constant).toBe(page);
  });

  it.each([
    {
      emitter: 'the grouped "new contact details" note',
      page: '/audience',
      run: () =>
        processNotificationContactDetailsJob({
          jobData: {
            organizationPublicId: ORGANIZATION_PUBLIC_ID,
            channelAccountPublicId: ACCOUNT_PUBLIC_ID,
            windowStartedAt: '2026-12-21T10:00:00.000Z',
          },
          port: {
            countContactsWithDetailsLeft: async () => ({ count: 3, username: 'acme.shop' }),
          } as never,
        }),
    },
    {
      emitter: 'the weekly summary',
      page: INSTAGRAM_ACCOUNT_FRONTEND_PATH,
      run: () =>
        processNotificationWeeklySummaryJob({
          jobData: { organizationPublicId: ORGANIZATION_PUBLIC_ID, weekStart: '2026-12-14' },
          port: {
            readWeeklySummary: async () => ({
              accounts: [
                {
                  username: 'acme.shop',
                  runsStarted: 4,
                  directMessagesSent: 4,
                  tappedPercent: 50,
                  newContacts: 2,
                  emailsCollected: 1,
                  phonesCollected: 0,
                  topAutomationName: 'PRICE',
                },
              ],
              monthUsed: 4,
            }),
          } as never,
        }),
    },
    {
      emitter: "an owner's problem email",
      page: INSTAGRAM_ACCOUNT_FRONTEND_PATH,
      run: () => {
        const now = new Date('2026-12-21T12:00:00.000Z');
        stops.push({
          organizationPublicId: ORGANIZATION_PUBLIC_ID,
          channelAccountPublicId: ACCOUNT_PUBLIC_ID,
          displayName: '@acme.shop',
          reason: 'blocked',
          startedAt: new Date(now.getTime() - 5 * 60_000),
          endedAt: null,
        });
        return runInstagramOwnerProblemEmailJob({ now, budgetMilliseconds: 60_000 });
      },
    },
  ])('$emitter links to $page', async ({ run, page }) => {
    await run();

    expect(notices).toHaveLength(1);
    expect(notices[0]?.actionPath).toBe(page);
  });
});
