/** BullMQ queue — repeatable schedule: `src/infrastructure/queue/scheduler.ts`. */
export const DLQ_DEPTH_QUEUE_NAME = 'dlq-depth';

/** Schedule of the observability tick when `DLQ_DEPTH_CRON` is unset: every 15 minutes. */
export const DEFAULT_DLQ_DEPTH_CRON = '*/15 * * * *';

/** Sentry Crons monitor the tick checks in to; a missed check-in means the worker stopped. */
export const WORKER_HEARTBEAT_MONITOR_SLUG = 'worker-heartbeat';
