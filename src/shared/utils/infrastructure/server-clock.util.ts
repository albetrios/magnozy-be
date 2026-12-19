/**
 * This process's clock, corrected to Postgres's: the time every worker-side decision compares with
 * the times stored in the database (not-before, stops, waits, leases).
 *
 * Why: a hosted worker's clock drifts from Postgres's (measured at about 1.3 s a day on Railway,
 * starting from zero at each deploy). The clock watch (`worker-clock-watch.ts`) measures the gap
 * every minute and sets it here, so {@link serverNow} is Postgres's time to within a few
 * milliseconds however far the machine clock has drifted. In a process with no clock watch (the API,
 * tests) the correction stays 0 and {@link serverNow} is `Date.now()`.
 *
 * No imports on purpose: job-schema and pure utility files can read the clock without pulling in a
 * database connection.
 */

let correctionMilliseconds = 0;

/**
 * Milliseconds since the epoch on the corrected clock: `Date.now()` minus the last measured gap
 * to Postgres's clock.
 *
 * @remarks
 * Algorithm: one subtraction. Failure modes: none. Side effects: none. Notes: fake timers still
 * work — it reads `Date.now()` each call.
 */
export function serverNow(): number {
  return Date.now() - correctionMilliseconds;
}

/**
 * A `Date` at {@link serverNow} — the corrected replacement for `new Date()`.
 *
 * @remarks
 * Algorithm: `new Date(serverNow())`. Failure modes: none. Side effects: none.
 */
export function serverDate(): Date {
  return new Date(serverNow());
}

/**
 * Sets the gap {@link serverNow} takes off: this clock minus Postgres's, as the clock watch measured
 * it. Called by the clock watch only (and tests).
 *
 * @remarks
 * Algorithm: keeps the value; a non-finite value is ignored (the last good correction stays).
 * Failure modes: none. Side effects: every later {@link serverNow} in this process.
 */
export function setServerClockCorrection(milliseconds: number): void {
  if (Number.isFinite(milliseconds)) correctionMilliseconds = milliseconds;
}

/**
 * The gap {@link serverNow} takes off now (0 until the clock watch's first reading).
 *
 * @remarks
 * Algorithm: none — the kept value. Failure modes: none. Side effects: none.
 */
export function readServerClockCorrection(): number {
  return correctionMilliseconds;
}
