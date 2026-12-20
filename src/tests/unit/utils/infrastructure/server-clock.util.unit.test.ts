import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  anchorServerClock,
  readServerClockGap,
  resetServerClockForTests,
  serverDate,
  serverNow,
} from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * The anchored server clock (fix-worker-clock-drift): Postgres's time at the last reading, advanced
 * by the monotonic clock — so neither a drifting nor a jumping machine clock reaches a decision.
 */
describe('the anchored server clock', () => {
  afterEach(() => {
    resetServerClockForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('is the machine clock before the first anchor (the API before its first reading, tests)', () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T10:00:00.000Z') });
    expect(readServerClockGap()).toBe(0);
    expect(serverNow()).toBe(Date.parse('2026-12-19T10:00:00.000Z'));
    expect(serverDate().toISOString()).toBe('2026-12-19T10:00:00.000Z');
  });

  it("reads Postgres's time once anchored, however far the machine clock drifted (3.1 s fast)", () => {
    let monotonic = 50_000;
    vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    vi.useFakeTimers({ now: new Date('2026-12-19T10:00:03.100Z'), toFake: ['Date'] });
    anchorServerClock({
      postgresMilliseconds: Date.parse('2026-12-19T10:00:00.000Z'),
      monotonicMilliseconds: 50_000,
      gapMilliseconds: 3_100,
    });
    expect(serverDate().toISOString()).toBe('2026-12-19T10:00:00.000Z');
    expect(readServerClockGap()).toBe(3_100);
    monotonic += 90_000;
    expect(serverDate().toISOString()).toBe('2026-12-19T10:01:30.000Z');
  });

  it('ignores a jump of the machine clock between readings — the monotonic clock carries the time', () => {
    let monotonic = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    vi.useFakeTimers({ now: new Date('2026-12-19T10:00:00.000Z'), toFake: ['Date'] });
    anchorServerClock({
      postgresMilliseconds: Date.parse('2026-12-19T10:00:00.000Z'),
      monotonicMilliseconds: 1_000,
      gapMilliseconds: 0,
    });
    // A host time sync steps the wall clock back an hour; 10 s pass.
    vi.setSystemTime(new Date('2026-12-19T09:00:10.000Z'));
    monotonic += 10_000;
    expect(serverDate().toISOString()).toBe('2026-12-19T10:00:10.000Z');
  });

  it('keeps the last good anchor when a reading is not a number', () => {
    anchorServerClock({
      postgresMilliseconds: 5_000,
      monotonicMilliseconds: 0,
      gapMilliseconds: 1_200,
    });
    anchorServerClock({
      postgresMilliseconds: Number.NaN,
      monotonicMilliseconds: 0,
      gapMilliseconds: 9,
    });
    anchorServerClock({
      postgresMilliseconds: 1,
      monotonicMilliseconds: Number.POSITIVE_INFINITY,
      gapMilliseconds: 9,
    });
    expect(readServerClockGap()).toBe(1_200);
  });
});
