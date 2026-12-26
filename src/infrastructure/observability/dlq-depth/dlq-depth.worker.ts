import { Worker } from 'bullmq';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { getDefaultWorkerOptions } from '@/infrastructure/queue/worker-runtime/worker-options.js';
import { buildWorkerHandle } from '@/infrastructure/queue/worker-runtime/worker-close.util.js';
import {
  removeRecoveredScheduledDeadLetters,
  sampleDeadLetterQueueDepths,
} from '@/infrastructure/observability/dlq-depth/dlq-depth.service.js';
import { WORKER_QUEUE_NAMES } from '@/infrastructure/queue/queue-catalog.js';
import { trimDeadLetterQueueMirrors } from '@/infrastructure/queue/dlq/dead-letter.js';
import {
  sampleBullMqSourceQueueWaitingDepth,
  sampleRedisMemorySaturation,
} from '@/infrastructure/observability/redis-saturation/redis-saturation.service.js';
import {
  DEFAULT_DLQ_DEPTH_CRON,
  DLQ_DEPTH_QUEUE_NAME,
  WORKER_HEARTBEAT_MONITOR_SLUG,
} from '@/infrastructure/observability/dlq-depth/dlq-depth.constants.js';
import { captureScheduledJobCheckIn } from '@/infrastructure/observability/sentry/sentry.js';
import { env } from '@/shared/config/env.config.js';
import type { WorkerHandle } from '@/infrastructure/queue/bootstrap.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * Creates the BullMQ worker that runs the observability tick on a schedule: per-source DLQ
 * depth, BullMQ source-queue waiting backlog, and cache Redis memory saturation — each reading
 * fanned into Sentry alerts plus structured logs — and trims the DLQ mirrors past their retention.
 *
 * @remarks
 * - **Algorithm:** per tick at concurrency 1, runs {@link removeRecoveredScheduledDeadLetters}
 *   (a scheduled run's snapshot goes once a later run of its schedule completed), then
 *   {@link sampleDeadLetterQueueDepths}, {@link trimDeadLetterQueueMirrors},
 *   {@link sampleBullMqSourceQueueWaitingDepth} and {@link sampleRedisMemorySaturation}. The
 *   recovery step and the last three are independently guarded so one probe failure cannot
 *   suppress the others. Last, it checks in to the Sentry Crons monitor `worker-heartbeat`.
 * - **Failure modes:** a DLQ sampler error propagates to BullMQ retry; the waiting-depth and
 *   memory samplers swallow their own errors (logged at warn). Stalled jobs are logged at warn.
 *   A tick that fails, or a worker that stopped, sends no check-in, so Sentry reports it missed.
 * - **Side effects:** Sentry warnings + logs when any DLQ exceeds `DLQ_DEPTH_WARN_THRESHOLD`,
 *   a source queue exceeds `QUEUE_WAITING_DEPTH_WARN_THRESHOLD`, or the Redis memory ratio
 *   crosses `REDIS_MEMORY_WARN_RATIO` / `REDIS_MEMORY_CRITICAL_RATIO`.
 * - **Notes:** repeatable schedule is registered in `src/infrastructure/queue/scheduler.ts`.
 */
export function createDlqDepthWorker(): WorkerHandle {
  const worker = new Worker(
    DLQ_DEPTH_QUEUE_NAME,
    async () => {
      // First, so the depth sample and its alert already see a recovered schedule's backlog gone.
      const recoveredDeadLetterCount = await removeRecoveredScheduledDeadLetters();
      const result = await sampleDeadLetterQueueDepths();
      const trimmedDeadLetterCount = await trimDeadLetterQueueMirrors({
        sourceQueueNames: WORKER_QUEUE_NAMES,
      });
      const waitingDepth = await sampleBullMqSourceQueueWaitingDepth();
      const memory = await sampleRedisMemorySaturation();
      logger.info(
        {
          queueCount: result.depths.length,
          trimmedDeadLetterCount,
          recoveredDeadLetterCount,
          waitingQueueCount: waitingDepth.depths.length,
          redisMemoryRatio: memory.ratio,
        },
        'queue.dlq.depth.sample.completed',
      );
      captureScheduledJobCheckIn({
        monitorSlug: WORKER_HEARTBEAT_MONITOR_SLUG,
        cronPattern: env.DLQ_DEPTH_CRON ?? DEFAULT_DLQ_DEPTH_CRON,
        timezone: env.SCHEDULER_TIMEZONE,
      });
    },
    {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
      concurrency: 1,
      ...getDefaultWorkerOptions(),
    },
  );

  worker.on('stalled', (jobId) => {
    logger.warn({ jobId, queueName: DLQ_DEPTH_QUEUE_NAME }, 'queue.dlq.depth.stalled');
  });

  return buildWorkerHandle({ worker, queueName: DLQ_DEPTH_QUEUE_NAME });
}
