import { constants } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  afterGarbageCollectionRecords,
  createGarbageCollectionLog,
  isFullCollectionKind,
  readCpuLimitHeldBackMs,
  readMemoryUsage,
  readProcessUsage,
  resolveStallCause,
  summarizeGarbageCollection,
} from '@/shared/utils/infrastructure/event-loop-stall-evidence.js';

/** Holds the main thread for `durationMs` without allocating. */
function holdMainThread(durationMs: number) {
  const endsAtMs = performance.now() + durationMs;
  let turns = 0;
  while (performance.now() < endsAtMs) turns += 1;
  return turns;
}

/** Stops the main thread for `durationMs` without using CPU, as a paused process does. */
function pauseMainThread(durationMs: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, durationMs);
}

/** Allocates `objectCount` objects, far more than the young generation holds, so V8 has to collect. */
function allocateOnMainThread(objectCount: number) {
  let kept: object[] = [];
  for (let index = 0; index < objectCount; index += 1) {
    kept.push({ values: [index, index + 1] });
    if (kept.length > 200_000) kept = [];
  }
  return kept.length;
}

describe('event-loop-stall-evidence', () => {
  describe('resolveStallCause', () => {
    it('names garbage collection first, even when it left the main thread little CPU', () => {
      expect(
        resolveStallCause({ delayMs: 400, garbageCollectionMs: 200, mainThreadCpuMs: 40 }),
      ).toBe('garbage_collection');
    });

    it('names synchronous work when the main thread burned CPU for at least half of the delay', () => {
      expect(
        resolveStallCause({ delayMs: 400, garbageCollectionMs: 199, mainThreadCpuMs: 200 }),
      ).toBe('synchronous_work');
    });

    it('names a process that was not running when neither explains the delay', () => {
      expect(
        resolveStallCause({ delayMs: 12_100, garbageCollectionMs: 90, mainThreadCpuMs: 300 }),
      ).toBe('process_not_running');
    });
  });

  it('counts only the part of a pause inside the asked stretch', () => {
    const pauses = [
      { startedAtMs: 0, durationMs: 100, isFull: true },
      { startedAtMs: 150, durationMs: 30, isFull: false },
      { startedAtMs: 190, durationMs: 60, isFull: true },
      { startedAtMs: 300, durationMs: 50, isFull: true },
    ];
    expect(summarizeGarbageCollection({ pauses, fromMs: 100, toMs: 200 })).toEqual({
      totalMs: 40,
      longestMs: 30,
      count: 2,
      fullCount: 1,
    });
  });

  it('has the collections of a stall once their records are delivered', async () => {
    const garbageCollectionLog = createGarbageCollectionLog({ keepMs: 10_000 });
    const fromMs = performance.now();
    allocateOnMainThread(3_000_000);
    const toMs = performance.now();
    await new Promise<void>((resolve) => afterGarbageCollectionRecords(resolve));
    const summary = garbageCollectionLog.summarize({ fromMs, toMs });
    garbageCollectionLog.close();
    expect(summary.count).toBeGreaterThan(0);
    expect(summary.totalMs).toBeGreaterThan(0);
    expect(summary.totalMs).toBeLessThanOrEqual(toMs - fromMs);
    expect(garbageCollectionLog.summarize({ fromMs, toMs }).count).toBe(0);
  });

  it('counts a full collection as full', async () => {
    setFlagsFromString('--expose-gc');
    const collectEverything = runInNewContext('gc') as () => void;
    setFlagsFromString('--no-expose-gc');
    const garbageCollectionLog = createGarbageCollectionLog({ keepMs: 10_000 });
    const fromMs = performance.now();
    collectEverything();
    const toMs = performance.now();
    await new Promise<void>((resolve) => afterGarbageCollectionRecords(resolve));
    const summary = garbageCollectionLog.summarize({ fromMs, toMs });
    garbageCollectionLog.close();
    expect(summary.fullCount).toBeGreaterThan(0);
  });

  it('counts the start of step-by-step marking as full, a young collection not', () => {
    expect(isFullCollectionKind(constants.NODE_PERFORMANCE_GC_MAJOR)).toBe(true);
    expect(isFullCollectionKind(constants.NODE_PERFORMANCE_GC_INCREMENTAL)).toBe(true);
    expect(isFullCollectionKind(constants.NODE_PERFORMANCE_GC_MINOR)).toBe(false);
    expect(isFullCollectionKind(undefined)).toBe(false);
  });

  it('tells a thread that worked from one that was not running', () => {
    const beforeWork = readProcessUsage(performance.now());
    holdMainThread(200);
    const afterWork = readProcessUsage(performance.now());
    pauseMainThread(200);
    const afterPause = readProcessUsage(performance.now());

    const workCpuMs = afterWork.mainThreadCpuMs - beforeWork.mainThreadCpuMs;
    const pauseCpuMs = afterPause.mainThreadCpuMs - afterWork.mainThreadCpuMs;
    expect(pauseCpuMs).toBeLessThan(workCpuMs);
    expect(
      resolveStallCause({ delayMs: 200, garbageCollectionMs: 0, mainThreadCpuMs: pauseCpuMs }),
    ).toBe('process_not_running');
  });

  it('reads memory in whole megabytes against the heap limit', () => {
    const memory = readMemoryUsage();
    expect(memory.residentMegabytes).toBeGreaterThan(0);
    expect(memory.heapUsedMegabytes).toBeGreaterThan(0);
    expect(memory.heapLimitMegabytes).toBeGreaterThan(memory.heapUsedMegabytes);
  });

  it('reads the held-back total as a number, or null where the kernel does not say', async () => {
    const heldBackMs = await readCpuLimitHeldBackMs();
    expect(heldBackMs === null || heldBackMs >= 0).toBe(true);
  });
});
