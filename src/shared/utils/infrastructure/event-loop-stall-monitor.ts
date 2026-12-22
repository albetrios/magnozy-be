import { BYTES_PER_MEGABYTE } from '@/shared/constants/limits.constants.js';
import { TEN_SECONDS_MS } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** Length of one stall-log window (ms): at most one `event_loop.stall` line is logged per window. */
export const EVENT_LOOP_STALL_WINDOW_MS = TEN_SECONDS_MS;

/** How many routes one `event_loop.stall` line names at most (the oldest in flight first). */
export const EVENT_LOOP_STALL_ROUTE_LIMIT = 20;

/** The route a request matched no route under, so the log never carries a raw URL. */
const UNMATCHED_ROUTE = '(unmatched)';

const MICROSECONDS_PER_MILLISECOND = 1_000;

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

/** The open stall-log window: its start, its CPU reading then and the worst delays seen in it. */
interface StallWindow {
  startedAtMs: number;
  cpuAtStart: NodeJS.CpuUsage;
  maxDelayMs: number;
  percentileDelayMs: number;
  hasLogged: boolean;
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
 * delay of a window reaches `stallLogThresholdMs`, logs one `event_loop.stall` warning naming them.
 *
 * @remarks
 * - **Algorithm:** the overload guard feeds every sample of the shared event-loop histogram (max and
 *   p99, before it resets it) to {@link EventLoopStallMonitor.recordSample}. A window opens at the
 *   sample before the first one past `windowMs`, so the window that holds a stall also holds the CPU
 *   the stall burned. The first sample whose window max reaches the threshold logs one warning, with
 *   the window's max and p99 delay, its length, the process CPU (user and system ms,
 *   `process.cpuUsage()` delta — process-wide, so no per-request CPU is claimed), the heap in use and
 *   the in-flight requests by method and route pattern ({@link summarizeInFlightRequests}). The line
 *   is logged the tick after the stall ends, so a request still running then is named; one that
 *   held the loop and finished inside it shows as the slow `request.complete.slow` line beside it.
 * - **Failure modes:** never throws — a failure building or writing the line is swallowed, as a
 *   diagnosis must never cost a request.
 * - **Side effects:** one `process.cpuUsage()` per sample; one map entry per request in flight,
 *   removed on response or abort; at most one warning per window.
 * - **Notes:** logs no URL, query, body, header or id of a person — the route pattern only.
 */
export function createEventLoopStallMonitor({
  stallLogThresholdMs,
  windowMs = EVENT_LOOP_STALL_WINDOW_MS,
}: {
  stallLogThresholdMs: number;
  windowMs?: number;
}): EventLoopStallMonitor {
  const inFlightRequests = new Map<string, InFlightRequest>();
  let window: StallWindow | null = null;
  let previousSample: { atMs: number; cpu: NodeJS.CpuUsage } | null = null;

  const logStall = ({
    stallWindow,
    nowMs,
    cpu,
  }: {
    stallWindow: StallWindow;
    nowMs: number;
    cpu: NodeJS.CpuUsage;
  }) => {
    logger.warn(
      {
        thresholdMs: stallLogThresholdMs,
        maxDelayMs: Math.round(stallWindow.maxDelayMs),
        ninetyNinthPercentileDelayMs: Math.round(stallWindow.percentileDelayMs),
        windowMs: Math.round(nowMs - stallWindow.startedAtMs),
        cpuUserMs: Math.round(
          (cpu.user - stallWindow.cpuAtStart.user) / MICROSECONDS_PER_MILLISECOND,
        ),
        cpuSystemMs: Math.round(
          (cpu.system - stallWindow.cpuAtStart.system) / MICROSECONDS_PER_MILLISECOND,
        ),
        heapUsedMegabytes: Math.round(process.memoryUsage().heapUsed / BYTES_PER_MEGABYTE),
        inFlightRequestCount: inFlightRequests.size,
        inFlightRoutes: summarizeInFlightRequests({ requests: inFlightRequests.values(), nowMs }),
      },
      'event_loop.stall',
    );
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
        const cpu = process.cpuUsage();
        if (window === null || nowMs - window.startedAtMs >= windowMs) {
          window = {
            startedAtMs: previousSample?.atMs ?? nowMs,
            cpuAtStart: previousSample?.cpu ?? cpu,
            maxDelayMs: 0,
            percentileDelayMs: 0,
            hasLogged: false,
          };
        }
        previousSample = { atMs: nowMs, cpu };
        window.maxDelayMs = Math.max(window.maxDelayMs, maxDelayMs);
        window.percentileDelayMs = Math.max(window.percentileDelayMs, percentileDelayMs);
        if (!window.hasLogged && window.maxDelayMs >= stallLogThresholdMs) {
          window.hasLogged = true;
          logStall({ stallWindow: window, nowMs, cpu });
        }
      } catch {
        // A diagnosis must never cost the process: the next window tries again.
      }
    },
    inFlightRequestCount() {
      return inFlightRequests.size;
    },
  };
}
