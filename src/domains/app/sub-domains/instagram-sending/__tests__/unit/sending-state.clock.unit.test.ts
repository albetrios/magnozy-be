import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SendingStateService,
  isServerClockInLine,
} from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import {
  checkWorkerClock,
  measurePostgresClockSkewMilliseconds,
  readWorkerClockReading,
  setWorkerClockReadingForTests,
} from '@/infrastructure/queue/worker-runtime/worker-clock-watch.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  readServerClockCorrection,
  setServerClockCorrection,
} from '@/shared/utils/infrastructure/server-clock.util.js';
import { getShutdownWatchdogMs } from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';

/**
 * The server clock watch (feat-instagram-dm-sending WC-23, helper rule 15 — ROUTE row R48,
 * AC-17.23; fix-worker-clock-drift): every server corrects its clock by the gap it measures to
 * Postgres's (`serverNow`), so a drifting machine clock keeps sending; only a clock over 5 minutes
 * off — too far to trust — or one never read takes no tickets.
 */
describe('the sending clock check', () => {
  afterEach(() => {
    setServerClockCorrection(0);
    setWorkerClockReadingForTests({ skewMilliseconds: null, checkedAt: null });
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

  it("keeps the last reading as the corrected clock's gap; a failed read keeps the last good gap but no reading", async () => {
    await checkWorkerClock({ warnAboveMilliseconds: 2000, measure: async () => 3_100 });
    expect(readWorkerClockReading().skewMilliseconds).toBe(3_100);
    expect(readServerClockCorrection()).toBe(3_100);
    await checkWorkerClock({
      warnAboveMilliseconds: 2000,
      measure: async () => {
        throw new Error('down');
      },
    });
    expect(readWorkerClockReading().skewMilliseconds).toBeNull();
    expect(readServerClockCorrection()).toBe(3_100);
  });

  it('measures the gap from the sample with the shortest round trip (the least error)', async () => {
    // Three samples: round trips of 400 ms, 20 ms and 200 ms; Postgres's clock is 3 s behind.
    const localTimes = [0, 400, 1_000, 1_020, 2_000, 2_200];
    const postgresTimes = [200 - 3_000, 1_010 - 3_000 + 7, 2_100 - 3_000];
    let localIndex = 0;
    let postgresIndex = 0;
    const skew = await measurePostgresClockSkewMilliseconds({
      now: () => localTimes[localIndex++] ?? 0,
      readPostgres: async () => postgresTimes[postgresIndex++] ?? 0,
    });
    // The 20 ms sample: midpoint 1 010 − (1 010 − 3 000 + 7) = 2 993.
    expect(skew).toBe(2_993);
    await expect(
      measurePostgresClockSkewMilliseconds({ readPostgres: async () => Number.NaN }),
    ).rejects.toThrow('postgres clock read returned no time');
  });

  it('warns about a drifted clock at most once an hour, not every minute', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T10:00:00.000Z') });
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    try {
      const skewWarnings = () =>
        warn.mock.calls.filter((call) => call[1] === 'worker.clock.skew').length;
      await checkWorkerClock({ warnAboveMilliseconds: 2000, measure: async () => 3_100 });
      vi.advanceTimersByTime(59 * 60_000);
      await checkWorkerClock({ warnAboveMilliseconds: 2000, measure: async () => 3_150 });
      expect(skewWarnings()).toBe(1);
      vi.advanceTimersByTime(60_000);
      await checkWorkerClock({ warnAboveMilliseconds: 2000, measure: async () => 3_160 });
      expect(skewWarnings()).toBe(2);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it('a stopping server is done within 30 seconds: the drain budget plus its watchdog (AC-17.22, D21)', () => {
    // A send still running past it is cut; its 120 s lease hands it to the repair as `unknown`.
    expect(getShutdownWatchdogMs()).toBeLessThanOrEqual(30_000);
  });
});
