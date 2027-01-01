import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterGarbageCollectionRecords } from '@/shared/utils/infrastructure/event-loop-stall-evidence.js';
import {
  createEventLoopStallMonitor,
  EVENT_LOOP_STALL_ROUTE_LIMIT,
  summarizeInFlightRequests,
} from '@/shared/utils/infrastructure/event-loop-stall-monitor.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

const THRESHOLD_MS = 200;
const WINDOW_MS = 10_000;

/** The `event_loop.stall` lines logged so far. */
function stallLines(warning: { mock: { calls: unknown[][] } }) {
  return warning.mock.calls.filter((call) => call[1] === 'event_loop.stall');
}

/** Lets every stall found so far be written: its garbage collections, then its container read. */
async function settleStallLines() {
  await new Promise<void>((resolve) => afterGarbageCollectionRecords(resolve));
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
}

describe('event-loop-stall-monitor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs nothing while the event loop stays under the threshold', async () => {
    const warning = vi.spyOn(logger, 'warn');
    const monitor = createEventLoopStallMonitor({ stallLogThresholdMs: THRESHOLD_MS });
    monitor.trackRequestStart({ requestId: 'a', method: 'GET', route: '/x', nowMs: 0 });
    for (let tick = 1; tick <= 40; tick++) {
      monitor.recordSample({ maxDelayMs: 199, percentileDelayMs: 40, nowMs: tick * 500 });
    }
    await settleStallLines();
    monitor.close();
    expect(stallLines(warning)).toEqual([]);
  });

  it('logs one line per window naming the routes in flight, never a raw URL', async () => {
    const warning = vi.spyOn(logger, 'warn');
    const monitor = createEventLoopStallMonitor({
      stallLogThresholdMs: THRESHOLD_MS,
      windowMs: WINDOW_MS,
    });
    monitor.recordSample({ maxDelayMs: 10, percentileDelayMs: 10, nowMs: 0 });
    monitor.trackRequestStart({
      requestId: 'first',
      method: 'POST',
      route: '/api/v1/app/contacts/:contact_id',
      nowMs: 100,
    });
    monitor.trackRequestStart({
      requestId: 'second',
      method: 'POST',
      route: '/api/v1/app/contacts/:contact_id',
      nowMs: 1_500,
    });
    monitor.trackRequestStart({
      requestId: 'third',
      method: 'GET',
      route: undefined,
      nowMs: 2_000,
    });

    monitor.recordSample({ maxDelayMs: 2_400, percentileDelayMs: 2_400, nowMs: 3_000 });
    monitor.recordSample({ maxDelayMs: 900, percentileDelayMs: 900, nowMs: 3_500 });
    await settleStallLines();

    const lines = stallLines(warning);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.[0]).toMatchObject({
      thresholdMs: THRESHOLD_MS,
      maxDelayMs: 2_400,
      ninetyNinthPercentileDelayMs: 2_400,
      windowMs: 3_000,
      inFlightRequestCount: 3,
      inFlightRoutes: [
        { method: 'POST', route: '/api/v1/app/contacts/:contact_id', count: 2, oldestAgeMs: 2_900 },
        { method: 'GET', route: '(unmatched)', count: 1, oldestAgeMs: 1_000 },
      ],
    });
    expect(lines[0]?.[0]).toHaveProperty('cpuUserMs');
    expect(lines[0]?.[0]).toHaveProperty('cpuSystemMs');
    expect(lines[0]?.[0]).toHaveProperty('heapUsedMegabytes');

    // The next window logs again when the loop stalls again.
    monitor.recordSample({ maxDelayMs: 300, percentileDelayMs: 300, nowMs: 13_000 });
    await settleStallLines();
    monitor.close();
    expect(stallLines(warning)).toHaveLength(2);
  });

  it('says what the stalled sample was made of and the memory it ran in', async () => {
    const warning = vi.spyOn(logger, 'warn');
    const summarize = vi.fn(() => ({ totalMs: 1_600, longestMs: 1_500, count: 3, fullCount: 1 }));
    const monitor = createEventLoopStallMonitor({
      stallLogThresholdMs: THRESHOLD_MS,
      garbageCollectionLog: { summarize, close: () => undefined },
    });
    monitor.recordSample({ maxDelayMs: 10, percentileDelayMs: 10, nowMs: 0 });
    monitor.recordSample({ maxDelayMs: 10, percentileDelayMs: 10, nowMs: 500 });
    monitor.recordSample({ maxDelayMs: 2_000, percentileDelayMs: 2_000, nowMs: 2_600 });
    await settleStallLines();

    expect(summarize).toHaveBeenCalledWith({ fromMs: 500, toMs: 2_600 });
    expect(stallLines(warning)).toHaveLength(1);
    const line = stallLines(warning)[0]?.[0] as Record<string, unknown>;
    expect(line).toMatchObject({
      cause: 'garbage_collection',
      windowMs: 2_600,
      stalledSample: {
        lengthMs: 2_100,
        garbageCollectionMs: 1_600,
        longestGarbageCollectionMs: 1_500,
        garbageCollectionCount: 3,
        fullGarbageCollectionCount: 1,
        mainThreadCpuMs: expect.any(Number),
        processCpuMs: expect.any(Number),
        majorPageFaults: expect.any(Number),
      },
    });
    expect(line.residentMegabytes).toBeGreaterThan(0);
    expect(line.heapLimitMegabytes).toBeGreaterThan(line.heapUsedMegabytes as number);
    expect(line).toHaveProperty('cpuLimitHeldBackMs');
  });

  it('forgets a request once it ends', () => {
    const monitor = createEventLoopStallMonitor({ stallLogThresholdMs: THRESHOLD_MS });
    monitor.trackRequestStart({ requestId: 'a', method: 'GET', route: '/x', nowMs: 0 });
    expect(monitor.inFlightRequestCount()).toBe(1);
    monitor.trackRequestEnd('a');
    monitor.trackRequestEnd('never-tracked');
    monitor.close();
    expect(monitor.inFlightRequestCount()).toBe(0);
  });

  it('never throws when logging fails', async () => {
    const warning = vi.spyOn(logger, 'warn').mockImplementation(() => {
      throw new Error('log sink down');
    });
    const monitor = createEventLoopStallMonitor({ stallLogThresholdMs: THRESHOLD_MS });
    expect(() =>
      monitor.recordSample({ maxDelayMs: 5_000, percentileDelayMs: 5_000, nowMs: 0 }),
    ).not.toThrow();
    // A rejection left unhandled by the deferred write would fail this run.
    await settleStallLines();
    monitor.close();
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it('caps the route list, oldest first', () => {
    const requests = Array.from({ length: EVENT_LOOP_STALL_ROUTE_LIMIT + 5 }, (_, index) => ({
      method: 'GET',
      route: `/route-${index}`,
      startedAtMs: index,
    }));
    const summary = summarizeInFlightRequests({ requests, nowMs: 1_000 });
    expect(summary).toHaveLength(EVENT_LOOP_STALL_ROUTE_LIMIT);
    expect(summary[0]?.oldestAgeMs).toBe(1_000);
    expect(summary.at(-1)?.oldestAgeMs).toBeLessThan(summary[0]?.oldestAgeMs ?? 0);
  });
});
