/**
 * Advances a date by a whole number of months, clamping the day to the last valid day of the
 * target month so month-end start dates never overflow into the following month (e.g. Jan 31 + 1
 * month yields Feb 28/29, not Mar 3). Used to derive a subscription's local `current_period_end`
 * from its start date and billing cycle; for Stripe-backed subscriptions the authoritative period
 * end arrives via webhook and overwrites this value. Works in UTC (the `getUTC*` / `setUTC*`
 * methods), so the result never depends on the host's time zone.
 */
export function addMonths({ base, months }: { base: Date; months: number }): Date {
  const result = new Date(base);
  const dayOfMonth = result.getUTCDate();
  // Shift the month from the 1st so the intermediate date can never overflow, then clamp the day.
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDayOfTargetMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(dayOfMonth, lastDayOfTargetMonth));
  return result;
}

/**
 * The subscription statuses that still bill in cycles, so their `current_period_start` anchors the
 * monthly DM count (fix-dm-engine-hardening BP1). Any other status — or no subscription — anchors on
 * the organization's creation day (D24).
 */
export const QUOTA_PERIOD_ANCHOR_STATUSES: ReadonlySet<string> = new Set([
  'ACTIVE',
  'TRIALING',
  'PAST_DUE',
  'UNPAID',
]);

/**
 * The subscription statuses of a checkout that never billed a cycle: `INCOMPLETE` (first payment
 * pending) and `INCOMPLETE_EXPIRED` (that payment never landed). An organization whose rows are all
 * in these statuses never had a subscription (D70), so its Free window keeps the switch-on calendar
 * carry (D8); the entitlement treats both as never paid too.
 */
export const NEVER_BILLED_SUBSCRIPTION_STATUSES = ['INCOMPLETE', 'INCOMPLETE_EXPIRED'] as const;

/**
 * One monthly DM-count window: `start` inclusive, `end` exclusive, what anchored it, and whether
 * the organization ever had a subscription — the two facts the app's month count picks its carry
 * from (BP3, D8, D68): a `subscription` window takes the previous period's count, a `signup` Free
 * window of a never-subscribed organization takes the pre-switch calendar month once, and the Free
 * window an ended subscription falls back to takes nothing.
 */
export interface QuotaPeriod {
  start: Date;
  end: Date;
  source: 'subscription' | 'signup';
  /**
   * Whether the organization has any subscription row that billed a cycle — any status outside
   * {@link NEVER_BILLED_SUBSCRIPTION_STATUSES}, live or ended (`CANCELED`, `PAUSED`, …). Always `true`
   * for a `subscription` window.
   */
  hadSubscription: boolean;
}

/**
 * The monthly window, anchored on `anchor`'s day and time, that contains `now`: the anchor shifted by
 * whole months with {@link addMonths} (a 31st anchor gives the 30th, the 28th or the 29th in shorter
 * months, always computed from the anchor, never from the previous window).
 *
 * @remarks
 * Notes: rolling forward needs no webhook — a window past its subscription's stored period end is
 * still answered, which is the fix-dm-engine-hardening BP2 rule. A yearly subscription gets monthly
 * windows from its period start, since the DM count is monthly. `now` before `anchor` (clock skew)
 * answers the window ending at or before the anchor.
 */
export function monthlyQuotaWindow({ anchor, now }: { anchor: Date; now: Date }): {
  start: Date;
  end: Date;
} {
  let months =
    (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - anchor.getUTCMonth());
  if (addMonths({ base: anchor, months }).getTime() > now.getTime()) months -= 1;
  if (addMonths({ base: anchor, months: months + 1 }).getTime() <= now.getTime()) months += 1;
  return {
    start: addMonths({ base: anchor, months }),
    end: addMonths({ base: anchor, months: months + 1 }),
  };
}

/**
 * An organization's DM count period now (fix-dm-engine-hardening BP1, D2, D24): the monthly window
 * from its billing subscription's period start while that still bills in cycles, else from the
 * organization's creation day.
 *
 * @remarks
 * Notes: pure — the caller passes the database's clock (K13) and `hadSubscription` (the period
 * read's own statement). A trial converting to paid changes Stripe's anchor and so this period's
 * start; carrying the used count over is the counter's rule (BP3, D8, D68 — the app's
 * `MessageMonthCountRepository.carryPreviousPeriodInto`), not this read's: a new `subscription`
 * period takes the previous one's count unless a full period has passed since it started; the
 * `signup` Free window of an organization that never subscribed takes its pre-switch calendar
 * month once (the switch-on cutover, D8; an expired unpaid checkout, `INCOMPLETE_EXPIRED`, never
 * subscribed — D70); the Free window an ended subscription (`CANCELED`, `PAUSED`) falls back to
 * takes nothing — it counts only its own Free messages (D68).
 */
export function resolveQuotaPeriod({
  subscription,
  organizationCreatedAt,
  now,
  hadSubscription,
}: {
  subscription: { status: string; current_period_start: Date } | null;
  organizationCreatedAt: Date;
  now: Date;
  /** Whether any subscription row of it is outside {@link NEVER_BILLED_SUBSCRIPTION_STATUSES}. */
  hadSubscription: boolean;
}): QuotaPeriod {
  const isBilling = subscription !== null && QUOTA_PERIOD_ANCHOR_STATUSES.has(subscription.status);
  const anchor = isBilling ? subscription.current_period_start : organizationCreatedAt;
  return {
    ...monthlyQuotaWindow({ anchor, now }),
    source: isBilling ? 'subscription' : 'signup',
    hadSubscription: isBilling || hadSubscription,
  };
}

/** How far back {@link resolveQuotaPeriodHistory} goes, in months — as long as the month counts are kept. */
const QUOTA_PERIOD_HISTORY_MONTHS = 13;

/** What {@link resolveQuotaPeriodHistory} reads of one subscription row. */
export interface QuotaPeriodHistorySubscription {
  status: string;
  created_at: Date;
  updated_at: Date;
  current_period_start: Date;
  trial_end: Date | null;
  canceled_at: Date | null;
  last_stripe_event_created_at: Date | null;
}

/**
 * One stretch of time in which one DM-count window was in force: `from` inclusive, `to` exclusive
 * (`null` = still). A window left and come back to (a cancelled plan falls back to its Free window)
 * has one stretch for each time.
 */
export interface QuotaPeriodStretch extends QuotaPeriod {
  /** When the unbroken run of monthly windows this one is part of began. */
  cycleStartedAt: Date;
  from: Date;
  to: Date | null;
}

/** From `at` on, the count follows monthly windows of `anchor`. */
interface QuotaPeriodChange {
  at: Date;
  anchor: Date;
  cycleStartedAt: Date;
  source: QuotaPeriod['source'];
}

/** The later of the given times; `null` when none is. */
function latestOf(times: readonly (Date | null)[]): Date | null {
  return times.reduce<Date | null>(
    (latest, time) => (time !== null && (latest === null || time > latest) ? time : latest),
    null,
  );
}

/** The changes one subscription made: its start, its paid start after a trial, its last anchor, its end. */
function subscriptionChanges({
  subscription,
  startedAt,
  nextStartedAt,
  organizationCreatedAt,
  now,
}: {
  subscription: QuotaPeriodHistorySubscription;
  startedAt: Date;
  nextStartedAt: Date | null;
  organizationCreatedAt: Date;
  now: Date;
}): QuotaPeriodChange[] {
  const { current_period_start: periodStart, trial_end: trialEnd } = subscription;
  // Stripe's `canceled_at` is when the cancel was asked for; the event that ended the row is later.
  const ownEnd = QUOTA_PERIOD_ANCHOR_STATUSES.has(subscription.status)
    ? null
    : (latestOf([subscription.last_stripe_event_created_at, subscription.canceled_at]) ??
      subscription.updated_at);
  const isReplaced = nextStartedAt !== null && (ownEnd === null || ownEnd >= nextStartedAt);
  const endedAt = isReplaced ? nextStartedAt : ownEnd;
  // A trial's end is an anchor once the row's own period moved to it or past it.
  const laterAnchors = [trialEnd !== null && trialEnd <= periodStart ? trialEnd : null, periodStart]
    .filter((anchor) => anchor !== null)
    .filter((anchor) => anchor > startedAt && anchor <= now)
    .filter((anchor) => endedAt === null || anchor < endedAt);
  const changes: QuotaPeriodChange[] = [];
  for (const anchor of [startedAt, ...laterAnchors]) {
    const previous = changes.at(-1);
    // Stripe moves the row's period on every month: on the same day, it is the same cycle.
    const isSameCycle =
      previous !== undefined &&
      monthlyQuotaWindow({ anchor: previous.anchor, now: anchor })
        .start.toISOString()
        .slice(0, 10) === anchor.toISOString().slice(0, 10);
    changes.push({
      at: anchor,
      anchor,
      cycleStartedAt: isSameCycle ? previous.cycleStartedAt : anchor,
      source: 'subscription',
    });
  }
  if (endedAt !== null && !isReplaced) {
    changes.push({
      at: endedAt,
      anchor: organizationCreatedAt,
      cycleStartedAt: endedAt,
      source: 'signup',
    });
  }
  return changes;
}

/** The monthly windows one change began, from `from` to the next change (`until`), else to now's own. */
function stretchesOfChange({
  change,
  from: firstFrom,
  until,
  firstStartedAt,
  now,
}: {
  change: QuotaPeriodChange;
  from: Date;
  until: Date | null;
  firstStartedAt: Date | null;
  now: Date;
}): QuotaPeriodStretch[] {
  const stretches: QuotaPeriodStretch[] = [];
  let from = firstFrom;
  while (from < (until ?? now) || (until === null && from <= now)) {
    const window = monthlyQuotaWindow({ anchor: change.anchor, now: from });
    const isLast = until === null ? window.end > now : window.end >= until;
    stretches.push({
      ...window,
      source: change.source,
      hadSubscription:
        change.source === 'subscription' || (firstStartedAt !== null && firstStartedAt < from),
      cycleStartedAt: change.cycleStartedAt,
      from,
      to: isLast ? until : window.end,
    });
    if (isLast) break;
    from = window.end;
  }
  return stretches;
}

/**
 * Which DM-count window was in force when, oldest first, the last one now's
 * ({@link resolveQuotaPeriod}) — read back from the subscription rows (bug R4 #10): what the month
 * count's recount follows from one carried period to the one before it.
 *
 * @remarks
 * Notes: pure, at most {@link QUOTA_PERIOD_HISTORY_MONTHS} months back. A row tells its start, its
 * trial's end, its last anchor and its end. What Stripe overwrote is not told: of two interval
 * changes in one month only the last, and a pause that ended since reads as never having been.
 */
export function resolveQuotaPeriodHistory({
  subscriptions,
  organizationCreatedAt,
  now,
}: {
  subscriptions: readonly QuotaPeriodHistorySubscription[];
  organizationCreatedAt: Date;
  now: Date;
}): QuotaPeriodStretch[] {
  const neverBilled: readonly string[] = NEVER_BILLED_SUBSCRIPTION_STATUSES;
  const billed = subscriptions
    .filter((subscription) => !neverBilled.includes(subscription.status))
    .map((subscription) => ({
      subscription,
      startedAt: new Date(
        Math.min(subscription.current_period_start.getTime(), subscription.created_at.getTime()),
      ),
    }))
    .sort((first, second) => first.startedAt.getTime() - second.startedAt.getTime());
  const firstStartedAt = billed[0]?.startedAt ?? null;
  const changes: QuotaPeriodChange[] = [
    {
      at:
        firstStartedAt !== null && firstStartedAt < organizationCreatedAt
          ? firstStartedAt
          : organizationCreatedAt,
      anchor: organizationCreatedAt,
      cycleStartedAt: organizationCreatedAt,
      source: 'signup',
    },
    ...billed.flatMap(({ subscription, startedAt }, index) =>
      subscriptionChanges({
        subscription,
        startedAt,
        nextStartedAt: billed[index + 1]?.startedAt ?? null,
        organizationCreatedAt,
        now,
      }),
    ),
  ];
  const oldest = addMonths({ base: now, months: -QUOTA_PERIOD_HISTORY_MONTHS });
  return changes.flatMap((change, index) =>
    stretchesOfChange({
      change,
      from: new Date(Math.max(change.at.getTime(), oldest.getTime())),
      until: changes[index + 1]?.at ?? null,
      firstStartedAt,
      now,
    }),
  );
}
