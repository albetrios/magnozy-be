import { describe, expect, it } from 'vitest';
import {
  addMonths,
  monthlyQuotaWindow,
  type QuotaPeriodHistorySubscription,
  resolveQuotaPeriod,
  resolveQuotaPeriodHistory,
} from '@/domains/billing/sub-domains/subscription/subscription-period.util.js';

/** UTC Date (month is 0-indexed) — the util works in UTC, so the test must not depend on the host's time zone. */
function utcDate(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day));
}

/** The UTC year, 0-indexed month and day of `date`. */
function utcParts(date: Date): [number, number, number] {
  return [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
}

describe('addMonths', () => {
  it('clamps Jan 31 + 1 month to Feb 28 in a non-leap year (no month-end overflow)', () => {
    const result = addMonths({ base: utcDate(2027, 0, 31), months: 1 });
    expect(utcParts(result)).toEqual([2027, 1, 28]);
  });

  it('clamps Jan 31 + 1 month to Feb 29 in a leap year', () => {
    const result = addMonths({ base: utcDate(2028, 0, 31), months: 1 });
    expect(utcParts(result)).toEqual([2028, 1, 29]);
  });

  it('clamps Mar 31 + 1 month to Apr 30 (30-day target month)', () => {
    const result = addMonths({ base: utcDate(2027, 2, 31), months: 1 });
    expect(utcParts(result)).toEqual([2027, 3, 30]);
  });

  it('preserves the day when the target month has enough days', () => {
    const result = addMonths({ base: utcDate(2027, 0, 15), months: 1 });
    expect(utcParts(result)).toEqual([2027, 1, 15]);
  });

  it('rolls the year over for a December start', () => {
    const result = addMonths({ base: utcDate(2027, 11, 31), months: 1 });
    expect(utcParts(result)).toEqual([2028, 0, 31]);
  });

  it('clamps Feb 29 + 12 months to Feb 28 of the following (non-leap) year', () => {
    const result = addMonths({ base: utcDate(2028, 1, 29), months: 12 });
    expect(utcParts(result)).toEqual([2029, 1, 28]);
  });

  it('does not mutate the input date', () => {
    const base = utcDate(2027, 0, 31);
    addMonths({ base, months: 1 });
    expect(utcParts(base)).toEqual([2027, 0, 31]);
  });
});

const utc = (iso: string): Date => new Date(iso);

describe('monthlyQuotaWindow (fix-dm-engine-hardening BP1, BP2)', () => {
  it('answers the window containing now, anchored on the anchor day', () => {
    const window = monthlyQuotaWindow({
      anchor: utc('2026-01-17T09:30:00Z'),
      now: utc('2026-11-27T12:00:00Z'),
    });
    expect(window.start.toISOString()).toBe('2026-11-17T09:30:00.000Z');
    expect(window.end.toISOString()).toBe('2026-12-17T09:30:00.000Z');
  });

  it('includes the start instant and excludes the end instant', () => {
    const anchor = utc('2026-01-17T00:00:00Z');
    expect(
      monthlyQuotaWindow({ anchor, now: utc('2026-11-17T00:00:00Z') }).start.toISOString(),
    ).toBe('2026-11-17T00:00:00.000Z');
    expect(
      monthlyQuotaWindow({ anchor, now: utc('2026-11-16T23:59:59.999Z') }).start.toISOString(),
    ).toBe('2026-10-17T00:00:00.000Z');
  });

  it('clamps a 31st anchor in shorter months, always from the anchor', () => {
    const anchor = utc('2026-01-31T00:00:00Z');
    const february = monthlyQuotaWindow({ anchor, now: utc('2026-03-10T00:00:00Z') });
    expect(february.start.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(february.end.toISOString()).toBe('2026-03-31T00:00:00.000Z');
    const april = monthlyQuotaWindow({ anchor, now: utc('2026-05-05T00:00:00Z') });
    expect(april.start.toISOString()).toBe('2026-04-30T00:00:00.000Z');
    expect(april.end.toISOString()).toBe('2026-05-31T00:00:00.000Z');
  });

  it('rolls forward past a stored period end without any webhook', () => {
    // A monthly subscription whose period ended on 17 Nov and whose renewal webhook is late.
    const window = monthlyQuotaWindow({
      anchor: utc('2026-10-17T00:00:00Z'),
      now: utc('2026-11-17T00:20:00Z'),
    });
    expect(window.start.toISOString()).toBe('2026-11-17T00:00:00.000Z');
  });

  it('gives a yearly subscription monthly windows from its period start', () => {
    const window = monthlyQuotaWindow({
      anchor: utc('2026-03-05T00:00:00Z'),
      now: utc('2026-11-27T00:00:00Z'),
    });
    expect(window.start.toISOString()).toBe('2026-11-05T00:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('answers the window before the anchor when now is earlier (clock skew)', () => {
    const window = monthlyQuotaWindow({
      anchor: utc('2026-11-27T12:00:00Z'),
      now: utc('2026-11-27T11:59:00Z'),
    });
    expect(window.end.toISOString()).toBe('2026-11-27T12:00:00.000Z');
  });
});

describe('resolveQuotaPeriod (fix-dm-engine-hardening BP1, D24)', () => {
  const organizationCreatedAt = utc('2025-06-09T08:00:00Z');
  const now = utc('2026-11-27T12:00:00Z');

  it('anchors on the subscription period start while it bills in cycles', () => {
    for (const status of ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID']) {
      const period = resolveQuotaPeriod({
        subscription: { status, current_period_start: utc('2026-11-20T00:00:00Z') },
        organizationCreatedAt,
        now,
        hadSubscription: false,
      });
      expect(period.source).toBe('subscription');
      // A window a subscription anchors always counts as having had one.
      expect(period.hadSubscription).toBe(true);
      expect(period.start.toISOString()).toBe('2026-11-20T00:00:00.000Z');
    }
  });

  it('anchors on the creation day without a billing subscription', () => {
    for (const subscription of [
      null,
      { status: 'CANCELED', current_period_start: utc('2026-11-20T00:00:00Z') },
      { status: 'INCOMPLETE', current_period_start: utc('2026-11-20T00:00:00Z') },
    ]) {
      for (const hadSubscription of [false, true]) {
        expect(
          resolveQuotaPeriod({ subscription, organizationCreatedAt, now, hadSubscription })
            .hadSubscription,
        ).toBe(hadSubscription);
      }
      const period = resolveQuotaPeriod({
        subscription,
        organizationCreatedAt,
        now,
        hadSubscription: false,
      });
      expect(period.source).toBe('signup');
      expect(period.start.toISOString()).toBe('2026-11-09T08:00:00.000Z');
      expect(period.end.toISOString()).toBe('2026-12-09T08:00:00.000Z');
    }
  });
});

describe('resolveQuotaPeriodHistory (bug R4 #10)', () => {
  const day = (date: string) => new Date(`${date}T10:00:00Z`);
  const row = (
    from: string,
    rest: Partial<QuotaPeriodHistorySubscription> = {},
  ): QuotaPeriodHistorySubscription => ({
    status: 'ACTIVE',
    created_at: day(from),
    updated_at: day(from),
    current_period_start: day(from),
    trial_end: null,
    canceled_at: null,
    last_stripe_event_created_at: null,
    ...rest,
  });
  /** Each stretch as `<window start>:<source>@<from>`. */
  const historyOf = (
    subscriptions: QuotaPeriodHistorySubscription[],
    { signedUp = '2026-11-20', now = '2026-12-24' } = {},
  ) =>
    resolveQuotaPeriodHistory({
      subscriptions,
      organizationCreatedAt: day(signedUp),
      now: day(now),
    }).map(
      ({ start, source, from }) =>
        `${start.toISOString().slice(5, 10)}:${source}@${from.toISOString().slice(5, 10)}`,
    );

  it('tells a trial and the paid months after it', () => {
    const paid = row('2026-12-05', {
      trial_end: day('2026-12-12'),
      current_period_start: day('2026-12-12'),
    });
    expect(historyOf([paid])).toEqual([
      '11-20:signup@11-20',
      '12-05:subscription@12-05',
      '12-12:subscription@12-12',
    ]);
    // Still trying, or Stripe's news of the paid period not here yet.
    expect(
      historyOf([row('2026-12-20', { status: 'TRIALING', trial_end: day('2026-12-27') })]),
    ).toEqual(['11-20:signup@11-20', '12-20:subscription@12-20']);
  });

  it('ends a plan when it ended, not when the cancel was asked for, and falls back to Free', () => {
    const cancelledAtPeriodEnd = row('2026-11-22', {
      status: 'CANCELED',
      canceled_at: day('2026-12-01'),
      last_stripe_event_created_at: day('2026-12-22'),
    });
    expect(historyOf([cancelledAtPeriodEnd])).toEqual([
      '11-20:signup@11-20',
      '11-22:subscription@11-22',
      '12-20:signup@12-22',
    ]);
  });

  it('puts a plan right after the one it replaced, and leaves out a checkout never paid', () => {
    expect(
      historyOf([
        row('2026-12-15'),
        row('2026-12-02', { status: 'INCOMPLETE_EXPIRED' }),
        row('2026-12-10', { status: 'CANCELED', canceled_at: day('2026-12-15') }),
      ]),
    ).toEqual(['11-20:signup@11-20', '12-10:subscription@12-10', '12-15:subscription@12-15']);
  });

  it("ends on the current period's window, at most 13 months back", () => {
    const subscriptions = [row('2024-01-31', { current_period_start: day('2026-11-30') })];
    const history = resolveQuotaPeriodHistory({
      subscriptions,
      organizationCreatedAt: day('2023-05-09'),
      now: day('2026-12-24'),
    });
    expect(history.at(-1)).toMatchObject(
      resolveQuotaPeriod({
        subscription: subscriptions[0]!,
        organizationCreatedAt: day('2023-05-09'),
        now: day('2026-12-24'),
        hadSubscription: true,
      }),
    );
    expect(history.at(-1)?.to).toBeNull();
    // Stripe moved the row's period on; it is one cycle from the start.
    expect(history.at(-1)?.cycleStartedAt).toEqual(day('2024-01-31'));
    expect(history[0]?.from).toEqual(day('2025-11-24'));
  });
});
