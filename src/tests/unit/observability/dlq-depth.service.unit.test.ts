import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetJobCounts = vi.fn();
const mockClose = vi.fn();
const mockQueueConstructor = vi.fn();
const mockGetJobs = vi.fn();

vi.mock('bullmq', () => ({
  Queue: class MockQueue {
    getJobCounts = mockGetJobCounts;
    close = mockClose;
    readonly queueName: string;
    getJobs = (...parameters: unknown[]) => mockGetJobs(this.queueName, ...parameters);
    constructor(name: string) {
      this.queueName = name;
      mockQueueConstructor(name);
    }
  },
}));

vi.mock('@/infrastructure/observability/sentry/sentry.js', () => ({
  captureMessage: vi.fn(),
}));

describe('sampleDeadLetterQueueDepths', () => {
  beforeEach(() => {
    mockGetJobCounts.mockReset();
    mockClose.mockReset();
    mockQueueConstructor.mockClear();
    mockGetJobCounts.mockResolvedValue({ waiting: 0, failed: 0 });
  });

  it('returns depth samples for each dead-letter queue', async () => {
    const { sampleDeadLetterQueueDepths } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );
    const { WORKER_QUEUE_NAMES } = await import('@/infrastructure/queue/queue-catalog.js');

    const result = await sampleDeadLetterQueueDepths();

    expect(result.depths.length).toBe(WORKER_QUEUE_NAMES.length);
    expect(result.depths.map((entry) => entry.deadLetterQueueName)).toEqual(
      WORKER_QUEUE_NAMES.map((name) => `${name}-dlq`),
    );
    expect(mockGetJobCounts).toHaveBeenCalledTimes(WORKER_QUEUE_NAMES.length);
  });

  // sec-DLQ-scrape: a fresh connect + close per DLQ, run sequentially, took 30 s+ on a hosted
  // Redis and turned every /metrics scrape into an edge 502. The sampler must reuse the pooled
  // dead-letter clients (no per-call close) so repeated passes cost one round trip.
  it('reuses the pooled dead-letter clients across passes and never closes them', async () => {
    const { sampleDeadLetterQueueDepths } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );
    const { WORKER_QUEUE_NAMES } = await import('@/infrastructure/queue/queue-catalog.js');
    const constructionsBefore = mockQueueConstructor.mock.calls.length;

    await sampleDeadLetterQueueDepths();
    const constructionsAfterFirstPass = mockQueueConstructor.mock.calls.length;
    await sampleDeadLetterQueueDepths();

    expect(constructionsAfterFirstPass - constructionsBefore).toBeLessThanOrEqual(
      WORKER_QUEUE_NAMES.length,
    );
    expect(mockQueueConstructor.mock.calls.length).toBe(constructionsAfterFirstPass);
    expect(mockClose).not.toHaveBeenCalled();
  });

  it('queries every dead-letter queue concurrently rather than one after another', async () => {
    const { sampleDeadLetterQueueDepths } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );
    const { WORKER_QUEUE_NAMES } = await import('@/infrastructure/queue/queue-catalog.js');
    let inFlight = 0;
    let peakInFlight = 0;
    mockGetJobCounts.mockImplementation(async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { waiting: 1, failed: 2 };
    });

    const result = await sampleDeadLetterQueueDepths();

    expect(peakInFlight).toBe(WORKER_QUEUE_NAMES.length);
    expect(result.depths.every((entry) => entry.total === 3)).toBe(true);
  });
});

describe('removeRecoveredScheduledDeadLetters', () => {
  const repairQueue = 'instagram-sending-repair';
  const repairDeadLetterQueue = `${repairQueue}-dlq`;

  function snapshot(originalJobId: string): {
    data: { original_job_id: string };
    remove: ReturnType<typeof vi.fn>;
  } {
    return {
      data: { original_job_id: originalJobId },
      remove: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    mockGetJobs.mockReset();
    mockGetJobs.mockResolvedValue([]);
  });

  // A Dec 2026 outage left 30 repair-run snapshots that kept queue.dlq.depth.high firing for days
  // after the repairs ran again: a scheduled run redone by a later run is history, and goes.
  it('removes a scheduled run once a later run of the same schedule completed', async () => {
    const recovered = snapshot('repeat:instagram-watch-live-check:1000');
    const notYetRecovered = snapshot('repeat:instagram-repair-counts:5000');
    mockGetJobs.mockImplementation(async (queueName: string) => {
      if (queueName.endsWith(repairDeadLetterQueue)) return [recovered, notYetRecovered];
      if (queueName.endsWith(repairQueue)) {
        return [
          { id: 'repeat:instagram-watch-live-check:2000' },
          { id: 'repeat:instagram-repair-counts:4000' },
        ];
      }
      return [];
    });
    const { removeRecoveredScheduledDeadLetters } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );

    await expect(removeRecoveredScheduledDeadLetters()).resolves.toBe(1);

    expect(recovered.remove).toHaveBeenCalledOnce();
    expect(notYetRecovered.remove).not.toHaveBeenCalled();
  });

  it('never removes a one-off job: another job succeeding proves nothing about it', async () => {
    const oneOff = snapshot('notification-ntf_abc');
    mockGetJobs.mockImplementation(async (queueName: string) =>
      queueName.endsWith('notification-dlq') ? [oneOff] : [{ id: 'notification-ntf_later' }],
    );
    const { removeRecoveredScheduledDeadLetters } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );

    await expect(removeRecoveredScheduledDeadLetters()).resolves.toBe(0);

    expect(oneOff.remove).not.toHaveBeenCalled();
  });

  it('reads no completed jobs for a queue whose DLQ holds no scheduled run', async () => {
    const { removeRecoveredScheduledDeadLetters } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );

    await removeRecoveredScheduledDeadLetters();

    const completedReads = mockGetJobs.mock.calls.filter(([, types]) =>
      (types as string[]).includes('completed'),
    );
    expect(completedReads).toEqual([]);
  });

  it('keeps checking the other queues when one fails', async () => {
    const recovered = snapshot('repeat:instagram-watch-live-check:1000');
    mockGetJobs.mockImplementation(async (queueName: string) => {
      if (queueName.endsWith('mail-dlq')) throw new Error('redis down');
      if (queueName.endsWith(repairDeadLetterQueue)) return [recovered];
      if (queueName.endsWith(repairQueue))
        return [{ id: 'repeat:instagram-watch-live-check:2000' }];
      return [];
    });
    const { removeRecoveredScheduledDeadLetters } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.service.js'
    );

    await expect(removeRecoveredScheduledDeadLetters()).resolves.toBe(1);
  });
});
