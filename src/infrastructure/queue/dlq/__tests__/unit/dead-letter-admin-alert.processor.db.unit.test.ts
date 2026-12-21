import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { env } from '@/shared/config/env.config.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { database } from '@/infrastructure/database/connection.js';
import { dead_letter_jobs } from '@/infrastructure/queue/dlq/dead-letter.schema.js';
import {
  alertAdminsOfDeadLetterJobs,
  DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT,
} from '@/infrastructure/queue/dlq/dead-letter-admin-alert.processor.js';
import { sendTeamAlertEmail } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

async function seedDeadLetterRow(overrides: Partial<typeof dead_letter_jobs.$inferInsert> = {}) {
  const [row] = await database
    .insert(dead_letter_jobs)
    .values({
      source_queue: 'mail',
      dead_letter_queue: 'mail-dlq',
      job_name: 'send-email',
      job_id: 'mail-job',
      payload_summary: { mail_outbox_token: 'secret-looking-token' },
      failed_reason: 'Resend refused: daily quota reached',
      error_stack: 'Error: Resend refused\n    at send (resend.ts:1:1)',
      attempts_made: 5,
      max_attempts: 5,
      failed_at: new Date('2026-12-21T09:05:00.000Z'),
      ...overrides,
    })
    .returning();
  return row!;
}

async function alertedAt(id: number): Promise<Date | null> {
  const [row] = await database
    .select({ admin_alerted_at: dead_letter_jobs.admin_alerted_at })
    .from(dead_letter_jobs)
    .where(eq(dead_letter_jobs.id, id));
  return row?.admin_alerted_at ?? null;
}

async function alertEmails() {
  return operatorQuery<{ dedupe_key: string; subject: string; html: string }[]>`
    SELECT dedupe_key, subject, html FROM auth.mail_outbox
    WHERE dedupe_key LIKE 'team-alert:dead-letter:%' ORDER BY created_at, dedupe_key`;
}

/**
 * The admins' dead-letter alert against Postgres: one digest per run for the rows not yet alerted
 * and not auto-resolved, stamped `admin_alerted_at` only once the email went to the outbox, never
 * sent again, capped at the listed limit.
 */
describe('dead-letter admin alert (database)', () => {
  const adminEmails = env.GLOBAL_ADMIN_EMAILS;

  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    env.GLOBAL_ADMIN_EMAILS = 'ops@example.com';
  });

  afterEach(() => {
    env.GLOBAL_ADMIN_EMAILS = adminEmails;
  });

  it('emails one digest of the unalerted rows, skips auto-resolved ones, and does not resend next run', async () => {
    const mail = await seedDeadLetterRow();
    const intake = await seedDeadLetterRow({
      source_queue: 'instagram-webhook',
      dead_letter_queue: 'instagram-webhook-dlq',
      job_name: 'intake-instagram-webhook',
      failed_reason: 'no database slot within 2000 ms',
    });
    const resolved = await seedDeadLetterRow({
      source_queue: 'notification',
      dead_letter_queue: 'notification-dlq',
      job_name: 'dispatch-notification',
      auto_retry_resolved_at: new Date(),
    });

    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: sendTeamAlertEmail })).toBe(2);

    const emails = await alertEmails();
    expect(emails).toHaveLength(1);
    expect(emails[0]?.dedupe_key).toBe(
      `team-alert:dead-letter:${String(mail.id)}-${String(intake.id)}:2:ops@example.com`,
    );
    expect(emails[0]?.subject).toBe('2 background jobs reached the dead-letter queue');
    const html = emails[0]?.html ?? '';
    expect(html).toContain('mail (1): send-email');
    expect(html).toContain('instagram-webhook (1): intake-instagram-webhook');
    expect(html).toContain('no database slot within 2000 ms');
    expect(html).toContain('2026-12-21 14:35:00 IST / 2026-12-21T09:05:00.000Z UTC');
    expect(html).toContain('after 5/5 attempts');
    expect(html).toContain('pnpm tool:dlq-replay');
    expect(html).not.toContain('dispatch-notification');
    expect(html).not.toContain('resend.ts');
    expect(html).not.toContain('secret-looking-token');

    expect(await alertedAt(mail.id)).not.toBeNull();
    expect(await alertedAt(intake.id)).not.toBeNull();
    expect(await alertedAt(resolved.id)).toBeNull();

    // The next tick: nothing new, nothing sent.
    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: sendTeamAlertEmail })).toBe(0);
    expect(await alertEmails()).toHaveLength(1);

    // A new dead letter: only it goes out.
    const later = await seedDeadLetterRow({ job_name: 'send-email-later' });
    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: sendTeamAlertEmail })).toBe(1);
    const afterNew = await alertEmails();
    expect(afterNew).toHaveLength(2);
    expect(afterNew[1]?.subject).toBe('1 background jobs reached the dead-letter queue');
    expect(afterNew[1]?.html).toContain('send-email-later');
    expect(afterNew[1]?.html).not.toContain('intake-instagram-webhook');
    expect(await alertedAt(later.id)).not.toBeNull();
  });

  it('stamps nothing when the send fails or reaches no admin, and alerts on the next run', async () => {
    const row = await seedDeadLetterRow();

    const failingSender = vi.fn().mockRejectedValue(new Error('outbox down'));
    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: failingSender })).toBe(0);
    expect(failingSender).toHaveBeenCalledOnce();
    expect(await alertedAt(row.id)).toBeNull();

    env.GLOBAL_ADMIN_EMAILS = '';
    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: sendTeamAlertEmail })).toBe(0);
    expect(await alertedAt(row.id)).toBeNull();
    expect(await alertEmails()).toHaveLength(0);

    env.GLOBAL_ADMIN_EMAILS = 'ops@example.com';
    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: sendTeamAlertEmail })).toBe(1);
    expect(await alertedAt(row.id)).not.toBeNull();
    expect(await alertEmails()).toHaveLength(1);
  });

  it(`lists at most ${String(DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT)} jobs, says "and N more", and stamps every row it counted`, async () => {
    const total = DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT + 5;
    await database.insert(dead_letter_jobs).values(
      Array.from({ length: total }, (_, index) => ({
        source_queue: 'mail',
        dead_letter_queue: 'mail-dlq',
        job_name: `send-email-${String(index + 1)}`,
        payload_summary: {},
        failed_reason: 'Resend refused: daily quota reached',
        attempts_made: 5,
        max_attempts: 5,
        failed_at: new Date(Date.UTC(2026, 11, 21, 9, 0, index)),
      })),
    );

    expect(await alertAdminsOfDeadLetterJobs({ sendTeamAlert: sendTeamAlertEmail })).toBe(total);
    const [email] = await alertEmails();
    expect(email?.subject).toBe(`${String(total)} background jobs reached the dead-letter queue`);
    expect(email?.html).toContain(`mail (${String(total)}):`);
    expect(email?.html).toContain('send-email-50 ');
    expect(email?.html).not.toContain('send-email-51 ');
    expect(email?.html).toContain(', and 5 more');
    const [unalerted] = await operatorQuery<{ count: string }[]>`
      SELECT count(*)::text AS count FROM audit.dead_letter_jobs WHERE admin_alerted_at IS NULL`;
    expect(unalerted?.count).toBe('0');
  });
});
