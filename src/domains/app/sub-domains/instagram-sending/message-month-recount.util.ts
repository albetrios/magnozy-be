import { addMonths } from '@/domains/billing/sub-domains/subscription/subscription-period.util.js';
import type { QuotaPeriodStretch } from '@/domains/billing/sub-domains/subscription/subscription-period.util.js';

/** `YYYY-MM-DD` of an instant in UTC — the month count's period key. */
export function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/** One stretch of time whose DMs the recount reads, keyed as the month count keys its period. */
export interface MonthRecountStretch
  extends Pick<
    QuotaPeriodStretch,
    'source' | 'hadSubscription' | 'cycleStartedAt' | 'from' | 'to'
  > {
  startDate: string;
}

/**
 * The time a switch-on cutover carries in (D8): from the calendar month's 1st, midnight in the
 * organization's time zone, to the first use of the period at `stretchIndex`.
 */
export interface MonthRecountCutover {
  stretchIndex: number;
  monthDate: string;
}

/** What the recount may have to read: the stretches the current period can reach, oldest first. */
export interface MonthRecountReach {
  stretches: MonthRecountStretch[];
  cutovers: MonthRecountCutover[];
}

/** Whether a period that began on `startDate` still ran a day before its month was over on `nextDate`. */
function isWithinMonthOf({ startDate, nextDate }: { startDate: string; nextDate: string }) {
  return utcDate(addMonths({ base: new Date(startDate), months: 1 })) > nextDate;
}

/** Whether a period starts on a 1st — its row can be a calendar month's too. */
function isFirstOfMonth(startDate: string): boolean {
  return startDate.endsWith('-01');
}

/** The first of the stretches of one period. */
function firstUseOf({
  stretches,
  startDate,
}: {
  stretches: readonly MonthRecountStretch[];
  startDate: string;
}): number {
  return stretches.findIndex((stretch) => stretch.startDate === startDate);
}

/**
 * The stretches the current period (the last one) can have carried DMs from, whatever was sent in
 * them: each began less than a month before one that can be reached itself.
 *
 * @remarks
 * Notes: a bound on what the recount reads, not the answer — {@link chooseCarriedStretches} is. A
 * calendar month's 1st is a possible cutover only while the same cycle ran from it to the period's
 * first use: a plan change in between shows the month was kept by billing period already, and that
 * stretch is told by the history.
 */
export function resolveMonthRecountReach(
  history: readonly QuotaPeriodStretch[],
): MonthRecountReach {
  const all = history.map(({ start, source, hadSubscription, cycleStartedAt, from, to }) => ({
    startDate: utcDate(start),
    source,
    hadSubscription,
    cycleStartedAt,
    from,
    to,
  }));
  let oldest = all.length - 1;
  let oldestDate = all[oldest]?.startDate ?? '';
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const { startDate } = all[index]!;
    if (startDate < oldestDate && !isWithinMonthOf({ startDate, nextDate: oldestDate })) continue;
    oldest = index;
    if (startDate < oldestDate) oldestDate = startDate;
  }
  const stretches = all.slice(oldest);
  const cutovers = stretches.flatMap((stretch, stretchIndex) => {
    const monthDate = `${stretch.startDate.slice(0, 7)}-01`;
    const isFirstUse = firstUseOf({ stretches, startDate: stretch.startDate }) === stretchIndex;
    const isFreeAfterPlan = stretch.source === 'signup' && stretch.hadSubscription;
    const hasSameCycleSince = all
      .slice(0, oldest + stretchIndex)
      .filter((earlier) => earlier.to !== null && utcDate(earlier.to) > monthDate)
      .every((earlier) => earlier.cycleStartedAt.getTime() === stretch.cycleStartedAt.getTime());
    return isFirstUse && !isFreeAfterPlan && !isFirstOfMonth(stretch.startDate) && hasSameCycleSince
      ? [{ stretchIndex, monthDate }]
      : [];
  });
  return { stretches, cutovers };
}

/**
 * The period a subscription period took in at its first use: the one counted into last before it,
 * unless a full month had passed since that one began. A Free window took none.
 */
function findCarriedPeriod({
  stretches,
  firstUse,
  storedPeriodStarts,
  hasSendsIn,
}: {
  stretches: readonly MonthRecountStretch[];
  firstUse: number;
  storedPeriodStarts: ReadonlySet<string>;
  hasSendsIn: (stretchIndex: number) => boolean;
}): string | undefined {
  const period = stretches[firstUse];
  if (period?.source !== 'subscription') return undefined;
  for (let index = firstUse - 1; index >= 0; index -= 1) {
    const { startDate } = stretches[index]!;
    // Its first read carried a count in, though it sent no DM itself.
    const isCarriedInto =
      firstUseOf({ stretches, startDate }) === index &&
      !isFirstOfMonth(startDate) &&
      storedPeriodStarts.has(startDate);
    if (hasSendsIn(index) || isCarriedInto) {
      return isWithinMonthOf({ startDate, nextDate: period.startDate }) ? startDate : undefined;
    }
  }
  return undefined;
}

/** What the current period's number is made of. */
export interface CarriedStretches {
  /** Indexes into the reach's stretches. */
  stretchIndexes: number[];
  /** Index into the reach's cutovers, when the chain began with one. */
  cutoverIndex: number | null;
  /** The stored period the current one took its count from; `null` when it began at 0. */
  carriedFrom: string | null;
}

/**
 * Which stretches' DMs the current period's number is made of (bug R4 #10): its own, and — back to
 * the first — those of the period each one carried in, by the live carry's rules
 * (`MessageMonthCountRepository.carryPreviousPeriodInto`).
 *
 * @remarks
 * Algorithm, at each step from a period's first use:
 * - A **Free window after a plan ended** took nothing (D68): the chain ends.
 * - The **cutover** (D8): no period row off the 1st is older and the calendar month's row is stored
 *   → the DMs since that 1st, and the chain ends.
 * - A **Free window** otherwise took nothing.
 * - A **subscription period** took the period counted into last before it: the newest earlier stretch
 *   with a DM, or whose own row is stored though it sent none (its first read carried a count in).
 *   Nothing when a full month had passed since that period began, which is also what keeps a plain
 *   roll-forward at 0.
 * - Of the period taken, only its stretches before that moment count: what it sent after (she
 *   cancelled and came back to it) was never carried.
 *
 * Notes: pure. Where the history cannot tell, fewer DMs are taken: an empty stretch on a 1st, whose
 * row may be the calendar month's, is passed over.
 */
export function chooseCarriedStretches({
  reach: { stretches, cutovers },
  storedPeriodStarts,
  hasSendsIn,
}: {
  reach: MonthRecountReach;
  /** Every `period_start` the organization has a count row of. */
  storedPeriodStarts: ReadonlySet<string>;
  hasSendsIn: (stretchIndex: number) => boolean;
}): CarriedStretches {
  const stretchIndexes: number[] = [];
  let carriedFrom: string | null = null;
  let before = stretches.length;
  let startDate = stretches.at(-1)?.startDate;
  while (startDate !== undefined) {
    const period = startDate;
    for (let index = 0; index < before; index += 1) {
      if (stretches[index]?.startDate === period) stretchIndexes.push(index);
    }
    const firstUse = firstUseOf({ stretches, startDate: period });
    const cutoverIndex = cutovers.findIndex(
      ({ stretchIndex, monthDate }) =>
        stretchIndex === firstUse && storedPeriodStarts.has(monthDate),
    );
    const isFirstPeriodRow = ![...storedPeriodStarts].some(
      (stored) => stored < period && !isFirstOfMonth(stored),
    );
    if (cutoverIndex !== -1 && isFirstPeriodRow) {
      carriedFrom ??= cutovers[cutoverIndex]?.monthDate ?? null;
      return { stretchIndexes, cutoverIndex, carriedFrom };
    }
    startDate = findCarriedPeriod({ stretches, firstUse, storedPeriodStarts, hasSendsIn });
    before = firstUse;
    carriedFrom ??= startDate ?? null;
  }
  return { stretchIndexes, cutoverIndex: null, carriedFrom };
}
