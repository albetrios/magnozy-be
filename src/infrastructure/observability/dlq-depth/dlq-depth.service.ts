import {
  type DeadLetterJobData,
  getDeadLetterQueueClient,
  getDeadLetterQueueName,
  listDeadLetterQueueNames,
} from '@/infrastructure/queue/dlq/dead-letter.js';
import { getOrCreateQueueClient } from '@/infrastructure/observability/metrics/bullmq-metrics.js';
import { captureMessage } from '@/infrastructure/observability/sentry/sentry.js';
import { WORKER_QUEUE_NAMES } from '@/infrastructure/queue/queue-catalog.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * One-pass dead-letter queue depth snapshot returned by
 * {@link sampleDeadLetterQueueDepths} — `waiting + failed` counts per DLQ.
 *
 * @remarks
 * - **Algorithm:** the inner `depths` array preserves the order of
 *   `WORKER_QUEUE_NAMES` so consumers can join by index.
 * - **Failure modes:** queues that fail to connect raise inside the sampler and
 *   abort the call; partial results are not returned.
 * - **Side effects:** none from the type itself.
 * - **Notes:** consumed by the DLQ depth worker and `getTotalDeadLetterJobCount`.
 */
export interface DlqDepthSampleResult {
  readonly depths: ReadonlyArray<{
    readonly deadLetterQueueName: string;
    readonly waiting: number;
    readonly failed: number;
    readonly total: number;
  }>;
}

/**
 * Samples waiting + failed counts on every per-source DLQ and raises a Sentry
 * warning whenever a single queue crosses `DLQ_DEPTH_WARN_THRESHOLD`.
 *
 * @remarks
 * - **Algorithm:** maps `WORKER_QUEUE_NAMES` to `<source>-dlq`, reads
 *   `getJobCounts('waiting','failed')` on every queue **concurrently** through the pooled
 *   dead-letter clients ({@link getDeadLetterQueueClient}), and aggregates totals in list order.
 * - **Failure modes:** a Redis error on any queue rejects the whole sample (`Promise.all`);
 *   partial results are not returned. Nothing is closed here — the pooled clients live until
 *   `closeDeadLetterQueues()` at shutdown.
 * - **Side effects:** Sentry `captureMessage({ message: 'queue.dlq.depth.high', … })` and structured log
 *   when `total >= warnThreshold`; the first call opens one Redis connection per DLQ.
 * - **Notes:** driven by `createDlqDepthWorker`'s repeatable schedule and by every `/metrics`
 *   scrape and verbose `/readyz`. It used to open, query and close a fresh `Queue` per DLQ
 *   **sequentially** — on a hosted Redis with ~200 ms RTT that is 26 × (connect + script load +
 *   count + close) ≈ 30 s+, which tripped the platform edge timeout and turned every scrape
 *   into a 502 (sec-DLQ-scrape). One pass now costs a single round trip.
 */
export async function sampleDeadLetterQueueDepths(): Promise<DlqDepthSampleResult> {
  const warnThreshold = env.DLQ_DEPTH_WARN_THRESHOLD;
  const deadLetterQueueNames = listDeadLetterQueueNames(WORKER_QUEUE_NAMES);

  const depths = await Promise.all(
    deadLetterQueueNames.map(async (deadLetterQueueName) => {
      const counts = await getDeadLetterQueueClient(deadLetterQueueName).getJobCounts(
        'waiting',
        'failed',
      );
      const waiting = counts.waiting ?? 0;
      const failed = counts.failed ?? 0;
      const total = waiting + failed;

      if (total >= warnThreshold) {
        logger.warn(
          { deadLetterQueueName, waiting, failed, total, warnThreshold },
          'queue.dlq.depth.high',
        );
        captureMessage({
          message: 'queue.dlq.depth.high',
          options: {
            level: 'warning',
            extra: { deadLetterQueueName, waiting, failed, total, warnThreshold },
          },
        });
      }

      return { deadLetterQueueName, waiting, failed, total };
    }),
  );

  return { depths };
}

/**
 * Convenience aggregator that returns the cluster-wide DLQ backlog.
 *
 * @remarks
 * - **Algorithm:** runs {@link sampleDeadLetterQueueDepths} and sums each entry's
 *   `total` (waiting + failed).
 * - **Failure modes:** propagates any error from the sampler.
 * - **Side effects:** same as the sampler — Sentry alerts may fire as a side
 *   effect of reading per-queue counts.
 * - **Notes:** used by health-check probes that just need a single scalar.
 */
export async function getTotalDeadLetterJobCount(): Promise<number> {
  const sample = await sampleDeadLetterQueueDepths();
  return sample.depths.reduce((total, entry) => total + entry.total, 0);
}

/** A scheduled run's BullMQ job id: `repeat:<scheduler id>:<run time in ms>`. */
const SCHEDULED_RUN_JOB_ID = /^repeat:(.+):(\d+)$/;

/**
 * Newest completed jobs read per source queue when looking for a later successful run. The
 * scheduled queues keep their last 100 completed runs (`SCHEDULED_QUEUE_DEFAULT_JOB_OPTIONS` in
 * `scheduler.ts`), so this covers every run they still hold.
 */
const COMPLETED_RUN_SCAN_LIMIT = 200;

function parseScheduledRun(
  jobId: string | undefined,
): { schedulerId: string; runAt: number } | null {
  const match = jobId ? SCHEDULED_RUN_JOB_ID.exec(jobId) : null;
  if (!(match?.[1] && match[2])) return null;
  return { schedulerId: match[1], runAt: Number(match[2]) };
}

/**
 * Removes the dead-letter snapshots of scheduled runs whose schedule has since completed a later
 * run, so an outage's backlog clears itself once the cause is fixed.
 *
 * @remarks
 * - **Why:** a scheduled job (a repair, sweep or retention run) that failed for good is redone by
 *   its own next run. Once a later run of the same schedule completes, the snapshot is history,
 *   yet it kept `queue.dlq.depth.high` firing until the 30-day mirror trim — after a Dec 2026
 *   outage, 30 such snapshots held the Instagram repair DLQ over the threshold for days.
 * - **Algorithm:** per source queue, concurrently: read its DLQ's waiting snapshots; keep those
 *   whose original job id is a scheduled run (`repeat:<scheduler>:<ms>`); if any, read the queue's
 *   newest completed jobs and remove each snapshot whose scheduler has a completed run scheduled
 *   after it.
 * - **Failure modes:** a Redis error on one queue is logged
 *   (`queue.dead_letter.recovery_check_failed`) and leaves the others to finish; the next tick
 *   retries it.
 * - **Side effects:** removes Redis snapshots only. One-off jobs (an email, a webhook delivery, a
 *   notification) are never touched — another job's success proves nothing about them — and the
 *   Postgres dead-letter ledger keeps every failure on record.
 * - **Notes:** run on every DLQ-depth tick, before the depth sample. Returns the number removed.
 */
export async function removeRecoveredScheduledDeadLetters(): Promise<number> {
  const removedCounts = await Promise.all(
    WORKER_QUEUE_NAMES.map(async (sourceQueueName) => {
      const deadLetterQueueName = getDeadLetterQueueName(sourceQueueName);
      try {
        const snapshots = await getDeadLetterQueueClient(deadLetterQueueName).getJobs(['waiting']);
        const scheduledSnapshots = snapshots.flatMap((snapshot) => {
          const run = parseScheduledRun(
            (snapshot.data as DeadLetterJobData | undefined)?.original_job_id,
          );
          return run ? [{ snapshot, run }] : [];
        });
        if (scheduledSnapshots.length === 0) return 0;

        const completedJobs = await getOrCreateQueueClient(sourceQueueName).getJobs(
          ['completed'],
          0,
          COMPLETED_RUN_SCAN_LIMIT - 1,
        );
        const latestCompletedRunAt = new Map<string, number>();
        for (const job of completedJobs) {
          const run = parseScheduledRun(job.id);
          if (run && run.runAt > (latestCompletedRunAt.get(run.schedulerId) ?? -1)) {
            latestCompletedRunAt.set(run.schedulerId, run.runAt);
          }
        }

        let removed = 0;
        for (const { snapshot, run } of scheduledSnapshots) {
          if ((latestCompletedRunAt.get(run.schedulerId) ?? -1) > run.runAt) {
            await snapshot.remove();
            removed += 1;
          }
        }
        if (removed > 0) {
          logger.info(
            { deadLetterQueue: deadLetterQueueName, removed },
            'queue.dead_letter.recovered',
          );
        }
        return removed;
      } catch (error) {
        logger.warn(
          {
            deadLetterQueue: deadLetterQueueName,
            error: error instanceof Error ? error.message : String(error),
          },
          'queue.dead_letter.recovery_check_failed',
        );
        return 0;
      }
    }),
  );
  return removedCounts.reduce((total, removed) => total + removed, 0);
}
