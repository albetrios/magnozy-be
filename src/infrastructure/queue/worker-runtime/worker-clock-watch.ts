import { sql as drizzleSql } from 'drizzle-orm';
import { database } from '@/infrastructure/database/connection.js';
import { MILLISECONDS_PER_HOUR } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { anchorServerClock } from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * This process's last clock reading against Postgres (feat-instagram-dm-sending WC-23, helper rule
 * 15; fix-worker-clock-drift): how far this machine's clock is from Postgres's, and when it was read.
 *
 * @remarks
 * Notes: `skewMilliseconds` is this machine's clock minus Postgres's, corrected by half the round
 * trip; `null` before the first reading or after a failed one. `checkedMonotonicMilliseconds` is
 * `performance.now()` at the reading — its age is measured on the clock that never jumps.
 */
export interface WorkerClockReading {
  skewMilliseconds: number | null;
  checkedAt: Date | null;
  checkedMonotonicMilliseconds?: number | null;
}

/**
 * One measurement of Postgres's clock: Postgres's time, the monotonic time of the same instant, the
 * machine clock's gap and the round trip it was read in.
 *
 * @remarks
 * Notes: the instant is the midpoint of the read's round trip (Cristian's algorithm); the error is at
 * most half `roundTripMilliseconds`.
 */
export interface PostgresClockMeasurement {
  skewMilliseconds: number;
  postgresMilliseconds: number;
  monotonicMilliseconds: number;
  roundTripMilliseconds: number;
}

let lastReading: WorkerClockReading = {
  skewMilliseconds: null,
  checkedAt: null,
  checkedMonotonicMilliseconds: null,
};

/** A drifted clock is anchored, so its warning is logged at most once an hour, not every minute. */
const CLOCK_SKEW_WARN_EVERY_MILLISECONDS = MILLISECONDS_PER_HOUR;

/** Clock samples per reading; the one with the shortest round trip is kept (the least error). */
const CLOCK_SAMPLES_PER_READING = 3;

let lastWarnedMonotonicMilliseconds: number | null = null;

/** Postgres's clock now, in milliseconds since the epoch — one short query on the shared pool. */
async function readPostgresMilliseconds(): Promise<number> {
  const result = await database.execute<{ now_milliseconds: string }>(
    drizzleSql`select (extract(epoch from clock_timestamp()) * 1000)::bigint::text as now_milliseconds`,
  );
  return Number(result.rows[0]?.now_milliseconds);
}

/**
 * Reads Postgres's clock the way NTP's client does (Cristian's algorithm), Postgres being the one
 * time authority: {@link CLOCK_SAMPLES_PER_READING} samples, the shortest round trip kept.
 *
 * @remarks
 * - **Algorithm:** per sample, the machine clock (`wallNow`) and the monotonic clock
 *   (`monotonicNow`) before and after one read of `clock_timestamp()` (the readiness probe's way —
 *   no tenant data, no context); the sample's instant is the midpoint, its error at most half the
 *   round trip, so a slow or queued read never sets the anchor.
 * - **Failure modes:** a database error, or a read with no time, propagates.
 * - **Side effects:** three short queries.
 * - **Notes:** reads the machine and monotonic clocks, never `serverNow` — it measures the gap.
 */
export async function measurePostgresClock({
  wallNow = () => Date.now(),
  monotonicNow = () => performance.now(),
  readPostgres = readPostgresMilliseconds,
  samples = CLOCK_SAMPLES_PER_READING,
}: {
  wallNow?: () => number;
  monotonicNow?: () => number;
  readPostgres?: () => Promise<number>;
  samples?: number;
} = {}): Promise<PostgresClockMeasurement> {
  let best: PostgresClockMeasurement | null = null;
  for (let sample = 0; sample < samples; sample += 1) {
    const wallBefore = wallNow();
    const monotonicBefore = monotonicNow();
    const postgresMilliseconds = await readPostgres();
    const monotonicAfter = monotonicNow();
    const wallAfter = wallNow();
    if (!Number.isFinite(postgresMilliseconds)) {
      throw new Error('postgres clock read returned no time');
    }
    const roundTripMilliseconds = monotonicAfter - monotonicBefore;
    if (best === null || roundTripMilliseconds < best.roundTripMilliseconds) {
      best = {
        skewMilliseconds: Math.round((wallBefore + wallAfter) / 2 - postgresMilliseconds),
        postgresMilliseconds,
        monotonicMilliseconds: (monotonicBefore + monotonicAfter) / 2,
        roundTripMilliseconds,
      };
    }
  }
  if (best === null) throw new Error('postgres clock read took no sample');
  return best;
}

/**
 * Reads the clock once, anchors this process's `serverNow` to it and keeps the answer for
 * {@link readWorkerClockReading} — the clock check's one step (WC-23).
 *
 * @remarks
 * - **Algorithm:** {@link measurePostgresClock}; anchors `serverNow` to Postgres's time at the
 *   monotonic instant (`anchorServerClock` — from then on the machine's wall clock reaches no time
 *   decision); logs `worker.clock.skew` (warn, at most once an hour) when the machine clock is over
 *   `warnAboveMilliseconds` off.
 * - **Failure modes:** a failed read keeps `skewMilliseconds: null` (the sending check then refuses
 *   — fail closed) and the last good anchor; logs it; never throws.
 * - **Side effects:** the kept reading; the anchor; the log.
 */
export async function checkWorkerClock({
  warnAboveMilliseconds,
  measure = () => measurePostgresClock(),
  monotonicNow = () => performance.now(),
}: {
  warnAboveMilliseconds: number;
  measure?: () => Promise<PostgresClockMeasurement>;
  monotonicNow?: () => number;
}): Promise<WorkerClockReading> {
  try {
    const measurement = await measure();
    anchorServerClock({
      postgresMilliseconds: measurement.postgresMilliseconds,
      monotonicMilliseconds: measurement.monotonicMilliseconds,
      gapMilliseconds: measurement.skewMilliseconds,
    });
    const checkedMonotonicMilliseconds = monotonicNow();
    lastReading = {
      skewMilliseconds: measurement.skewMilliseconds,
      checkedAt: new Date(measurement.postgresMilliseconds),
      checkedMonotonicMilliseconds,
    };
    if (
      Math.abs(measurement.skewMilliseconds) > warnAboveMilliseconds &&
      (lastWarnedMonotonicMilliseconds === null ||
        checkedMonotonicMilliseconds - lastWarnedMonotonicMilliseconds >=
          CLOCK_SKEW_WARN_EVERY_MILLISECONDS)
    ) {
      lastWarnedMonotonicMilliseconds = checkedMonotonicMilliseconds;
      logger.warn(
        {
          skew_milliseconds: measurement.skewMilliseconds,
          max_milliseconds: warnAboveMilliseconds,
          round_trip_milliseconds: Math.round(measurement.roundTripMilliseconds),
          is_anchored: true,
        },
        'worker.clock.skew',
      );
    }
  } catch (error) {
    lastReading = {
      skewMilliseconds: null,
      checkedAt: lastReading.checkedAt,
      checkedMonotonicMilliseconds: lastReading.checkedMonotonicMilliseconds ?? null,
    };
    logger.warn({ error_name: (error as Error | null)?.name }, 'worker.clock.check_failed');
  }
  return lastReading;
}

/**
 * This process's last clock reading (WC-23).
 *
 * @remarks
 * Algorithm: none — the kept value. Failure modes: none. Side effects: none.
 */
export function readWorkerClockReading(): WorkerClockReading {
  return lastReading;
}

/**
 * The last reading's skew while it is fresh — the sending check reads it before every ticket. A
 * reading older than `maxAgeMilliseconds` (the watch stopped, or kept failing) answers `null`, so
 * the check fails closed instead of trusting an anchor that has gone stale.
 *
 * @remarks
 * Algorithm: the age on the monotonic clock (`monotonicNow` minus the reading's); no reading or too
 * old → `null`. Failure modes: none. Side effects: none.
 */
export function readFreshClockSkewMilliseconds({
  maxAgeMilliseconds,
  monotonicNow = () => performance.now(),
}: {
  maxAgeMilliseconds: number;
  monotonicNow?: () => number;
}): number | null {
  const { skewMilliseconds, checkedMonotonicMilliseconds } = lastReading;
  if (skewMilliseconds === null || checkedMonotonicMilliseconds == null) return null;
  if (monotonicNow() - checkedMonotonicMilliseconds > maxAgeMilliseconds) return null;
  return skewMilliseconds;
}

/**
 * Sets the kept reading — for tests only (the clock watch is a process singleton).
 *
 * @remarks
 * Algorithm: replaces the kept value; an absent monotonic stamp reads as "now". Failure modes:
 * none. Side effects: the kept value.
 */
export function setWorkerClockReadingForTests(reading: WorkerClockReading): void {
  lastReading = {
    ...reading,
    checkedMonotonicMilliseconds:
      reading.checkedMonotonicMilliseconds === undefined
        ? performance.now()
        : reading.checkedMonotonicMilliseconds,
  };
  lastWarnedMonotonicMilliseconds = null;
}

/**
 * Starts the clock check in this process (feat-instagram-dm-sending WC-23; fix-worker-clock-drift):
 * one reading now, then one every `intervalMilliseconds`. Each process anchors its own clock — every
 * worker process and the API — not a shared schedule.
 *
 * @remarks
 * - **Algorithm:** awaits the first {@link checkWorkerClock} (so no ticket is taken and no time
 *   written before the clock is anchored), then an unref'd interval.
 * - **Failure modes:** none — each check logs its own failure.
 * - **Side effects:** a timer; three short queries a minute (outside the queues' Postgres budget,
 *   within its 25 % headroom).
 * - **Notes:** `close()` clears the timer (the shutdown drains it like a worker handle).
 */
export async function startWorkerClockWatch({
  intervalMilliseconds,
  warnAboveMilliseconds,
}: {
  intervalMilliseconds: number;
  warnAboveMilliseconds: number;
}): Promise<{ close: () => Promise<void> }> {
  await checkWorkerClock({ warnAboveMilliseconds });
  const timer = setInterval(() => {
    void checkWorkerClock({ warnAboveMilliseconds });
  }, intervalMilliseconds);
  timer.unref();
  return {
    close: async () => {
      clearInterval(timer);
    },
  };
}
