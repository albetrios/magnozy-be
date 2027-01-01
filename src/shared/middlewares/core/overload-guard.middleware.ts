import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { env } from '@/shared/config/env.config.js';
import { ServiceUnavailableError } from '@/shared/errors/index.js';
import { getSharedEventLoopHistogram } from '@/shared/utils/infrastructure/event-loop-monitor.js';
import { createEventLoopStallMonitor } from '@/shared/utils/infrastructure/event-loop-stall-monitor.js';
import {
  getActiveOrganizationRlsCheckoutCount,
  getOldestConnectionWaitMs,
} from '@/infrastructure/database/pool/organization-rls-checkout-counter.js';

/** Nanoseconds in one millisecond — the histogram records nanoseconds. */
const NANOSECONDS_PER_MILLISECOND = 1_000_000;

/** Sampling cadence for the event-loop-delay probe (ms). */
const OVERLOAD_SAMPLE_INTERVAL_MS = 500;

/** `Retry-After` (seconds) advertised on a shed 503 so clients back off instead of hot-looping. */
const OVERLOAD_RETRY_AFTER_SECONDS = 1;

/**
 * Paths never shed: liveness/readiness must answer so the orchestrator does not kill or de-route a
 * process that is merely busy, and `/metrics` must stay scrapable during overload.
 */
const OVERLOAD_ALLOWLISTED_PATHS = new Set(['/livez', '/readyz', '/metrics']);

/**
 * Pure shed decision for the overload guard: returns `true` when a request should be rejected
 * with 503.
 *
 * @remarks
 * Allowlisted paths ({@link OVERLOAD_ALLOWLISTED_PATHS}) are never shed; any other path sheds when
 * EITHER the event-loop delay both recent samples held has reached `thresholdMs` (CPU saturation) OR
 * the in-flight organization-RLS pool checkouts have reached `dbCheckoutShedThreshold` (DB-pool saturation —
 * a distinct mode the event-loop signal cannot see, since waiting on a pooled connection leaves the
 * loop idle) OR the oldest unit of work still waiting for a connection has waited
 * `connectionWaitShedMs` (a slow database: the queue is short but does not drain).
 * `dbCheckoutShedThreshold <= 0` / `connectionWaitShedMs <= 0` disable those conditions. A route
 * marked `config.overloadNeverShed` (`isNeverShed`) is never shed, like the allowlisted paths.
 * Extracted as a pure function so the decision is unit-testable without driving the real event
 * loop or fake timers.
 */
export function shouldShedRequest(options: {
  path: string;
  /** The route is marked `config.overloadNeverShed` — served whatever the signals read. */
  isNeverShed?: boolean;
  /** The event-loop delay (ms) each of the last two samples reached. */
  recentEventLoopDelayMs: number;
  thresholdMs: number;
  activeDbCheckouts: number;
  dbCheckoutShedThreshold: number;
  oldestConnectionWaitMs: number;
  connectionWaitShedMs: number;
}): boolean {
  return resolveShedReason(options) !== null;
}

/** Why a request is shed ({@link shouldShedRequest}), or `null` when it is served. */
function resolveShedReason(options: Parameters<typeof shouldShedRequest>[0]) {
  if (options.isNeverShed === true || OVERLOAD_ALLOWLISTED_PATHS.has(options.path)) {
    return null;
  }
  if (options.recentEventLoopDelayMs >= options.thresholdMs) {
    return 'event_loop_overload';
  }
  if (
    options.dbCheckoutShedThreshold > 0 &&
    options.activeDbCheckouts >= options.dbCheckoutShedThreshold
  ) {
    return 'database_pool_overload';
  }
  if (
    options.connectionWaitShedMs > 0 &&
    options.oldestConnectionWaitMs >= options.connectionWaitShedMs
  ) {
    return 'database_pool_wait_overload';
  }
  return null;
}

/**
 * Load-shedding valve: returns `503 Service Unavailable` (with `Retry-After`) on `onRequest` when
 * the p99 event-loop delay stays at or above the configured `OVERLOAD_MAX_EVENT_LOOP_DELAY_MS` (env)
 * for two samples in a row.
 *
 * @remarks
 * - **Algorithm:** sheds on any of three independent saturation signals. (1) An event loop that
 *   stays blocked: a shared `monitorEventLoopDelay` histogram is sampled every
 *   {@link OVERLOAD_SAMPLE_INTERVAL_MS} and reset each tick; the `onRequest` hook reads the lower
 *   p99 of the last two samples (cached, no per-request syscall) and sheds from
 *   `env.OVERLOAD_MAX_EVENT_LOOP_DELAY_MS`. Two, because a sample holds at most about fifty
 *   readings, so its p99 is its longest pause: one pause (a garbage collection, a host hiccup) is
 *   over by the time it is read, and shedding on it refused every request of the next half second.
 *   (2) DB-pool saturation: the hook reads the
 *   live in-process checkout gauge — units of work running or still waiting for a connection — and
 *   sheds at `ceil(DATABASE_POOL_MAX × shedRatio)`. The default ratio (10) lets a queue nine times
 *   the pool's size form first, so a burst the pool drains in milliseconds is served, not shed.
 *   (3) A slow database: the oldest unit of work still waiting for a connection has waited
 *   `env.OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS` — new requests get a fast 503 instead of queuing behind
 *   it until `DATABASE_POOL_ACQUIRE_TIMEOUT_MS` fails them slowly. A route marked
 *   `config.overloadNeverShed` (Meta's Instagram webhook delivery) is never shed: Meta's retries
 *   are not timely, and a shed delivery is a comment answered late. All throw
 *   {@link ServiceUnavailableError} with `Retry-After`.
 * - **Why:** without a valve, a backlog grows an unbounded queue and tail latency runs to multiple
 *   seconds. Shedding bounds the tail — requests the box cannot serve promptly get a fast, cheap
 *   503 instead of occupying a worker for seconds. Each rejection is one log line, the error
 *   handler's `request.service_unavailable` warning, whose `reason` is the internal signal
 *   (`event_loop_overload`, `database_pool_overload` or `database_pool_wait_overload`) the error
 *   carries as its `logReason`; the 503 itself carries no `reason` — the error handler shows a 503's
 *   stable reason to the client (launch D34), and this signal is internal. The event-loop signal
 *   alone is blind to pool exhaustion: a request awaiting a pooled connection leaves the loop *idle*,
 *   so without the pool condition requests would queue for a pooled connection until
 *   `DATABASE_POOL_ACQUIRE_TIMEOUT_MS`. The pool ratio (`env.OVERLOAD_DB_POOL_SHED_RATIO`, `0`
 *   disables) is decoupled from the alerter's `DATABASE_POOL_ACTIVE_CRITICAL_RATIO` so shedding
 *   tunes independently.
 * - **Failure modes:** none surfaced to healthy traffic — at sane thresholds the guard is dormant
 *   under normal load. Allowlisted health/metrics paths are never shed.
 * - **Stall log:** each sample's max and p99 also feed the event-loop stall monitor
 *   (`createEventLoopStallMonitor`, `env.EVENT_LOOP_STALL_LOG_MS`, 0 disables): a window whose
 *   delay reaches that threshold logs one `event_loop.stall` warning naming the requests in flight
 *   by method and route pattern — tracked here from `onRequest` (once served, health and metrics
 *   paths left out) to `onResponse` / `onRequestAbort` — so the code that held the loop can be found
 *   (the Dec 22 overload logged only the shed 503s and the slow completions).
 * - **Side effects:** one shared `monitorEventLoopDelay` histogram + one unref'd interval timer
 *   (both cleared on `onClose`); the histogram is reset on `onReady` so the boot's own stall is
 *   never sampled as load; reads an in-process counter; one map entry per request in flight while
 *   the stall log is on; throws on shed.
 */
const overloadGuardMiddleware: FastifyPluginAsync = async (application) => {
  const shedThresholdMs = env.OVERLOAD_MAX_EVENT_LOOP_DELAY_MS;
  // Precompute the absolute checkout count at which to shed (0 ⇒ pool-saturation shedding disabled).
  const dbCheckoutShedThreshold =
    env.OVERLOAD_DB_POOL_SHED_RATIO > 0
      ? Math.ceil(env.DATABASE_POOL_MAX * env.OVERLOAD_DB_POOL_SHED_RATIO)
      : 0;
  // The delay both of the last two samples reached: one pause fills one sample and sheds nothing.
  let recentEventLoopDelayMs = 0;
  let previousSampleDelayMs = 0;
  const histogram = getSharedEventLoopHistogram();

  // The stall log (`EVENT_LOOP_STALL_LOG_MS`, 0 disables) reads the same samples before each reset.
  const stallMonitor =
    env.EVENT_LOOP_STALL_LOG_MS > 0
      ? createEventLoopStallMonitor({ stallLogThresholdMs: env.EVENT_LOOP_STALL_LOG_MS })
      : null;

  const sampleTimer = setInterval(() => {
    const sampleDelayMs = histogram.percentile(99) / NANOSECONDS_PER_MILLISECOND;
    recentEventLoopDelayMs = Math.min(previousSampleDelayMs, sampleDelayMs);
    previousSampleDelayMs = sampleDelayMs;
    stallMonitor?.recordSample({
      maxDelayMs: histogram.max / NANOSECONDS_PER_MILLISECOND,
      percentileDelayMs: sampleDelayMs,
      nowMs: performance.now(),
    });
    histogram.reset();
  }, OVERLOAD_SAMPLE_INTERVAL_MS);
  sampleTimer.unref();
  // The histogram starts recording at registration, so the boot itself — importing modules,
  // compiling route schemas, between the I/O awaits that keep the loop turning — would land in the
  // first sample as one long stall and shed the first requests a fresh process serves. That stall
  // is the boot, not load: open the first sample window when the application is ready.
  application.addHook('onReady', async () => {
    histogram.reset();
    recentEventLoopDelayMs = 0;
    previousSampleDelayMs = 0;
  });
  application.addHook('onClose', async () => {
    clearInterval(sampleTimer);
    stallMonitor?.close();
  });

  if (stallMonitor !== null) {
    const forgetRequest = async (request: FastifyRequest) => {
      stallMonitor.trackRequestEnd(request.id);
    };
    application.addHook('onResponse', forgetRequest);
    application.addHook('onRequestAbort', forgetRequest);
  }

  application.addHook('onRequest', async (request) => {
    const path = request.url.split('?', 1)[0] ?? '';
    const shedReason = resolveShedReason({
      path,
      isNeverShed: request.routeOptions.config?.overloadNeverShed === true,
      recentEventLoopDelayMs,
      thresholdMs: shedThresholdMs,
      activeDbCheckouts: getActiveOrganizationRlsCheckoutCount(),
      dbCheckoutShedThreshold,
      oldestConnectionWaitMs: getOldestConnectionWaitMs(),
      connectionWaitShedMs: env.OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS,
    });
    if (shedReason !== null) {
      // The signal is internal: the error handler logs it (its one line for this 503), and it is
      // never the error's `reason`, which the handler shows to the client (launch D34).
      throw new ServiceUnavailableError()
        .withLogReason(shedReason)
        .withRetryAfter(OVERLOAD_RETRY_AFTER_SECONDS);
    }
    if (stallMonitor !== null && !OVERLOAD_ALLOWLISTED_PATHS.has(path)) {
      stallMonitor.trackRequestStart({
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url,
        nowMs: performance.now(),
      });
    }
  });
};

export default fp(overloadGuardMiddleware, { name: 'overload-guard-middleware' });
