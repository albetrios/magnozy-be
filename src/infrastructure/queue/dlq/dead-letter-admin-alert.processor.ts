import i18next from 'i18next';
import type { TeamAlertEmailInput } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import {
  MAINTENANCE_SCOPE,
  withMaintenanceDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  type DeadLetterJobAdminAlertRow,
  findDeadLetterJobsForAdminAlert,
  markDeadLetterJobsAdminAlerted,
} from '@/infrastructure/queue/dlq/dead-letter.repository.js';
import { DLQ_REPLAY_SOURCE_QUEUE_NAMES } from '@/infrastructure/queue/dlq/dlq-replay.util.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** At most this many ledger rows go into one digest; the rest wait for the next tick. */
const DEAD_LETTER_ADMIN_ALERT_SCAN_LIMIT = 500;

/**
 * At most this many rows are listed one by one in the digest; the others read "and N more".
 *
 * @remarks
 * Notes: every row the run read is still counted and stamped — the cap shortens the email only.
 */
export const DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT = 50;

/** A failed reason is cut to its first line and at most this many characters. */
const FAILED_REASON_MAX_CHARACTERS = 300;

/**
 * The team-alert sender the composition root hands in — notify's `sendTeamAlertEmail` (shared
 * infrastructure never imports a domain at runtime).
 *
 * @remarks
 * Notes: answers how many addresses were emailed; `0` means none (no `GLOBAL_ADMIN_EMAILS`, no
 * mail configuration).
 */
export type SendTeamAlert = (input: TeamAlertEmailInput) => Promise<number>;

/**
 * Which dead letters the auto-retry sweeper will still replay — the digest says so per row.
 *
 * @remarks
 * Notes: mirrors `runDlqAutoRetryJob`: enabled, a replayable source queue, a lineage under the
 * replay limit.
 */
export interface DeadLetterAutoRetrySettings {
  enabled: boolean;
  maxCount: number;
  sourceQueues: readonly string[];
}

/** India Standard Time, the team's clock, as `YYYY-MM-DD HH:MM:SS`. */
const INDIA_STANDARD_TIME_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** A time on the team's clock (India Standard Time), `YYYY-MM-DD HH:MM:SS`. */
function formatIndiaStandardTime(date: Date): string {
  const parts = Object.fromEntries(
    INDIA_STANDARD_TIME_FORMAT.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/** The team alerts' copy, in English (the team's language). */
function teamAlertText({
  key,
  values = {},
}: {
  key: string;
  values?: Readonly<Record<string, string | number>>;
}): string {
  return i18next.t(`common:teamAlerts.${key}`, {
    lng: 'en',
    interpolation: { escapeValue: false },
    ...values,
  });
}

/** The first line of a failed reason, trimmed and cut — never the stack. */
function firstLineOfReason(failedReason: string): string {
  const firstLine = (failedReason.split('\n')[0] ?? '').trim();
  if (firstLine.length === 0) return teamAlertText({ key: 'deadLetterJobsNoReason' });
  return firstLine.length > FAILED_REASON_MAX_CHARACTERS
    ? `${firstLine.slice(0, FAILED_REASON_MAX_CHARACTERS)}…`
    : firstLine;
}

/** Whether the auto-retry sweeper will still replay this row. */
function isAutoRetryCandidate({
  row,
  autoRetry,
}: {
  row: DeadLetterJobAdminAlertRow;
  autoRetry: DeadLetterAutoRetrySettings;
}): boolean {
  return (
    autoRetry.enabled &&
    autoRetry.sourceQueues.includes(row.source_queue) &&
    row.replay_depth < autoRetry.maxCount
  );
}

/** One row of the digest. */
function jobLine({
  row,
  autoRetry,
}: {
  row: DeadLetterJobAdminAlertRow;
  autoRetry: DeadLetterAutoRetrySettings;
}): string {
  return teamAlertText({
    key: 'deadLetterJobsJobLine',
    values: {
      jobName: row.job_name,
      jobId: row.job_id ?? teamAlertText({ key: 'deadLetterJobsNone' }),
      ledgerRowId: row.id,
      failedAtIndia: formatIndiaStandardTime(row.failed_at),
      failedAtUtc: row.failed_at.toISOString(),
      attemptsMade: row.attempts_made,
      maxAttempts: row.max_attempts,
      reason: firstLineOfReason(row.failed_reason),
      autoRetry: teamAlertText({
        key: isAutoRetryCandidate({ row, autoRetry })
          ? 'deadLetterJobsAutoRetryYes'
          : 'deadLetterJobsAutoRetryNo',
      }),
    },
  });
}

/**
 * The admins' dead-letter digest — pure: the team-alert values (`deadLetterJobs` copy) and its
 * once key, for the rows not yet alerted.
 *
 * @remarks
 * - **Algorithm:** the first {@link DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT} rows (oldest failure
 *   first) listed one by one, grouped per source queue in first-failure order, each queue headed
 *   by its count among all the rows; per row the job name and id, the ledger row id, the failed
 *   time in India Standard Time and UTC, attempts made / max, the failed reason's first line, and
 *   whether the auto-retry sweeper will still replay it. "And N more" past the cap; the replay
 *   line names `pnpm tool:dlq-replay` and the queues it can replay.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** never the stack or the payload. The key is `dead-letter:<first id>-<last id>:<count>`,
 *   so a run retried over the same rows sends nothing twice.
 */
export function buildDeadLetterAdminAlert({
  rows,
  autoRetry,
}: {
  rows: readonly DeadLetterJobAdminAlertRow[];
  autoRetry: DeadLetterAutoRetrySettings;
}): TeamAlertEmailInput {
  const countByQueue = new Map<string, number>();
  for (const row of rows) {
    countByQueue.set(row.source_queue, (countByQueue.get(row.source_queue) ?? 0) + 1);
  }
  const listedRows = rows.slice(0, DEAD_LETTER_ADMIN_ALERT_LISTED_LIMIT);
  const linesByQueue = new Map<string, string[]>();
  for (const row of listedRows) {
    const lines = linesByQueue.get(row.source_queue) ?? [];
    lines.push(jobLine({ row, autoRetry }));
    linesByQueue.set(row.source_queue, lines);
  }
  const queueSections = [...linesByQueue].map(([sourceQueue, lines]) =>
    teamAlertText({
      key: 'deadLetterJobsQueueLine',
      values: {
        sourceQueue,
        count: countByQueue.get(sourceQueue) ?? lines.length,
        jobs: lines.join(' · '),
      },
    }),
  );
  const moreCount = rows.length - listedRows.length;
  const ids = rows.map((row) => row.id);
  return {
    key: 'deadLetterJobs',
    values: {
      count: rows.length,
      queueCount: countByQueue.size,
      jobs: queueSections.join(' | '),
      more:
        moreCount > 0
          ? teamAlertText({ key: 'deadLetterJobsMore', values: { count: moreCount } })
          : '',
      replay: teamAlertText({
        key: 'deadLetterJobsReplay',
        values: { replayableQueues: autoRetry.sourceQueues.join(', ') },
      }),
    },
    dedupeKey: `dead-letter:${String(Math.min(...ids))}-${String(Math.max(...ids))}:${String(rows.length)}`,
  };
}

/**
 * The admins' dead-letter alert: when background jobs reach the dead-letter ledger
 * (`audit.dead_letter_jobs`), the platform admins (`GLOBAL_ADMIN_EMAILS`) get ONE digest email per
 * run — never one per job — and each row is alerted once.
 *
 * @remarks
 * - **Algorithm:** in the system-table maintenance context, the rows with no `admin_alerted_at`
 *   and no `auto_retry_resolved_at` (oldest first, at most
 *   {@link DEAD_LETTER_ADMIN_ALERT_SCAN_LIMIT}); none → `0`. Otherwise
 *   {@link buildDeadLetterAdminAlert} and `sendTeamAlert`; only when it emailed at least one
 *   address, the rows are stamped `admin_alerted_at` (again in the maintenance context).
 * - **Failure modes:** never throws — a failed read, send or stamp is logged (counts only) and
 *   answers `0`; the rows stay unstamped and the next tick tries again (the once key keeps the
 *   same rows to one email per address).
 * - **Side effects:** mail outbox rows and mail jobs (through `sendTeamAlert`); `admin_alerted_at`
 *   writes; log lines.
 * - **Notes:** no `GLOBAL_ADMIN_EMAILS` (or no mail configuration) → the sender answers `0`,
 *   nothing is stamped (debug log) and the rows are alerted once an address is set. Runs on the
 *   `dlq-auto-retry` tick before the sweeper, so a row the sweeper resolves on its first tick is
 *   still alerted. Returns how many rows the digest carried.
 */
export async function alertAdminsOfDeadLetterJobs({
  sendTeamAlert,
}: {
  sendTeamAlert: SendTeamAlert;
}): Promise<number> {
  try {
    const rows = await withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.SYSTEM_TABLE_WORKER,
      callback: () =>
        findDeadLetterJobsForAdminAlert({ limit: DEAD_LETTER_ADMIN_ALERT_SCAN_LIMIT }),
    });
    if (rows.length === 0) return 0;
    const emailedCount = await sendTeamAlert(
      buildDeadLetterAdminAlert({
        rows,
        autoRetry: {
          enabled: env.DLQ_AUTO_RETRY_ENABLED,
          maxCount: env.DLQ_AUTO_RETRY_MAX_COUNT,
          sourceQueues: DLQ_REPLAY_SOURCE_QUEUE_NAMES,
        },
      }),
    );
    if (emailedCount === 0) {
      logger.debug({ rowCount: rows.length }, 'dlq.admin_alert.skipped');
      return 0;
    }
    await withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.SYSTEM_TABLE_WORKER,
      callback: () => markDeadLetterJobsAdminAlerted(rows.map((row) => row.id)),
    });
    logger.info({ rowCount: rows.length, addressCount: emailedCount }, 'dlq.admin_alert.sent');
    return rows.length;
  } catch (error) {
    logger.warn(
      { errorName: error instanceof Error ? error.name : typeof error },
      'dlq.admin_alert.failed',
    );
    return 0;
  }
}
