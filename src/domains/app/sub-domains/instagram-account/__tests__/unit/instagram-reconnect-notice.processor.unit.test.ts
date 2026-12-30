import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { accountRepository } = vi.hoisted(() => ({
  accountRepository: { findByPublicIdInOrganization: vi.fn() },
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', () => ({
  PRINCIPAL_SCOPE: {
    JOB: (identity: Record<string, string>) => ({ ...identity, source: 'job' }),
  },
}));

vi.mock('@/infrastructure/queue/worker-runtime/worker-processor.util.js', () => ({
  runOrganizationScopedWorkerJob: ({
    processor,
  }: {
    processor: (databaseHandle: unknown) => Promise<unknown>;
  }) => processor({}),
}));

vi.mock('@/domains/app/sub-domains/instagram-account/instagram-account.repository.js', () => ({
  createWorkerInstagramAccountRepository: () => accountRepository,
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { INSTAGRAM_ACCOUNT_FRONTEND_PATH } from '@/domains/app/sub-domains/instagram-account/instagram-account.constants.js';
import {
  isSameConnectionBreak,
  processInstagramReconnectNoticeJob,
  translateInstagramReconnectNotice,
} from '@/domains/app/sub-domains/instagram-account/workers/instagram-reconnect-notice.processor.js';

/**
 * The reconnect notice (launch IA9, IAC9) with its database step and the three cross-domain
 * services stubbed: who is told, in which language, once per break, and when nobody is.
 * Against Postgres: `__tests__/integration/instagram-reconnect-notice.integration.test.ts`.
 */

const ORGANIZATION_PUBLIC_ID = 'org_acmeshop00000000000001';
const ACCOUNT_PUBLIC_ID = 'iga_acmeshop00000000000001';
const BROKE_AT = new Date('2026-11-21T04:00:01.250Z');

function brokenAccount(overrides: Record<string, unknown> = {}) {
  return {
    public_id: ACCOUNT_PUBLIC_ID,
    connection_status: 'error',
    connection_status_changed_at: BROKE_AT,
    username: 'acme.shop',
    ...overrides,
  };
}

const membershipService = { findActiveUserIdsWithPermission: vi.fn() };
const organizationSettingsService = { resolveDefaultLocaleForOrganization: vi.fn() };
const notificationService = { createOrganizationNotifications: vi.fn() };

function runNotice() {
  return processInstagramReconnectNoticeJob({
    jobData: {
      organizationPublicId: ORGANIZATION_PUBLIC_ID,
      instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
      connectionStatusChangedAt: BROKE_AT.toISOString(),
    },
    services: { membershipService, organizationSettingsService, notificationService },
  });
}

beforeAll(async () => {
  await initializeI18nextForBackgroundWork();
});

beforeEach(() => {
  vi.clearAllMocks();
  accountRepository.findByPublicIdInOrganization.mockResolvedValue(brokenAccount());
  membershipService.findActiveUserIdsWithPermission.mockResolvedValue([11, 12]);
  organizationSettingsService.resolveDefaultLocaleForOrganization.mockResolvedValue('es');
  notificationService.createOrganizationNotifications.mockResolvedValue({
    createdCount: 2,
    failedCount: 0,
    deduplicated: false,
  });
});

describe('isSameConnectionBreak', () => {
  it('holds only while the channel account is still broken (`error`, CA4)', () => {
    expect(isSameConnectionBreak({ account: brokenAccount() as never })).toBe(true);
    for (const connection_status of ['connected', 'revoked']) {
      expect(
        isSameConnectionBreak({ account: brokenAccount({ connection_status }) as never }),
      ).toBe(false);
    }
    expect(isSameConnectionBreak({ account: null })).toBe(false);
  });
});

describe('translateInstagramReconnectNotice', () => {
  it("writes the title and message in the organization's language, naming the account", () => {
    const english = translateInstagramReconnectNotice({ locale: 'en', username: 'acme.shop' });
    expect(english.title).toBe('Reconnect Instagram');
    expect(english.message).toContain('@acme.shop');
    const spanish = translateInstagramReconnectNotice({ locale: 'es', username: 'acme.shop' });
    expect(spanish.title).toBe('Vuelve a conectar Instagram');
    expect(spanish.message).toContain('@acme.shop');
  });

  it('keeps a username with HTML characters as plain text (the inbox and email escape it)', () => {
    const { message } = translateInstagramReconnectNotice({ locale: 'en', username: 'a<b>&c' });
    expect(message).toContain('@a<b>&c');
  });
});

describe('the notice of an account Meta refused several times in a row', () => {
  const metaRefusal = { httpStatus: 400, code: 100, subcode: 33 };

  it("names how many times and Meta's status and codes, in every language", () => {
    const english = translateInstagramReconnectNotice({
      locale: 'en',
      username: 'acme.shop',
      metaRefusal,
    });
    expect(english).toEqual({
      title: 'Instagram refused access to your account',
      message:
        'Instagram refused access to @acme.shop 3 times in a row, so its automations are stopped. Connect the account again and allow every permission. Error from Instagram: HTTP 400, code 100/33.',
    });
    const spanish = translateInstagramReconnectNotice({
      locale: 'es',
      username: 'acme.shop',
      metaRefusal,
    });
    expect(spanish).toEqual({
      title: 'Instagram rechazó el acceso a tu cuenta',
      message:
        'Instagram rechazó el acceso a @acme.shop 3 veces seguidas, así que sus automatizaciones están detenidas. Vuelve a conectar la cuenta y permite todos los permisos. Error de Instagram: HTTP 400, código 100/33.',
    });
  });

  it('sends them from the job, in-app and by email', async () => {
    await processInstagramReconnectNoticeJob({
      jobData: {
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
        connectionStatusChangedAt: BROKE_AT.toISOString(),
        metaRefusal,
      },
      services: { membershipService, organizationSettingsService, notificationService },
    });
    expect(notificationService.createOrganizationNotifications).toHaveBeenCalledTimes(1);
    expect(notificationService.createOrganizationNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        notification: expect.objectContaining({
          type: 'instagram.reconnect_required',
          message: expect.stringContaining('HTTP 400, código 100/33'),
          channels: ['in_app', 'email'],
        }),
      }),
    );
  });
});

describe('processInstagramReconnectNoticeJob', () => {
  it('sends the channel-account:manage holders an in-app and email notice, keyed by the break', async () => {
    await expect(runNotice()).resolves.toEqual({ outcome: 'sent', recipientCount: 2 });

    expect(membershipService.findActiveUserIdsWithPermission).toHaveBeenCalledWith({
      scope: { organizationPublicId: ORGANIZATION_PUBLIC_ID, source: 'job' },
      permissionCode: APP_PERMISSIONS.CHANNEL_ACCOUNT_MANAGE,
    });
    expect(organizationSettingsService.resolveDefaultLocaleForOrganization).toHaveBeenCalledWith(
      ORGANIZATION_PUBLIC_ID,
    );
    expect(notificationService.createOrganizationNotifications).toHaveBeenCalledWith({
      scope: { organizationPublicId: ORGANIZATION_PUBLIC_ID, source: 'job' },
      recipientUserIds: [11, 12],
      notification: {
        type: 'instagram.reconnect_required',
        title: 'Vuelve a conectar Instagram',
        message: expect.stringContaining('@acme.shop'),
        // The team's connected accounts (contract C1, fix-lane-eight-edge-cases AC5, D27).
        actionPage: INSTAGRAM_ACCOUNT_FRONTEND_PATH,
        channels: ['in_app', 'email'],
        locale: 'es',
      },
      dedupeKey: `instagram-reconnect-notice-${ACCOUNT_PUBLIC_ID}-${BROKE_AT.getTime()}`,
    });
  });

  it('tells nobody about a break that is over (reconnected, or broken again later)', async () => {
    accountRepository.findByPublicIdInOrganization.mockResolvedValue(
      brokenAccount({ connection_status: 'connected' }),
    );

    await expect(runNotice()).resolves.toEqual({ outcome: 'skipped', reason: 'break_over' });
    expect(notificationService.createOrganizationNotifications).not.toHaveBeenCalled();
  });

  it('completes without a notice when nobody holds channel-account:manage', async () => {
    membershipService.findActiveUserIdsWithPermission.mockResolvedValue([]);

    await expect(runNotice()).resolves.toEqual({ outcome: 'skipped', reason: 'no_recipients' });
    expect(notificationService.createOrganizationNotifications).not.toHaveBeenCalled();
  });

  it('reports a break already told — a job run again after its commit sends nothing', async () => {
    notificationService.createOrganizationNotifications.mockResolvedValue({
      createdCount: 0,
      failedCount: 0,
      deduplicated: true,
    });

    await expect(runNotice()).resolves.toEqual({ outcome: 'deduplicated' });
  });
});
