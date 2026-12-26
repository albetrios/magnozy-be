import { beforeEach, describe, expect, it, vi } from 'vitest';

const workerState = vi.hoisted(() => ({
  processors: new Map<string, () => Promise<unknown>>(),
  options: new Map<string, Record<string, unknown>>(),
}));

const sampleIdempotencyCardinalityMock = vi.fn();
const sampleDeadLetterQueueDepthsMock = vi.fn();
const sampleBullMqSourceQueueWaitingDepthMock = vi.fn();
const sampleRedisMemorySaturationMock = vi.fn();
const trimDeadLetterQueueMirrorsMock = vi.fn();
const removeRecoveredScheduledDeadLettersMock = vi.fn();
const captureScheduledJobCheckInMock = vi.fn();

vi.mock('bullmq', () => ({
  Worker: vi.fn().mockImplementation(function WorkerMock(queueName, processor, options) {
    workerState.processors.set(queueName, processor);
    workerState.options.set(queueName, options);
    return {
      on: vi.fn(),
      close: vi.fn(),
    };
  }),
}));

vi.mock('@/infrastructure/queue/connection.js', () => ({
  getBullMQKeyPrefix: () => 'test:bull',
  getBullMQConnectionOptions: () => ({ host: 'redis.test' }),
  getBullMQProducerConnectionOptions: () => ({ host: 'redis.test', enableOfflineQueue: false }),
}));

vi.mock('@/infrastructure/queue/worker-runtime/worker-close.util.js', () => ({
  buildWorkerHandle: ({ worker, queueName }: { worker: unknown; queueName: string }) => ({
    worker,
    queueName,
    close: async () => undefined,
  }),
}));

vi.mock(
  '@/infrastructure/observability/idempotency-cardinality/idempotency-cardinality.service.js',
  () => ({
    sampleIdempotencyCardinality: (...parameters: unknown[]) =>
      sampleIdempotencyCardinalityMock(...parameters),
  }),
);

vi.mock('@/infrastructure/observability/dlq-depth/dlq-depth.service.js', () => ({
  sampleDeadLetterQueueDepths: (...parameters: unknown[]) =>
    sampleDeadLetterQueueDepthsMock(...parameters),
  removeRecoveredScheduledDeadLetters: (...parameters: unknown[]) =>
    removeRecoveredScheduledDeadLettersMock(...parameters),
}));

vi.mock('@/infrastructure/queue/queue-catalog.js', () => ({
  WORKER_QUEUE_NAMES: ['mail', 'notification'],
}));

vi.mock('@/infrastructure/queue/dlq/dead-letter.js', () => ({
  trimDeadLetterQueueMirrors: (...parameters: unknown[]) =>
    trimDeadLetterQueueMirrorsMock(...parameters),
}));

vi.mock('@/infrastructure/observability/redis-saturation/redis-saturation.service.js', () => ({
  sampleBullMqSourceQueueWaitingDepth: (...parameters: unknown[]) =>
    sampleBullMqSourceQueueWaitingDepthMock(...parameters),
  sampleRedisMemorySaturation: (...parameters: unknown[]) =>
    sampleRedisMemorySaturationMock(...parameters),
}));

vi.mock('@/infrastructure/observability/sentry/sentry.js', () => ({
  captureScheduledJobCheckIn: (...parameters: unknown[]) =>
    captureScheduledJobCheckInMock(...parameters),
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('observability workers', () => {
  beforeEach(() => {
    workerState.processors.clear();
    workerState.options.clear();
    sampleIdempotencyCardinalityMock.mockReset();
    sampleDeadLetterQueueDepthsMock.mockReset();
    sampleBullMqSourceQueueWaitingDepthMock.mockReset();
    captureScheduledJobCheckInMock.mockReset();
    sampleRedisMemorySaturationMock.mockReset();
    sampleBullMqSourceQueueWaitingDepthMock.mockResolvedValue({ depths: [] });
    sampleRedisMemorySaturationMock.mockResolvedValue({
      usedMemory: 0,
      maxMemory: 0,
      ratio: null,
    });
  });

  it('idempotency-cardinality worker samples Redis cardinality on its queue', async () => {
    sampleIdempotencyCardinalityMock.mockResolvedValue({
      observedCount: 7,
      scanTruncated: false,
    });

    const { createIdempotencyCardinalityWorker } = await import(
      '@/infrastructure/observability/idempotency-cardinality/idempotency-cardinality.worker.js'
    );

    const handle = createIdempotencyCardinalityWorker();
    const result = await workerState.processors.get('idempotency-cardinality')?.();

    expect(handle.queueName).toBe('idempotency-cardinality');
    expect(workerState.options.get('idempotency-cardinality')).toEqual(
      expect.objectContaining({ concurrency: 1 }),
    );
    expect(sampleIdempotencyCardinalityMock).toHaveBeenCalledOnce();
    expect(result).toEqual({ observedCount: 7, scanTruncated: false });
  });

  it('dlq-depth worker samples dead-letter queue depths on its queue and trims every mirror', async () => {
    sampleDeadLetterQueueDepthsMock.mockResolvedValue({
      depths: [{ queueName: 'mail-dlq', failedCount: 2 }],
    });
    trimDeadLetterQueueMirrorsMock.mockResolvedValue(0);
    removeRecoveredScheduledDeadLettersMock.mockResolvedValue(0);

    const { createDlqDepthWorker } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.worker.js'
    );

    const handle = createDlqDepthWorker();
    const result = await workerState.processors.get('dlq-depth')?.();

    expect(handle.queueName).toBe('dlq-depth');
    expect(workerState.options.get('dlq-depth')).toEqual(
      expect.objectContaining({ concurrency: 1 }),
    );
    expect(sampleDeadLetterQueueDepthsMock).toHaveBeenCalledOnce();
    // A recovered schedule's backlog is cleared before the depth is sampled, so the alert sees it gone.
    expect(removeRecoveredScheduledDeadLettersMock.mock.invocationCallOrder[0]).toBeLessThan(
      sampleDeadLetterQueueDepthsMock.mock.invocationCallOrder[0] ?? 0,
    );
    // The mirrors are trimmed past their 30-day retention on every tick.
    expect(trimDeadLetterQueueMirrorsMock).toHaveBeenCalledWith({
      sourceQueueNames: ['mail', 'notification'],
    });
    expect(sampleBullMqSourceQueueWaitingDepthMock).toHaveBeenCalledOnce();
    expect(sampleRedisMemorySaturationMock).toHaveBeenCalledOnce();
    expect(result).toBeUndefined();
    expect(captureScheduledJobCheckInMock).toHaveBeenCalledExactlyOnceWith({
      monitorSlug: 'worker-heartbeat',
      cronPattern: expect.stringMatching(/^\S+( \S+){4}$/),
      timezone: expect.any(String),
    });
  });

  it('dlq-depth worker sends no check-in for a tick that failed', async () => {
    removeRecoveredScheduledDeadLettersMock.mockResolvedValue(0);
    sampleDeadLetterQueueDepthsMock.mockRejectedValue(new Error('redis down'));

    const { createDlqDepthWorker } = await import(
      '@/infrastructure/observability/dlq-depth/dlq-depth.worker.js'
    );
    createDlqDepthWorker();

    await expect(workerState.processors.get('dlq-depth')?.()).rejects.toThrow('redis down');
    expect(captureScheduledJobCheckInMock).not.toHaveBeenCalled();
  });
});
