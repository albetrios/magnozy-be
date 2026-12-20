import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SendingStateService,
  isServerClockInLine,
} from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import {
  checkWorkerClock,
  measurePostgresClock,
  readFreshClockSkewMilliseconds,
  readWorkerClockReading,
  setWorkerClockReadingForTests,
} from '@/infrastructure/queue/worker-runtime/worker-clock-watch.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  readServerClockGap,
  resetServerClockForTests,
  serverNow,
} from '@/shared/utils/infrastructure/server-clock.util.js';
import { INSTAGRAM_SENDING_WATCH_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { getShutdownWatchdogMs } from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';

/**
 * The server clock watch (feat-instagram-dm-sending WC-23, helper rule 15 — ROUTE row R48,
 * AC-17.23; fix-worker-clock-drift): every server corrects its clock by the gap it measures to
 * Postgres's (`serverNow`), so a drifting machine clock keeps sending; only a clock over 5 minutes
 * off — too far to trust — or one never read takes no tickets.
 */
describe('the sending clock check', () => {
  afterEach(() => {
    resetServerClockForTests();
    setWorkerClockReadingForTests({ skewMilliseconds: null, checkedAt: null });
  });

  const measurementWith = (skewMilliseconds: number) => async () => ({
    skewMilliseconds,
    postgresMilliseconds: Date.parse('2026-12-19T10:00:00.000Z'),
    monotonicMilliseconds: performance.now(),
    roundTripMilliseconds: 20,
  });

  it('is in line within 5 minutes either way, and not without a reading', () => {
    expect(isServerClockInLine(0)).toBe(true);
    expect(isServerClockInLine(3_100)).toBe(true);
    expect(isServerClockInLine(-2_500)).toBe(true);
    expect(isServerClockInLine(300_000)).toBe(true);
    expect(isServerClockInLine(300_001)).toBe(false);
    expect(isServerClockInLine(-300_001)).toBe(false);
    expect(isServerClockInLine(null)).toBe(false);
  });

  it('keeps taking tickets with a clock drifted 3.1 s (the Railway incident); refuses one never read or over 5 minutes off (AC-17.23)', async () => {
    let skew: number | null = 3_100;
    const service = new SendingStateService({ readClockSkewMilliseconds: () => skew });
    const checkSending = vi.spyOn(service, 'checkSending').mockResolvedValue({
      maySend: true,
      reason: null,
      settingsVersion: '1',
      minimumCompatibleSettingsVersion: '1',
      serverSettingsVersion: '1',
      checkedAt: new Date(),
    });
    expect(await service.mayTakeTickets()).toBe(true);
    expect(checkSending).toHaveBeenCalledTimes(1);
    skew = null;
    expect(await service.mayTakeTickets()).toBe(false);
    skew = 400_000;
    // Read live — a kept "may send" answer does not hide a clock too far off to trust; the clock
    // refuses before the row is read.
    expect(await service.mayTakeTickets()).toBe(false);
    expect(checkSending).toHaveBeenCalledTimes(1);
    skew = -150;
    expect(await service.mayTakeTickets()).toBe(true);
  });

  it("anchors the server clock to Postgres's time; a failed read keeps the anchor but leaves no reading", async () => {
    await checkWorkerClock({ warnAboveMilliseconds: 2000, measure: measurementWith(3_100) });
    expect(readWorkerClockReading().skewMilliseconds).toBe(3_100);
    expect(readServerClockGap()).toBe(3_100);
    expect(Math.abs(serverNow() - Date.parse('2026-12-19T10:00:00.000Z'))).toBeLessThan(1_000);
    await checkWorkerClock({
      warnAboveMilliseconds: 2000,
      measure: async () => {
        throw new Error('down');
      },
    });
    expect(readWorkerClockReading().skewMilliseconds).toBeNull();
    expect(readServerClockGap()).toBe(3_100);
  });

  it('a reading older than 5 minutes no longer counts (the watch stopped) — fail closed', async () => {
    let monotonic = 1_000;
    await checkWorkerClock({
      warnAboveMilliseconds: 2000,
      measure: measurementWith(3_100),
      monotonicNow: () => monotonic,
    });
    const fresh = () =>
      readFreshClockSkewMilliseconds({
        maxAgeMilliseconds: INSTAGRAM_SENDING_WATCH_SETTINGS.clockReadingMaxAgeMilliseconds,
        monotonicNow: () => monotonic,
      });
    expect(fresh()).toBe(3_100);
    monotonic += 5 * 60_000;
    expect(fresh()).toBe(3_100);
    monotonic += 1;
    expect(fresh()).toBeNull();
  });

  it('measures from the sample with the shortest round trip (the least error)', async () => {
    // Three samples: round trips of 400 ms, 20 ms and 200 ms; Postgres's clock is 3 s behind.
    const times = [0, 400, 1_000, 1_020, 2_000, 2_200];
    const postgresTimes = [200 - 3_000, 1_010 - 3_000 + 7, 2_100 - 3_000];
    let wallIndex = 0;
    let monotonicIndex = 0;
    let postgresIndex = 0;
    const wall = [times[0], times[1], times[2], times[3], times[4], times[5]];
    const measurement = await measurePostgresClock({
      wallNow: () => wall[wallIndex++] ?? 0,
      monotonicNow: () => times[monotonicIndex++] ?? 0,
      readPostgres: async () => postgresTimes[postgresIndex++] ?? 0,
    });
    // The 20 ms sample: midpoint 1 010 − (1 010 − 3 000 + 7) = 2 993.
    expect(measurement.skewMilliseconds).toBe(2_993);
    expect(measurement.roundTripMilliseconds).toBe(20);
    expect(measurement.monotonicMilliseconds).toBe(1_010);
    expect(measurement.postgresMilliseconds).toBe(1_010 - 3_000 + 7);
    await expect(measurePostgresClock({ readPostgres: async () => Number.NaN })).rejects.toThrow(
      'postgres clock read returned no time',
    );
  });

  it('warns about a drifted clock at most once an hour, not every minute', async () => {
    let monotonic = 0;
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    try {
      const skewWarnings = () =>
        warn.mock.calls.filter((call) => call[1] === 'worker.clock.skew').length;
      const check = () =>
        checkWorkerClock({
          warnAboveMilliseconds: 2000,
          measure: measurementWith(3_100),
          monotonicNow: () => monotonic,
        });
      await check();
      monotonic += 59 * 60_000;
      await check();
      expect(skewWarnings()).toBe(1);
      monotonic += 60_000;
      await check();
      expect(skewWarnings()).toBe(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('a stopping server is done within 30 seconds: the drain budget plus its watchdog (AC-17.22, D21)', () => {
    // A send still running past it is cut; its 120 s lease hands it to the repair as `unknown`.
    expect(getShutdownWatchdogMs()).toBeLessThanOrEqual(30_000);
  });
});
