import { pool } from '@/infrastructure/database/connection.js';

/** Counts the application pool's connections while a test runs. */
export interface HeldConnectionCounter {
  /** Connections handed out since the last reset. */
  taken: () => number;
  /** The most connections handed out and not yet returned at one moment since the last reset. */
  mostAtOnce: () => number;
  reset: () => void;
  stop: () => void;
}

/**
 * Follows the application pool's own `acquire` and `release` events, so a test can state how many
 * pooled connections a piece of work takes, and how many of them at once.
 *
 * @remarks
 * - **Why:** two units of work side by side answer sooner but take two connections, which empties
 *   the pool with half as many requests; no timing test shows that.
 * - **Notes:** a read-only unit answers before its COMMIT returns, so its connection is released a
 *   moment after the awaited call. {@link HeldConnectionCounter.reset} forgets what was taken, not
 *   what is still held.
 */
export function countHeldConnections(): HeldConnectionCounter {
  let held = 0;
  let taken = 0;
  let most = 0;
  const onAcquire = () => {
    held += 1;
    taken += 1;
    most = Math.max(most, held);
  };
  const onRelease = () => {
    held -= 1;
  };
  pool.on('acquire', onAcquire);
  pool.on('release', onRelease);
  return {
    taken: () => taken,
    mostAtOnce: () => most,
    reset: () => {
      taken = 0;
      most = held;
    },
    stop: () => {
      pool.off('acquire', onAcquire);
      pool.off('release', onRelease);
    },
  };
}
