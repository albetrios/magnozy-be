import { beforeAll, describe, expect, it } from 'vitest';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import type { DeadLetterJobAdminAlertRow } from '@/infrastructure/queue/dlq/dead-letter.repository.js';
import {
  buildDeadLetterAdminAlert,
  DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT,
} from '@/infrastructure/queue/dlq/dead-letter-admin-alert.processor.js';

const autoRetry = {
  enabled: true,
  maxCount: 3,
  sourceQueues: ['webhook-delivery', 'notification'],
};

function row(overrides: Partial<DeadLetterJobAdminAlertRow>): DeadLetterJobAdminAlertRow {
  return {
    id: 1,
    source_queue: 'mail',
    job_id: 'job-1',
    job_name: 'send-email',
    failed_reason: 'Resend refused: daily quota reached',
    attempts_made: 5,
    max_attempts: 5,
    failed_at: new Date('2026-12-21T09:05:00.000Z'),
    replay_depth: 0,
    ...overrides,
  };
}

/** The admins' dead-letter digest — pure: one email per run, grouped per source queue, capped. */
describe('dead-letter admin alert — the digest', () => {
  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  it('lists each job per source queue with its reason, attempts, IST and UTC times and auto-retry', () => {
    const alert = buildDeadLetterAdminAlert({
      rows: [
        row({ id: 4 }),
        row({
          id: 7,
          source_queue: 'notification',
          job_id: 'ntf_1',
          job_name: 'dispatch-notification',
          failed_reason: 'connect ECONNREFUSED\n    at Socket.<anonymous> (net.js:1:1)',
          attempts_made: 3,
          max_attempts: 3,
        }),
        row({ id: 9, job_id: null }),
      ],
      autoRetry,
    });

    expect(alert.key).toBe('deadLetterJobs');
    expect(alert.dedupeKey).toBe('dead-letter:4-9:3');
    expect(alert.values.count).toBe(3);
    expect(alert.values.queueCount).toBe(2);
    expect(alert.values.more).toBe('');
    const jobs = String(alert.values.jobs);
    expect(jobs).toBe(
      'mail (2): send-email (job job-1, ledger row 4) failed at 2026-12-21 14:35:00 IST / 2026-12-21T09:05:00.000Z UTC after 5/5 attempts: Resend refused: daily quota reached; no auto-retry, an operator decides · ' +
        'send-email (job none, ledger row 9) failed at 2026-12-21 14:35:00 IST / 2026-12-21T09:05:00.000Z UTC after 5/5 attempts: Resend refused: daily quota reached; no auto-retry, an operator decides | ' +
        'notification (1): dispatch-notification (job ntf_1, ledger row 7) failed at 2026-12-21 14:35:00 IST / 2026-12-21T09:05:00.000Z UTC after 3/3 attempts: connect ECONNREFUSED; the auto-retry will replay it',
    );
    expect(jobs).not.toContain('Socket');
    expect(String(alert.values.replay)).toContain('pnpm tool:dlq-replay -- --replay <queue>-dlq');
    expect(String(alert.values.replay)).toContain('webhook-delivery, notification');
  });

  it('says no auto-retry when the sweeper is off or the lineage is at its replay limit', () => {
    const atLimit = buildDeadLetterAdminAlert({
      rows: [row({ source_queue: 'notification', replay_depth: 3 })],
      autoRetry,
    });
    expect(String(atLimit.values.jobs)).toContain('no auto-retry, an operator decides');
    const disabled = buildDeadLetterAdminAlert({
      rows: [row({ source_queue: 'notification' })],
      autoRetry: { ...autoRetry, enabled: false },
    });
    expect(String(disabled.values.jobs)).toContain('no auto-retry, an operator decides');
  });

  it('cuts a long reason and names a missing one', () => {
    const alert = buildDeadLetterAdminAlert({
      rows: [row({ id: 1, failed_reason: 'x'.repeat(400) }), row({ id: 2, failed_reason: '  \n' })],
      autoRetry,
    });
    const jobs = String(alert.values.jobs);
    expect(jobs).toContain(`${'x'.repeat(300)}…;`);
    expect(jobs).not.toContain('x'.repeat(301));
    expect(jobs).toContain('attempts: no reason recorded;');
  });

  it(`lists at most ${String(DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT)} jobs and counts the rest as "and N more"`, () => {
    const rows = Array.from({ length: DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT + 7 }, (_, index) =>
      row({ id: index + 1, job_id: `job-${String(index + 1)}` }),
    );
    const alert = buildDeadLetterAdminAlert({ rows, autoRetry });
    expect(alert.values.count).toBe(57);
    expect(alert.values.more).toBe(', and 7 more');
    const jobs = String(alert.values.jobs);
    expect(jobs.startsWith('mail (57): ')).toBe(true);
    expect(jobs).toContain('(job job-50,');
    expect(jobs).not.toContain('(job job-51,');
    expect(alert.dedupeKey).toBe('dead-letter:1-57:57');
  });
});
