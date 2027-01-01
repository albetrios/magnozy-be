import { TEN_SECONDS_MS } from '@/shared/constants/ttl.constants.js';
import {
  afterGarbageCollectionRecords,
  createGarbageCollectionLog,
  readCpuLimitHeldBackMs,
  readMemoryUsage,
  readProcessUsage,
  resolveStallCause,
  type GarbageCollectionLog,
  type ProcessReading,
} from '@/shared/utils/infrastructure/event-loop-stall-evidence.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** Length of one stall-log window (ms): at most one `event_loop.stall` line is logged per window. */
export const EVENT_LOOP_STALL_WINDOW_MS = TEN_SECONDS_MS;

/** How many routes one `event_loop.stall` line names at most (the oldest in flight first). */
export const EVENT_LOOP_STALL_ROUTE_LIMIT = 20;

/** The route a request matched no route under, so the log never carries a raw URL. */
const UNMATCHED_ROUTE = '(unmatched)';

/** One request in flight: what the stall log names of it — never its URL, query, body or headers. */
interface InFlightRequest {
  method: string;
  route: string;
  startedAtMs: number;
}

/** The requests in flight on one route, as the stall log names them. */
export interface InFlightRouteSummary {
  method: string;
  /** The matched route pattern (`/api/v1/app/contacts/:contact_id`), never the raw URL. */
  route: string;
  count: number;
  /** Age (ms) of the oldest request in flight on this route. */
  oldestAgeMs: number;
}

/** The open stall-log window: the reading it starts from and the worst delays seen in it. */
interface StallWindow {
  start: ProcessReading;
  maxDelayMs: number;
  percentileDelayMs: number;
  hasLogged: boolean;
}

/** A stall as it was found: its window, and the readings around the one sample that held it. */
interface FoundStall {
  window: Readonly<StallWindow>;
  sampleStart: ProcessReading;
  sampleEnd: ProcessReading;
  memory: ReturnType<typeof readMemoryUsage>;
  inFlightRequestCount: number;
  inFlightRoutes: InFlightRouteSummary[];
}

/** In-flight request tracking and the stall log fed by the overload guard's event-loop samples. */
export interface EventLoopStallMonitor {
  /** Records a request as in flight (`onRequest`, after the guard decided to serve it). */
  trackRequestStart(options: {
    requestId: string;
    method: string;
    route: string | undefined;
    nowMs: number;
  }): void;
  /** Forgets a request (`onResponse`, `onRequestAbort`); a request never tracked is a no-op. */
  trackRequestEnd(requestId: string): void;
  /** Feeds one event-loop sample (the guard's 500 ms tick); logs `event_loop.stall` when over. */
  recordSample(options: { maxDelayMs: number; percentileDelayMs: number; nowMs: number }): void;
  /** How many requests are in flight now (tests and diagnostics). */
  inFlightRequestCount(): number;
  /** Stops watching garbage collections (the guard's `onClose`). */
  close(): void;
}

/**
 * Groups the in-flight requests by method and route pattern, oldest first, capped at
 * {@link EVENT_LOOP_STALL_ROUTE_LIMIT} routes.
 *
 * @remarks
 * Pure: reads nothing but its arguments, so the stall log's route list is unit-testable.
 */
export function summarizeInFlightRequests({
  requests,
  nowMs,
}: {
  requests: Iterable<InFlightRequest>;
  nowMs: number;
}): InFlightRouteSummary[] {
  const byRoute = new Map<string, InFlightRouteSummary>();
  for (const request of requests) {
    const key = `${request.method} ${request.route}`;
    const ageMs = Math.max(0, Math.round(nowMs - request.startedAtMs));
    const summary = byRoute.get(key);
    if (summary === undefined) {
      byRoute.set(key, {
        method: request.method,
        route: request.route,
        count: 1,
        oldestAgeMs: ageMs,
      });
    } else {
      summary.count += 1;
      summary.oldestAgeMs = Math.max(summary.oldestAgeMs, ageMs);
    }
  }
  return [...byRoute.values()]
    .sort((left, right) => right.oldestAgeMs - left.oldestAgeMs)
    .slice(0, EVENT_LOOP_STALL_ROUTE_LIMIT);
}

/**
 * Creates the event-loop stall monitor: tracks the requests in flight and, when the event-loop
 * delay of a window reaches `stallLogThresholdMs`, logs one `event_loop.stall` warning that names
 * them and what the stall was made of.
 *
 * @remarks
 * - **Algorithm:** the overload guard feeds every sample of the shared event-loop histogram (max and
 *   p99, before it resets it) to {@link EventLoopStallMonitor.recordSample}. A window opens at the
 *   sample before the first one past `windowMs`, so the window that holds a stall also holds the CPU
 *   the stall burned. The first sample whose window max reaches the threshold logs one warning: the
 *   window's max and p99 delay, its length and process CPU (process-wide, so no per-request CPU is
 *   claimed), the memory in use, the in-flight requests by method and route pattern
 *   ({@link summarizeInFlightRequests}) — and, for the one sample that held the stall
 *   (`stalledSample`), its length, the CPU of the process and of the main thread, the
 *   garbage-collection pauses and the pages read back from disk, from which `cause` is named
 *   ({@link resolveStallCause}). `cpuLimitHeldBackMs` is the container's total since its start.
 *   The requests are read the tick after the stall ends, so one still running then is named; one
 *   that held the loop and finished inside it shows as the slow `request.complete.slow` line.
 * - **Failure modes:** never throws — a failure building or writing the line is swallowed, as a
 *   diagnosis must never cost a request.
 * - **Side effects:** two `getrusage` calls per sample; one garbage-collection observer until
 *   `close()`; one map entry per request in flight, removed on response or abort; at most one
 *   warning per window, written a few event-loop turns after the stall, once Node has delivered its
 *   garbage collections ({@link afterGarbageCollectionRecords}).
 * - **Notes:** logs no URL, query, body, header or id of a person — the route pattern only.
 */
export function createEventLoopStallMonitor({
  stallLogThresholdMs,
  windowMs = EVENT_LOOP_STALL_WINDOW_MS,
  garbageCollectionLog = createGarbageCollectionLog({ keepMs: windowMs }),
}: {
  stallLogThresholdMs: number;
  windowMs?: number;
  garbageCollectionLog?: GarbageCollectionLog;
}): EventLoopStallMonitor {
  const inFlightRequests = new Map<string, InFlightRequest>();
  let window: StallWindow | null = null;
  let previousSample: ProcessReading | null = null;

  const logStall = async ({
    window: stallWindow,
    sampleStart,
    sampleEnd,
    ...found
  }: FoundStall) => {
    try {
      const garbageCollection = garbageCollectionLog.summarize({
        fromMs: sampleStart.atMs,
        toMs: sampleEnd.atMs,
      });
      const mainThreadCpuMs = sampleEnd.mainThreadCpuMs - sampleStart.mainThreadCpuMs;
      const { residentMegabytes, heapUsedMegabytes, heapLimitMegabytes } = found.memory;
      const cpuLimitHeldBackMs = await readCpuLimitHeldBackMs();
      logger.warn(
        {
          thresholdMs: stallLogThresholdMs,
          maxDelayMs: Math.round(stallWindow.maxDelayMs),
          ninetyNinthPercentileDelayMs: Math.round(stallWindow.percentileDelayMs),
          cause: resolveStallCause({
            delayMs: stallWindow.maxDelayMs,
            garbageCollectionMs: garbageCollection.totalMs,
            mainThreadCpuMs,
          }),
          stalledSample: {
            lengthMs: Math.round(sampleEnd.atMs - sampleStart.atMs),
            mainThreadCpuMs: Math.round(mainThreadCpuMs),
            processCpuMs: Math.round(
              sampleEnd.processCpuUserMs +
                sampleEnd.processCpuSystemMs -
                sampleStart.processCpuUserMs -
                sampleStart.processCpuSystemMs,
            ),
            garbageCollectionMs: Math.round(garbageCollection.totalMs),
            longestGarbageCollectionMs: Math.round(garbageCollection.longestMs),
            garbageCollectionCount: garbageCollection.count,
            fullGarbageCollectionCount: garbageCollection.fullCount,
            majorPageFaults: sampleEnd.majorPageFaults - sampleStart.majorPageFaults,
          },
          windowMs: Math.round(sampleEnd.atMs - stallWindow.start.atMs),
          cpuUserMs: Math.round(sampleEnd.processCpuUserMs - stallWindow.start.processCpuUserMs),
          cpuSystemMs: Math.round(
            sampleEnd.processCpuSystemMs - stallWindow.start.processCpuSystemMs,
          ),
          cpuLimitHeldBackMs,
          residentMegabytes,
          heapUsedMegabytes,
          heapLimitMegabytes,
          inFlightRequestCount: found.inFlightRequestCount,
          inFlightRoutes: found.inFlightRoutes,
        },
        'event_loop.stall',
      );
    } catch {
      // A diagnosis must never cost the process: the next window tries again.
    }
  };

  return {
    trackRequestStart({ requestId, method, route, nowMs }) {
      inFlightRequests.set(requestId, {
        method,
        route: route ?? UNMATCHED_ROUTE,
        startedAtMs: nowMs,
      });
    },
    trackRequestEnd(requestId) {
      inFlightRequests.delete(requestId);
    },
    recordSample({ maxDelayMs, percentileDelayMs, nowMs }) {
      try {
        const sampleEnd = readProcessUsage(nowMs);
        const sampleStart = previousSample ?? sampleEnd;
        previousSample = sampleEnd;
        if (window === null || nowMs - window.start.atMs >= windowMs) {
          window = { start: sampleStart, maxDelayMs: 0, percentileDelayMs: 0, hasLogged: false };
        }
        window.maxDelayMs = Math.max(window.maxDelayMs, maxDelayMs);
        window.percentileDelayMs = Math.max(window.percentileDelayMs, percentileDelayMs);
        if (!window.hasLogged && window.maxDelayMs >= stallLogThresholdMs) {
          window.hasLogged = true;
          const found: FoundStall = {
            window: { ...window },
            sampleStart,
            sampleEnd,
            memory: readMemoryUsage(),
            inFlightRequestCount: inFlightRequests.size,
            inFlightRoutes: summarizeInFlightRequests({
              requests: inFlightRequests.values(),
              nowMs,
            }),
          };
          afterGarbageCollectionRecords(() => void logStall(found));
        }
      } catch {
        // A diagnosis must never cost the process: the next window tries again.
      }
    },
    inFlightRequestCount() {
      return inFlightRequests.size;
    },
    close() {
      garbageCollectionLog.close();
    },
  };
}
