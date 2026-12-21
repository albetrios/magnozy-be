/**
 * Inspect, replay and discard jobs from BullMQ dead-letter queues (`<source-queue>-dlq`).
 *
 * Usage:
 *   pnpm tool:dlq-replay -- --list
 *   pnpm tool:dlq-replay -- --list notification-dlq
 *   pnpm tool:dlq-replay -- --replay notification-dlq --job-id dlq-notification-ntf_x-attempt-3 --actor-user-public-id usr_xxx [--dry-run]
 *   pnpm tool:dlq-replay -- --replay-all webhook-delivery-dlq --actor-user-public-id usr_xxx [--limit 10] [--dry-run]
 *   pnpm tool:dlq-replay -- --discard instagram-sending-repair-dlq --older-than 2026-12-20T00:00:00Z --actor-user-public-id usr_xxx [--limit 1000] [--dry-run]
 *
 * `--list` and `--discard` take any worker queue's DLQ; replay only the replayable ones
 * (`KNOWN_DEAD_LETTER_QUEUE_NAMES`). Discard removes the Redis snapshots dead-lettered before
 * `--older-than` and audits each; the Postgres dead-letter ledger keeps the record.
 */
import '@/shared/config/load-env-files.js';
import { closeDatabase } from '@/infrastructure/database/connection.js';
import { connectRedis, closeRedis } from '@/infrastructure/cache/redis.client.js';
import {
  closeBullMqRedis,
  connectBullMqRedis,
} from '@/infrastructure/cache/bullmq-redis.client.js';
import { closeDeadLetterQueues } from '@/infrastructure/queue/dlq/dead-letter.js';
import {
  discardDeadLetterJobs,
  listDeadLetterJobIds,
  listDeadLetterJobs,
  replayDeadLetterJob,
  resolveDeadLetterQueueNames,
} from '@/infrastructure/queue/dlq/dlq-replay.util.js';
import { closeNotificationQueue } from '@/domains/notify/sub-domains/notification/queues/notification.queue.js';
import { closeStripeWebhookQueue } from '@/domains/billing/sub-domains/stripe-webhook/queues/stripe-webhook.queue.js';
import { closeWebhookDeliveryQueue } from '@/domains/notify/sub-domains/webhook/webhook-delivery/queues/webhook-delivery.queue.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import { parseCommandLine } from '@tooling/setup/common/script.js';

function parseArguments(): {
  listOnly: boolean;
  deadLetterQueueName: string | undefined;
  replayJobId: string | undefined;
  replayAll: boolean;
  discard: string | undefined;
  olderThan: string | undefined;
  dryRun: boolean;
  limit: number;
  actorUserPublicId: string | undefined;
} {
  // `--list [queue-dlq]` and `--replay-all [queue-dlq]` take the queue as the one positional.
  const { values, positionals } = parseCommandLine({
    args: process.argv.slice(2),
    options: {
      list: { type: 'boolean' },
      replay: { type: 'string' },
      'replay-all': { type: 'boolean' },
      discard: { type: 'string' },
      'older-than': { type: 'string' },
      'dry-run': { type: 'boolean' },
      limit: { type: 'string' },
      'actor-user-public-id': { type: 'string' },
      'job-id': { type: 'string' },
    },
    maxPositionals: 1,
  });
  const replayAll = values['replay-all'] === true;
  const limit = Number.parseInt(values.limit ?? '50', 10);

  return {
    listOnly:
      values.list === true &&
      values.replay === undefined &&
      values.discard === undefined &&
      !replayAll,
    deadLetterQueueName: values.replay ?? positionals[0],
    replayJobId: values['job-id'],
    replayAll,
    discard: values.discard,
    olderThan: values['older-than'],
    dryRun: values['dry-run'] === true,
    limit: Number.isFinite(limit) && limit > 0 ? limit : 50,
    actorUserPublicId: values['actor-user-public-id'],
  };
}

async function main(): Promise<void> {
  const parsed = parseArguments();

  if (!(parsed.listOnly || parsed.replayJobId || parsed.replayAll || parsed.discard)) {
    console.error(
      'Usage: pnpm tool:dlq-replay -- --list [queue-dlq] | --replay <queue-dlq> --job-id <id> --actor-user-public-id <usr> [--dry-run] | --replay-all <queue-dlq> --actor-user-public-id <usr> [--limit N] [--dry-run] | --discard <queue-dlq> --older-than <ISO date> --actor-user-public-id <usr> [--limit N] [--dry-run]',
    );
    process.exitCode = 1;
    return;
  }

  const olderThan = new Date(parsed.olderThan ?? '');
  if (parsed.discard !== undefined && Number.isNaN(olderThan.getTime())) {
    console.error('--discard requires --older-than <ISO date>, e.g. 2026-12-20T00:00:00Z');
    process.exitCode = 1;
    return;
  }

  // Both clients, before any work: each rejects on its first failed connect. The DLQ clients below
  // retry forever (BullMQ needs `maxRetriesPerRequest: null`), so an unreachable queue Redis used
  // to leave the tool silent until killed.
  await connectRedis();
  await connectBullMqRedis();

  if (parsed.discard !== undefined) {
    // Any worker queue's DLQ, not only the replayable ones: a one-off job's record in a
    // non-replayable DLQ has no other way out before the 30-day mirror trim.
    const [name] = resolveDeadLetterQueueNames({ filter: parsed.discard, scope: 'all' });
    const result = await discardDeadLetterJobs(
      omitUndefined({
        deadLetterQueueName: name!,
        olderThan,
        dryRun: parsed.dryRun,
        limit: parsed.limit,
        actorUserPublicId: parsed.actorUserPublicId,
      }),
    );
    console.log(
      parsed.dryRun
        ? `[dry-run] ${name}: ${result.matched} of ${result.inspected} job(s) dead-lettered before ${olderThan.toISOString()} would be discarded`
        : `${name}: discarded ${result.discarded} of ${result.inspected} job(s) dead-lettered before ${olderThan.toISOString()}`,
    );
    if (result.inspected === parsed.limit) {
      console.log(
        `Read the first ${parsed.limit} job(s) only — rerun (or raise --limit) for the rest.`,
      );
    }
    return;
  }

  if (parsed.listOnly) {
    // Every worker queue's DLQ — the set the depth alert counts — not only the replayable ones,
    // read at once and printed in order.
    const names = resolveDeadLetterQueueNames({ filter: parsed.deadLetterQueueName, scope: 'all' });
    const listings = await Promise.all(names.map((name) => listDeadLetterJobs(name)));
    for (const line of listings.flat()) console.log(line);
    return;
  }

  const queueNames = resolveDeadLetterQueueNames({ filter: parsed.deadLetterQueueName });

  if (parsed.replayAll) {
    for (const name of queueNames) {
      // Read through the pooled, prefixed DLQ client: the bare Queue this used opened the default
      // key namespace, found nothing, and replayed nothing.
      const jobIds = await listDeadLetterJobIds({ deadLetterQueueName: name, limit: parsed.limit });
      for (const jobId of jobIds) {
        const result = await replayDeadLetterJob(
          omitUndefined({
            deadLetterQueueName: name,
            deadLetterJobId: jobId,
            dryRun: parsed.dryRun,
            actorUserPublicId: parsed.actorUserPublicId,
          }),
        );
        if (result.status === 'replayed') {
          console.log(
            parsed.dryRun
              ? `[dry-run] Would replay ${jobId} → ${result.originalQueue}`
              : `Replayed ${jobId} → ${result.originalQueue}`,
          );
        }
      }
    }
    return;
  }

  if (parsed.replayJobId && queueNames.length === 1) {
    const result = await replayDeadLetterJob(
      omitUndefined({
        deadLetterQueueName: queueNames[0]!,
        deadLetterJobId: parsed.replayJobId,
        dryRun: parsed.dryRun,
        actorUserPublicId: parsed.actorUserPublicId,
      }),
    );
    if (result.status === 'not_found') {
      console.error(`Job not found: ${parsed.replayJobId} in ${queueNames[0]}`);
      process.exitCode = 1;
      return;
    }
    if (result.status === 'payload_not_reconstructable') {
      console.error('Cannot reconstruct replay payload. Re-enqueue manually from Postgres.');
      process.exitCode = 1;
      return;
    }
    console.log(
      parsed.dryRun
        ? `[dry-run] Would replay → ${result.originalQueue}`
        : `Replayed ${parsed.replayJobId} → ${result.originalQueue}`,
    );
    return;
  }

  console.error('--replay requires --job-id, --actor-user-public-id, and a single DLQ queue name');
  process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // Replays go through each source queue's own producer, and the DLQ through pooled clients —
    // close them all or their Redis connections keep the process alive.
    await Promise.allSettled([
      closeDeadLetterQueues(),
      closeWebhookDeliveryQueue(),
      closeNotificationQueue(),
      closeStripeWebhookQueue(),
    ]);
    await closeRedis();
    await closeBullMqRedis();
    await closeDatabase();
  });
