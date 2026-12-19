import { sql as drizzleSql } from 'drizzle-orm';
import { database } from '@/infrastructure/database/connection.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { setServerClockCorrection } from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * This process's last clock reading against Postgres (feat-instagram-dm-sending WC-23, helper rule
 * 15): how far this server's clock is from Postgres's `now()`, and when it was read.
 *
 * @remarks
 * Notes: `skewMilliseconds` is this clock minus Postgres's, corrected by half the round trip; `null`
 * before the first reading or after a failed one.
 */
export interface WorkerClockReading {
  skewMilliseconds: number | null;
  checkedAt: Date | null;
}

let lastReading: WorkerClockReading = { skewMilliseconds: null, checkedAt: null };

/** A drifted clock is corrected, so its warning is logged at most once an hour, not every minute. */
const CLOCK_SKEW_WARN_EVERY_MILLISECONDS = 60 * 60 * 1000;

let lastWarnedAt: number | null = null;

/** Clock samples per reading; the one with the shortest round trip is kept (the least error). */
const CLOCK_SAMPLES_PER_READING = 3;

/** Postgres's clock now, in milliseconds since the epoch — one short query on the shared pool. */
async function readPostgresMilliseconds(): Promise<number> {
  const result = await database.execute<{ now_milliseconds: string }>(
    drizzleSql`select (extract(epoch from clock_timestamp()) * 1000)::bigint::text as now_milliseconds`,
  );
  return Number(result.rows[0]?.now_milliseconds);
}

/**
 * Reads how far this server's clock is from Postgres's (`clock_timestamp()`), corrected by half the
 * round trip — Cristian's algorithm (the client side of NTP), Postgres being the one time authority.
 *
 * @remarks
 * - **Algorithm:** {@link CLOCK_SAMPLES_PER_READING} samples, each the local time before and after
 *   one read of Postgres's clock on the shared pool (the readiness probe's way — no tenant data, no
 *   context); skew = the midpoint minus Postgres's time, from the sample with the shortest round
 *   trip (its error is at most half that round trip, so a slow or queued read never sets the gap).
 * - **Failure modes:** a database error, or a read with no time, propagates.
 * - **Side effects:** three short queries.
 * - **Notes:** reads the machine clock (`Date.now`), never the corrected one — it measures the gap.
 */
export async function measurePostgresClockSkewMilliseconds({
  now = () => Date.now(),
  readPostgres = readPostgresMilliseconds,
  samples = CLOCK_SAMPLES_PER_READING,
}: {
  now?: () => number;
  readPostgres?: () => Promise<number>;
  samples?: number;
} = {}): Promise<number> {
  let best: { roundTripMilliseconds: number; skewMilliseconds: number } | null = null;
  for (let sample = 0; sample < samples; sample += 1) {
    const before = now();
    const postgresMilliseconds = await readPostgres();
    const after = now();
    if (!Number.isFinite(postgresMilliseconds)) {
      throw new Error('postgres clock read returned no time');
    }
    const roundTripMilliseconds = after - before;
    if (best === null || roundTripMilliseconds < best.roundTripMilliseconds) {
      best = {
        roundTripMilliseconds,
        skewMilliseconds: Math.round((before + after) / 2 - postgresMilliseconds),
      };
    }
  }
  if (best === null) throw new Error('postgres clock read took no sample');
  return best.skewMilliseconds;
}

/**
 * Reads the clock once and keeps the answer for {@link readWorkerClockReading} — the clock check's
 * one step (WC-23).
 *
 * @remarks
 * - **Algorithm:** {@link measurePostgresClockSkewMilliseconds}; keeps it as the corrected clock's
 *   gap (`setServerClockCorrection` — `serverNow` is then Postgres's time); logs `worker.clock.skew`
 *   (warn, at most once an hour) when the skew is over `warnAboveMilliseconds`.
 * - **Failure modes:** a failed read keeps `skewMilliseconds: null` (the sending check then refuses
 *   — fail closed) and the last good correction; logs it; never throws.
 * - **Side effects:** the kept reading; the corrected clock's gap; the log.
 */
export async function checkWorkerClock({
  warnAboveMilliseconds,
  measure = () => measurePostgresClockSkewMilliseconds(),
}: {
  warnAboveMilliseconds: number;
  measure?: () => Promise<number>;
}): Promise<WorkerClockReading> {
  try {
    const skewMilliseconds = await measure();
    lastReading = { skewMilliseconds, checkedAt: new Date() };
    // The corrected clock (`serverNow`) takes this gap off from now on: a drifting machine clock no
    // longer stops sending (fix-worker-clock-drift).
    setServerClockCorrection(skewMilliseconds);
    const now = Date.now();
    if (
      Math.abs(skewMilliseconds) > warnAboveMilliseconds &&
      (lastWarnedAt === null || now - lastWarnedAt >= CLOCK_SKEW_WARN_EVERY_MILLISECONDS)
    ) {
      lastWarnedAt = now;
      logger.warn(
        {
          skew_milliseconds: skewMilliseconds,
          max_milliseconds: warnAboveMilliseconds,
          is_corrected: true,
        },
        'worker.clock.skew',
      );
    }
  } catch (error) {
    lastReading = { skewMilliseconds: null, checkedAt: new Date() };
    logger.warn({ error_name: (error as Error | null)?.name }, 'worker.clock.check_failed');
  }
  return lastReading;
}

/**
 * This process's last clock reading (WC-23) — the sending check reads it before every ticket.
 *
 * @remarks
 * Algorithm: none — the kept value. Failure modes: none. Side effects: none.
 */
export function readWorkerClockReading(): WorkerClockReading {
  return lastReading;
}

/**
 * Sets the kept reading — for tests only (the clock watch is a process singleton).
 *
 * @remarks
 * Algorithm: replaces the kept value. Failure modes: none. Side effects: the kept value.
 */
export function setWorkerClockReadingForTests(reading: WorkerClockReading): void {
  lastReading = reading;
  lastWarnedAt = null;
}

/**
 * Starts the clock check in this process (feat-instagram-dm-sending WC-23): one reading now, then
 * one every `intervalMilliseconds`. Each server process checks its own clock — not a shared
 * schedule (BullMQ wakes delayed tickets by the server clock).
 *
 * @remarks
 * - **Algorithm:** awaits the first {@link checkWorkerClock} (so no ticket is taken before the
 *   clock is known), then an unref'd interval.
 * - **Failure modes:** none — each check logs its own failure.
 * - **Side effects:** a timer; one short query a minute (outside the queues' Postgres budget, within
 *   its 25 % headroom).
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
