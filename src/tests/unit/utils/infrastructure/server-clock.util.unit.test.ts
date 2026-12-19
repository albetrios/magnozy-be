import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readServerClockCorrection,
  serverDate,
  serverNow,
  setServerClockCorrection,
} from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * The corrected clock (fix-worker-clock-drift): the machine clock minus the gap the clock watch
 * measured to Postgres's, so a drifting host clock never reaches a time decision.
 */
describe('the corrected server clock', () => {
  afterEach(() => {
    setServerClockCorrection(0);
    vi.useRealTimers();
  });

  it('is the machine clock while no gap was measured (the API before its first reading, tests)', () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T10:00:00.000Z') });
    expect(readServerClockCorrection()).toBe(0);
    expect(serverNow()).toBe(Date.parse('2026-12-19T10:00:00.000Z'));
    expect(serverDate().toISOString()).toBe('2026-12-19T10:00:00.000Z');
  });

  it("takes the measured gap off: a clock 3.1 s fast reads Postgres's time", () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T10:00:03.100Z') });
    setServerClockCorrection(3_100);
    expect(serverDate().toISOString()).toBe('2026-12-19T10:00:00.000Z');
    setServerClockCorrection(-500);
    expect(serverDate().toISOString()).toBe('2026-12-19T10:00:03.600Z');
  });

  it('keeps the last good gap when a reading is not a number', () => {
    setServerClockCorrection(1_200);
    setServerClockCorrection(Number.NaN);
    setServerClockCorrection(Number.POSITIVE_INFINITY);
    expect(readServerClockCorrection()).toBe(1_200);
  });

  it('follows fake timers, read every call', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    setServerClockCorrection(250);
    expect(serverNow()).toBe(999_750);
    vi.advanceTimersByTime(60_000);
    expect(serverNow()).toBe(1_059_750);
  });
});
