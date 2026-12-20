/**
 * This process's clock, anchored to Postgres's: the one time every decision compares with the times
 * stored in the database (not-before, stops, waits, leases, windows).
 *
 * Why: a hosted machine's clock drifts from Postgres's (measured at about 1.3 s a day on Railway,
 * from zero at each deploy) and can jump (a host time sync, a manual change). Postgres is the one
 * source of truth, so it is the one time authority too. The clock watch (`worker-clock-watch.ts`)
 * reads Postgres's clock every minute (Cristian's algorithm) and anchors it here; between readings
 * the time advances by the process's MONOTONIC clock (`performance.now()`), which never jumps. So
 * {@link serverNow} is Postgres's time to within the read's error plus a minute of oscillator drift
 * (~1 ms), whatever the machine's wall clock does.
 *
 * Before the first anchor (the API before its first reading, scripts, tests) it is `Date.now()`, so
 * fake timers keep working. No imports on purpose: job-schema and pure utility files can read the
 * clock without pulling in a database connection.
 */

interface ServerClockAnchor {
  /** Postgres's time at the anchor, in milliseconds since the epoch. */
  postgresMilliseconds: number;
  /** `performance.now()` at the same instant. */
  monotonicMilliseconds: number;
  /** The machine clock minus Postgres's at the anchor (for reports and the gate's limit). */
  gapMilliseconds: number;
}

let anchor: ServerClockAnchor | null = null;

/**
 * Milliseconds since the epoch on Postgres's timeline: the last anchor plus the monotonic time since
 * it; `Date.now()` before the first anchor.
 *
 * @remarks
 * Algorithm: `anchor.postgres + (performance.now() − anchor.monotonic)`, rounded. Failure modes:
 * none. Side effects: none. Notes: immune to wall-clock jumps once anchored.
 */
export function serverNow(): number {
  if (anchor === null) return Date.now();
  return Math.round(
    anchor.postgresMilliseconds + (performance.now() - anchor.monotonicMilliseconds),
  );
}

/**
 * A `Date` at {@link serverNow} — the anchored replacement for `new Date()`.
 *
 * @remarks
 * Algorithm: `new Date(serverNow())`. Failure modes: none. Side effects: none.
 */
export function serverDate(): Date {
  return new Date(serverNow());
}

/**
 * Anchors {@link serverNow} to one reading of Postgres's clock. Called by the clock watch only (and
 * tests).
 *
 * @remarks
 * Algorithm: keeps Postgres's time, the monotonic time of the same instant and the machine clock's
 * gap; a non-finite value is ignored (the last good anchor stays). Failure modes: none. Side
 * effects: every later {@link serverNow} in this process.
 */
export function anchorServerClock({
  postgresMilliseconds,
  monotonicMilliseconds,
  gapMilliseconds,
}: ServerClockAnchor): void {
  if (
    !(
      Number.isFinite(postgresMilliseconds) &&
      Number.isFinite(monotonicMilliseconds) &&
      Number.isFinite(gapMilliseconds)
    )
  ) {
    return;
  }
  anchor = { postgresMilliseconds, monotonicMilliseconds, gapMilliseconds };
}

/**
 * Drops the anchor — {@link serverNow} is `Date.now()` again. For tests.
 *
 * @remarks
 * Algorithm: clears the kept value. Failure modes: none. Side effects: later reads.
 */
export function resetServerClockForTests(): void {
  anchor = null;
}

/**
 * The machine clock minus Postgres's at the last anchor (0 before the first).
 *
 * @remarks
 * Algorithm: none — the kept value. Failure modes: none. Side effects: none.
 */
export function readServerClockGap(): number {
  return anchor?.gapMilliseconds ?? 0;
}
