import { Worker } from 'bullmq';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { runDlqAutoRetryJob } from '@/infrastructure/queue/dlq/dlq-auto-retry.processor.js';
import {
  alertAdminsOfDeadLetterJobs,
  type SendTeamAlert,
} from '@/infrastructure/queue/dlq/dead-letter-admin-alert.processor.js';
import { DLQ_AUTO_RETRY_QUEUE_NAME } from '@/infrastructure/queue/dlq/dlq-auto-retry.constants.js';
import {
  getRetentionWorkerOptions,
  RETENTION_WORKER_CONCURRENCY,
} from '@/infrastructure/queue/worker-runtime/worker-options.js';
import { buildWorkerHandle } from '@/infrastructure/queue/worker-runtime/worker-close.util.js';
import type { WorkerHandle } from '@/infrastructure/queue/bootstrap.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * BullMQ worker of the dead-letter tick: emails the admins the new dead letters, then replays the
 * replayable ledger rows whose circuits have recovered.
 *
 * @remarks
 * - **Algorithm:** each scheduled tick runs {@link alertAdminsOfDeadLetterJobs} first (so a row
 *   the sweeper resolves on its first tick is still alerted), then {@link runDlqAutoRetryJob};
 *   answers the sweeper's counters plus `adminAlertedCount`.
 * - **Failure modes:** the alert never throws; sweeper errors propagate to BullMQ retry/DLQ
 *   handling.
 * - **Side effects:** see {@link alertAdminsOfDeadLetterJobs} and {@link runDlqAutoRetryJob}.
 * - **Notes:** registered from worker bootstrap, which hands in notify's `sendTeamAlertEmail`;
 *   cron in `scheduler.ts`.
 */
export function createDlqAutoRetryWorker({
  sendTeamAlert,
}: {
  sendTeamAlert: SendTeamAlert;
}): WorkerHandle {
  const worker = new Worker(
    DLQ_AUTO_RETRY_QUEUE_NAME,
    async () => {
      const adminAlertedCount = await alertAdminsOfDeadLetterJobs({ sendTeamAlert });
      return { ...(await runDlqAutoRetryJob()), adminAlertedCount };
    },
    {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
      concurrency: RETENTION_WORKER_CONCURRENCY,
      ...getRetentionWorkerOptions(),
    },
  );

  worker.on('stalled', (jobId) => {
    logger.warn({ jobId, queue: DLQ_AUTO_RETRY_QUEUE_NAME }, 'dlq-auto-retry.stalled');
  });

  return buildWorkerHandle({ worker, queueName: DLQ_AUTO_RETRY_QUEUE_NAME });
}
