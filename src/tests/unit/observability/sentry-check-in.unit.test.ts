import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureCheckInMock = vi.hoisted(() => vi.fn());

vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: vi.fn(),
  captureCheckIn: captureCheckInMock,
}));

const CHECK_IN = {
  monitorSlug: 'worker-heartbeat',
  cronPattern: '*/5 * * * *',
  timezone: 'UTC',
};

describe('captureScheduledJobCheckIn', () => {
  beforeEach(() => {
    captureCheckInMock.mockReset();
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it('sends nothing while Sentry is not initialized', async () => {
    const { captureScheduledJobCheckIn } = await import(
      '@/infrastructure/observability/sentry/sentry.js'
    );

    captureScheduledJobCheckIn(CHECK_IN);

    expect(captureCheckInMock).not.toHaveBeenCalled();
  });

  it('sends an ok check-in that carries the monitor schedule', async () => {
    vi.stubEnv('SENTRY_DSN', 'https://key@example.ingest.sentry.io/1');
    const { captureScheduledJobCheckIn, initSentry } = await import(
      '@/infrastructure/observability/sentry/sentry.js'
    );
    initSentry();

    captureScheduledJobCheckIn(CHECK_IN);

    expect(captureCheckInMock).toHaveBeenCalledExactlyOnceWith(
      { monitorSlug: 'worker-heartbeat', status: 'ok' },
      {
        schedule: { type: 'crontab', value: '*/5 * * * *' },
        checkinMargin: 5,
        timezone: 'UTC',
        failureIssueThreshold: 1,
        recoveryThreshold: 1,
      },
    );
  });
});
