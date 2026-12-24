import { describe, expect, it } from 'vitest';
import {
  type QuotaPeriodHistorySubscription,
  resolveQuotaPeriodHistory,
} from '@/domains/billing/sub-domains/subscription/subscription-period.util.js';
import {
  chooseCarriedStretches,
  resolveMonthRecountReach,
  utcDate,
} from '@/domains/app/sub-domains/instagram-sending/message-month-recount.util.js';

/** A subscription row; what is left out reads as Stripe leaves it on a live one. */
function subscription({
  from,
  ...rest
}: { from: string } & Partial<QuotaPeriodHistorySubscription>): QuotaPeriodHistorySubscription {
  const start = new Date(from);
  return {
    status: 'ACTIVE',
    created_at: start,
    updated_at: start,
    current_period_start: start,
    trial_end: null,
    canceled_at: null,
    last_stripe_event_created_at: null,
    ...rest,
  };
}

/** The days (their first, `MM-DD`) of the stretches whose DMs the current period's number holds. */
function countedStretches({
  signedUp,
  subscriptions = [],
  now,
  sent,
  stored = [],
}: {
  signedUp: string;
  subscriptions?: QuotaPeriodHistorySubscription[];
  now: string;
  /** Stretches with DMs, by their first day. */
  sent: string[];
  stored?: string[];
}) {
  const reach = resolveMonthRecountReach(
    resolveQuotaPeriodHistory({
      subscriptions,
      organizationCreatedAt: new Date(signedUp),
      now: new Date(now),
    }),
  );
  const carried = chooseCarriedStretches({
    reach,
    storedPeriodStarts: new Set(stored),
    hasSendsIn: (index) => sent.includes(utcDate(reach.stretches[index]!.from).slice(5)),
  });
  return {
    counted: carried.stretchIndexes
      .map((index) => utcDate(reach.stretches[index]!.from).slice(5))
      .sort(),
    since: carried.cutoverIndex === null ? null : reach.cutovers[carried.cutoverIndex]?.monthDate,
    carriedFrom: carried.carriedFrom,
  };
}

/** Which periods' DMs a month's number holds, back through every carry (bug R4 #10). */
describe('the periods a DM count month carried in', () => {
  const trialThenPaid = subscription({
    from: '2026-12-05T10:00:00Z',
    trial_end: new Date('2026-12-12T10:00:00Z'),
    current_period_start: new Date('2026-12-12T10:00:00Z'),
  });

  it('follows Free → trial → paid back to the first one', () => {
    expect(
      countedStretches({
        signedUp: '2026-11-20T08:00:00Z',
        subscriptions: [trialThenPaid],
        now: '2026-12-24T06:00:00Z',
        sent: ['11-20', '12-05', '12-12'],
      }),
    ).toEqual({ counted: ['11-20', '12-05', '12-12'], since: null, carriedFrom: '2026-12-05' });
  });

  it('stops where a full month had passed, and at a plain roll-forward, month ends included', () => {
    // Free from Nov 4 has a full month behind it on Dec 5, when the trial starts.
    expect(
      countedStretches({
        signedUp: '2026-11-04T08:00:00Z',
        subscriptions: [trialThenPaid],
        now: '2026-12-24T06:00:00Z',
        sent: ['11-04', '12-05', '12-12'],
      }).counted,
    ).toEqual(['12-05', '12-12']);
    // Anchored on a 31st: Jan 31, Feb 28, Mar 31.
    expect(
      countedStretches({
        signedUp: '2027-01-01T08:00:00Z',
        subscriptions: [
          subscription({
            from: '2027-01-31T08:00:00Z',
            current_period_start: new Date('2027-03-31T08:00:00Z'),
          }),
        ],
        now: '2027-04-10T00:00:00Z',
        sent: ['01-31', '02-28', '03-31'],
      }).counted,
    ).toEqual(['03-31']);
  });

  it('a trial with no DM is a step only when its own row was stored', () => {
    // A month after the Free window began, but not after the trial did.
    const lateTrial = subscription({
      from: '2026-12-15T10:00:00Z',
      trial_end: new Date('2026-12-22T10:00:00Z'),
      current_period_start: new Date('2026-12-22T10:00:00Z'),
    });
    const path = {
      signedUp: '2026-11-20T08:00:00Z',
      subscriptions: [lateTrial],
      now: '2026-12-24T06:00:00Z',
      sent: ['11-20', '12-22'],
    };
    expect(countedStretches(path).counted).toEqual(['12-22']);
    expect(countedStretches({ ...path, stored: ['2026-11-20', '2026-12-15'] }).counted).toEqual([
      '11-20',
      '12-15',
      '12-22',
    ]);
  });

  it('leaves out what a cancelled plan sent', () => {
    const cancelled = subscription({
      from: '2026-12-04T10:00:00Z',
      status: 'CANCELED',
      canceled_at: new Date('2026-12-08T10:00:00Z'),
      last_stripe_event_created_at: new Date('2026-12-08T10:00:00Z'),
    });
    const path = {
      signedUp: '2026-12-02T08:00:00Z',
      now: '2026-12-24T06:00:00Z',
      sent: ['12-02', '12-04', '12-08', '12-15'],
    };
    expect(countedStretches({ ...path, subscriptions: [cancelled] }).counted).toEqual([
      '12-02',
      '12-08',
    ]);
    const again = subscription({ from: '2026-12-15T10:00:00Z' });
    expect(countedStretches({ ...path, subscriptions: [cancelled, again] }).counted).toEqual([
      '12-02',
      '12-08',
      '12-15',
    ]);
    // Nothing sent back on Free: the cancelled plan's month was the one counted into last.
    expect(
      countedStretches({
        ...path,
        subscriptions: [cancelled, again],
        sent: ['12-02', '12-04', '12-15'],
      }).counted,
    ).toEqual(['12-02', '12-04', '12-15']);
  });

  it('a Free window first used after a plan ended begins at 0', () => {
    expect(
      countedStretches({
        signedUp: '2026-07-02T08:00:00Z',
        subscriptions: [
          subscription({
            from: '2026-11-20T10:00:00Z',
            status: 'CANCELED',
            canceled_at: new Date('2026-11-25T10:00:00Z'),
            last_stripe_event_created_at: new Date('2026-12-20T10:00:00Z'),
          }),
        ],
        now: '2026-12-24T06:00:00Z',
        sent: ['11-02', '11-20', '12-20'],
        stored: ['2026-12-01'],
      }),
    ).toEqual({ counted: ['12-20'], since: null, carriedFrom: null });
  });

  it('takes a calendar month in only as the cutover', () => {
    const path = {
      signedUp: '2026-07-20T08:00:00Z',
      now: '2026-12-24T06:00:00Z',
      sent: ['11-20', '12-20'],
    };
    expect(countedStretches({ ...path, stored: ['2026-12-01'] })).toEqual({
      counted: ['12-20'],
      since: '2026-12-01',
      carriedFrom: '2026-12-01',
    });
    // The same for a plan paid for months.
    const paidForMonths = subscription({
      from: '2026-09-15T10:00:00Z',
      current_period_start: new Date('2026-12-15T10:00:00Z'),
    });
    expect(
      countedStretches({
        ...path,
        subscriptions: [paidForMonths],
        sent: ['11-15', '12-15'],
        stored: ['2026-12-01'],
      }),
    ).toEqual({ counted: ['12-15'], since: '2026-12-01', carriedFrom: '2026-12-01' });
    // Billing periods were counted before: the row is the old worker's.
    expect(countedStretches({ ...path, stored: ['2026-11-20', '2026-12-01'] }).since).toBeNull();
    // A plan change since that 1st: the history tells the stretches, not the row.
    expect(
      countedStretches({
        ...path,
        subscriptions: [trialThenPaid],
        sent: ['11-20', '12-05', '12-12'],
        stored: ['2026-12-01'],
      }),
    ).toEqual({ counted: ['11-20', '12-05', '12-12'], since: null, carriedFrom: '2026-12-05' });
  });
});
