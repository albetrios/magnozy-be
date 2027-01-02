import { readFile } from 'node:fs/promises';
import { constants, PerformanceObserver } from 'node:perf_hooks';
import { getHeapStatistics } from 'node:v8';
import { BYTES_PER_MEGABYTE } from '@/shared/constants/limits.constants.js';

const MICROSECONDS_PER_MILLISECOND = 1_000;

/** The kernel's CPU accounting of this container (cgroup v2); absent outside a Linux container. */
const CONTAINER_CPU_STATISTICS_PATH = '/sys/fs/cgroup/cpu.stat';

/** The part of a delay one cause must explain to be named as its cause ({@link resolveStallCause}). */
const STALL_CAUSE_MINIMUM_SHARE = 0.5;

/**
 * Why the event loop stood still, as `event_loop.stall` names it:
 * - `garbage_collection` — V8 stopped JavaScript to collect memory;
 * - `synchronous_work` — JavaScript or native code held the main thread, burning CPU;
 * - `process_not_running` — the main thread got no CPU: the container's CPU limit was used up, the
 *   host paused it, or it waited on a blocking read.
 */
export type StallCause = 'garbage_collection' | 'synchronous_work' | 'process_not_running';

/** What the process had used when it was read; two readings bound what a stretch of time cost. */
export interface ProcessReading {
  atMs: number;
  /** CPU of every thread: the main thread, V8's collector threads and libuv's pool. */
  processCpuUserMs: number;
  processCpuSystemMs: number;
  /** CPU of the main thread alone — what the event loop itself burned. */
  mainThreadCpuMs: number;
  /** Memory pages the process waited for the disk to bring back. */
  majorPageFaults: number;
}

/** One garbage-collection pause of the main thread, on the `performance.now()` clock. */
export interface GarbageCollectionPause {
  startedAtMs: number;
  durationMs: number;
  /** Part of a full (mark-compact) collection, as opposed to a young-generation one. */
  isFull: boolean;
}

/** The pauses inside a stretch of time, added up. */
export interface GarbageCollectionSummary {
  totalMs: number;
  longestMs: number;
  count: number;
  fullCount: number;
}

/** Remembers the recent garbage-collection pauses of this process. */
export interface GarbageCollectionLog {
  /** The pauses that overlap `fromMs`–`toMs`, each counted for the part inside it. */
  summarize(options: { fromMs: number; toMs: number }): GarbageCollectionSummary;
  close(): void;
}

/**
 * Reads what the process has used so far.
 *
 * @remarks
 * Algorithm: one `getrusage` for the process and one for the calling thread, a few microseconds
 * together. Failure modes: none. Side effects: none.
 */
export function readProcessUsage(atMs: number): ProcessReading {
  const usage = process.resourceUsage();
  const mainThreadCpu = process.threadCpuUsage();
  return {
    atMs,
    processCpuUserMs: usage.userCPUTime / MICROSECONDS_PER_MILLISECOND,
    processCpuSystemMs: usage.systemCPUTime / MICROSECONDS_PER_MILLISECOND,
    mainThreadCpuMs: (mainThreadCpu.user + mainThreadCpu.system) / MICROSECONDS_PER_MILLISECOND,
    majorPageFaults: usage.majorPageFault,
  };
}

/** Adds up the `pauses` that overlap `fromMs`–`toMs`, each for the part inside it. */
export function summarizeGarbageCollection({
  pauses,
  fromMs,
  toMs,
}: {
  pauses: Iterable<GarbageCollectionPause>;
  fromMs: number;
  toMs: number;
}): GarbageCollectionSummary {
  const summary = { totalMs: 0, longestMs: 0, count: 0, fullCount: 0 };
  for (const pause of pauses) {
    const overlapMs =
      Math.min(toMs, pause.startedAtMs + pause.durationMs) - Math.max(fromMs, pause.startedAtMs);
    if (overlapMs <= 0) continue;
    summary.totalMs += overlapMs;
    summary.longestMs = Math.max(summary.longestMs, overlapMs);
    summary.count += 1;
    if (pause.isFull) summary.fullCount += 1;
  }
  return summary;
}

/**
 * Names what a stall of `delayMs` was made of (see {@link StallCause}).
 *
 * @remarks
 * - **Algorithm:** garbage collection when its pauses cover at least half of the delay; otherwise
 *   synchronous work when the main thread burned CPU for at least half of it; otherwise the process
 *   was not running. Collection is asked first: a collector short of CPU pauses for long while the
 *   main thread itself burns little.
 * - **Failure modes:** none, but an estimate: the readings span the whole sample, so work done just
 *   before or after a short stall counts too. The log line carries the numbers beside the name.
 * - **Side effects:** none.
 */
export function resolveStallCause({
  delayMs,
  garbageCollectionMs,
  mainThreadCpuMs,
}: {
  delayMs: number;
  garbageCollectionMs: number;
  mainThreadCpuMs: number;
}): StallCause {
  const minimumMs = delayMs * STALL_CAUSE_MINIMUM_SHARE;
  if (garbageCollectionMs >= minimumMs) return 'garbage_collection';
  return mainThreadCpuMs >= minimumMs ? 'synchronous_work' : 'process_not_running';
}

/**
 * Whether a `gc` entry's kind belongs to a full collection.
 *
 * @remarks
 * Algorithm: V8 marks the heap for a full collection step by step and Node reports the start of that
 * marking under its own kind, so an idle server's longest pause can carry it. Failure modes: an
 * unknown or absent kind is not full. Side effects: none.
 */
export function isFullCollectionKind(kind: number | undefined): boolean {
  return (
    kind === constants.NODE_PERFORMANCE_GC_MAJOR ||
    kind === constants.NODE_PERFORMANCE_GC_INCREMENTAL
  );
}

/**
 * Starts remembering this process's garbage-collection pauses for `keepMs`.
 *
 * @remarks
 * - **Algorithm:** a `PerformanceObserver` on `gc` entries; pauses that ended more than `keepMs`
 *   before the newest one are dropped as new ones arrive.
 * - **Failure modes:** none.
 * - **Side effects:** one observer until `close()`. Node delivers an entry only two turns of the
 *   event loop after its pause ({@link afterGarbageCollectionRecords}).
 */
export function createGarbageCollectionLog({ keepMs }: { keepMs: number }): GarbageCollectionLog {
  let pauses: GarbageCollectionPause[] = [];
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      // Node's types leave `detail` off the base entry; a `gc` entry carries it.
      const detail = 'detail' in entry ? (entry.detail as { kind?: number } | null) : null;
      pauses.push({
        startedAtMs: entry.startTime,
        durationMs: entry.duration,
        isFull: isFullCollectionKind(detail?.kind),
      });
    }
    const newest = pauses.at(-1);
    if (newest === undefined) return;
    const oldestKeptMs = newest.startedAtMs - keepMs;
    pauses = pauses.filter((pause) => pause.startedAtMs + pause.durationMs >= oldestKeptMs);
  });
  observer.observe({ entryTypes: ['gc'] });
  return {
    summarize: ({ fromMs, toMs }) => summarizeGarbageCollection({ pauses, fromMs, toMs }),
    close: () => {
      observer.disconnect();
      pauses = [];
    },
  };
}

/**
 * Runs `callback` once the garbage-collection pauses before this call have been delivered.
 *
 * @remarks
 * Algorithm: Node queues a `gc` entry on one `setImmediate` and hands it to the observer on the
 * next, so a timer that fires right after a pause sees none of it; three turns later they are there.
 * Failure modes: `callback` must not throw. Side effects: none.
 */
export function afterGarbageCollectionRecords(callback: () => void): void {
  setImmediate(() => setImmediate(() => setImmediate(callback)));
}

/** The process's memory against the limits it lives under, in megabytes. */
export function readMemoryUsage(): {
  residentMegabytes: number;
  heapUsedMegabytes: number;
  heapLimitMegabytes: number;
} {
  const memory = process.memoryUsage();
  return {
    residentMegabytes: Math.round(memory.rss / BYTES_PER_MEGABYTE),
    heapUsedMegabytes: Math.round(memory.heapUsed / BYTES_PER_MEGABYTE),
    heapLimitMegabytes: Math.round(getHeapStatistics().heap_size_limit / BYTES_PER_MEGABYTE),
  };
}

/**
 * How long (ms) the container has been held back by its CPU limit since it started, or `null` where
 * the kernel does not say (no cgroup v2, not Linux).
 *
 * @remarks
 * - **Algorithm:** `throttled_usec` of {@link CONTAINER_CPU_STATISTICS_PATH}, read off the main
 *   thread. A total, so two stall lines apart give what was held back between them; 0 rules the
 *   limit out.
 * - **Failure modes:** none — an unreadable file is `null`.
 * - **Side effects:** one small file read.
 */
export async function readCpuLimitHeldBackMs(): Promise<number | null> {
  try {
    const statistics = await readFile(CONTAINER_CPU_STATISTICS_PATH, 'utf8');
    const throttled = /^throttled_usec (\d+)$/m.exec(statistics)?.[1];
    return throttled === undefined
      ? null
      : Math.round(Number(throttled) / MICROSECONDS_PER_MILLISECOND);
  } catch {
    return null;
  }
}
