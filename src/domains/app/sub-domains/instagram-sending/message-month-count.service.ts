import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { setLocalDatabaseConfig } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import type { ChannelAccountPortScope } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { env } from '@/shared/config/env.config.js';
import type { SubscriptionService } from '@/domains/billing/sub-domains/subscription/subscription.service.js';
import {
  MESSAGE_MONTH_RECOUNT_STATEMENT_TIMEOUT,
  type MessageMonthCountMode,
} from './instagram-sending.constants.js';
import type {
  MessageMonthCountRead,
  MessageMonthCountRepository,
  MessageQuotaPeriodCarry,
  MessageQuotaPeriodKey,
} from './message-month-count.repository.js';
import {
  getCachedMessageMonthCount,
  invalidateCachedMessageMonthCount,
  settleCachedMessageMonthCountAfterWrite,
  setCachedMessageMonthCount,
} from './message-month-count.cache.js';
import {
  chooseCarriedStretches,
  resolveMonthRecountReach,
  utcDate,
} from './message-month-recount.util.js';
import { isPostgresLockTimeout } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { serverNow } from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * Billing's quota-period read, the one the month count follows (fix-dm-engine-hardening BP1).
 *
 * @remarks
 * Notes: the subscription service in production (`AppContainerDependencies.quotaPeriodReader`);
 * absent, the month count stays on the calendar month.
 */
export type MessageQuotaPeriodReader = Pick<
  SubscriptionService,
  'readQuotaPeriod' | 'readQuotaPeriodHistory'
>;

/** How long one organization's current period is kept in process at most (it also ends at the period's end). */
const QUOTA_PERIOD_CACHE_MILLISECONDS = 5 * MILLISECONDS_PER_MINUTE;

/**
 * What a new quota period carries in once (fix-dm-engine-hardening BP3, D8, D68), from billing's
 * period read: a subscription period the previous period's count; the Free window of an
 * organization that never subscribed its pre-switch calendar month (the switch-on cutover); the
 * Free window an ended subscription falls back to nothing.
 */
function quotaPeriodCarry(
  read: Awaited<ReturnType<MessageQuotaPeriodReader['readQuotaPeriod']>>,
): MessageQuotaPeriodCarry {
  if (read.source === 'subscription') return 'previous_period';
  return read.hadSubscription ? 'none' : 'calendar_month';
}

/** The larger of the two counts of every slot. */
function largerOfEachSlot({
  first,
  second,
}: {
  first: ReadonlyMap<number, number>;
  second: ReadonlyMap<number, number>;
}): Map<number, number> {
  return new Map(
    [...new Set([...first.keys(), ...second.keys()])].map((slot) => [
      slot,
      Math.max(first.get(slot) ?? 0, second.get(slot) ?? 0),
    ]),
  );
}

/** The counts of several maps added up, slot by slot. */
function sumOfEachSlot(counts: readonly ReadonlyMap<number, number>[]): Map<number, number> {
  const sums = new Map<number, number>();
  for (const [slot, count] of counts.flatMap((slots) => [...slots])) {
    sums.set(slot, (sums.get(slot) ?? 0) + count);
  }
  return sums;
}

/** Each slot's count without the DMs refused in it. */
function withoutRefused({
  counts,
  refused,
}: {
  counts: ReadonlyMap<number, number>;
  refused: ReadonlyMap<number, number>;
}): Map<number, number> {
  return new Map([...counts].map(([slot, count]) => [slot, count - (refused.get(slot) ?? 0)]));
}

/** All slots together. */
function totalOf(counts: ReadonlyMap<number, number>): number {
  return [...counts.values()].reduce((total, count) => total + count, 0);
}

/**
 * What one organization's recount changed (bug R4 #10), over its slots.
 *
 * @remarks
 * Notes: a slot is raised or lowered, never both; two accounts' slots may go different ways, so both
 * numbers can be above 0. The repair duty logs them.
 */
export interface MonthRecountResult {
  /** DMs really sent that were missing. */
  addedCount: number;
  /** DMs on record as refused that were still counted. */
  removedCount: number;
}

/**
 * The organization's month count of messages sent into people's chats (feat-instagram-dm-sending
 * routes-final § 6 SN8, SN11, D34): the meter's read through its 10-second Redis copy, the add the
 * send's claim makes and the quota period both follow — a count only, never a limit
 * (change-flowdm-no-limits IS3, K6, D9).
 *
 * @remarks
 * Algorithm:
 * - The month is the organization's (its time zone); `used` is the sum of its 16 slots.
 * - The meter (route 64) reads the copy first and falls through to Postgres on a miss or a Redis
 *   failure (fail open); the add tombstones the copy after its commit. The claim reads Postgres,
 *   never the copy.
 *
 * Failure modes: none of its own; Redis failures are misses.
 *
 * Side effects: the add writes one slot row and, after commit, one Redis tombstone (none with BILLING_PERIOD_COUNTERS_ENABLED — the 10 s TTL, R6).
 *
 * Notes: no plan is read — the channel account's plan stop (`plan_ended`) is the plan-stop service's,
 * and nothing stops, refuses or tells a notice on the month any more (change-flowdm-no-limits IS1,
 * IS3, IS4).
 */
export class MessageMonthCountService {
  private readonly periodCache = new Map<
    string,
    { period: MessageQuotaPeriodKey; expiresAt: number }
  >();

  constructor(
    private readonly repository: MessageMonthCountRepository,
    private readonly quotaPeriodReader?: MessageQuotaPeriodReader | undefined,
  ) {}

  /**
   * The quota period the month count uses now (fix-dm-engine-hardening R4, D2): `undefined` in
   * calendar mode — `BILLING_PERIOD_COUNTERS_ENABLED` off, or no billing reader wired.
   *
   * @remarks
   * - **Algorithm:** billing's `readQuotaPeriod` in the caller's scope, kept per organization in
   *   process until the period's end or 5 minutes, whichever comes first, so the claim path reads
   *   it from memory. A worker passes its `runInDatabaseSlot`: only a real read takes a slot, never
   *   the flag off or a kept period (fix-lane-fourteen D27).
   *   Callers read it **before** opening their own database unit: billing opens its own context,
   *   which must never nest inside a claim's transaction (the F3 pool lesson).
   * - **Failure modes:** a billing error propagates (the send's ticket goes back, nothing counted).
   * - **Side effects:** the in-process cache.
   * - **Notes:** a subscription change (a trial converting) is seen within 5 minutes; until then
   *   claims count in the old period, and the new period's first read or add carries the old one's
   *   count in once (BP3, `MessageMonthCountRepository.carryPreviousPeriodInto`) — the key's
   *   `carry`, from billing's `source` and `hadSubscription`: a subscription period takes the
   *   previous period, a never-subscribed organization's Free window its pre-switch calendar month
   *   (D8), and the Free window a cancelled subscription falls back to nothing (D68).
   *   A give-back uses the period its claim read (passed along by the send core, D42), never a new
   *   read.
   */
  async readMonthPeriod({
    scope,
    runInDatabaseSlot = (callback) => callback(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    /** A worker's slot of the database limiter; a request has none. */
    runInDatabaseSlot?: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<MessageQuotaPeriodKey | undefined> {
    if (!env.BILLING_PERIOD_COUNTERS_ENABLED || this.quotaPeriodReader === undefined) {
      return undefined;
    }
    const key = scope.organizationPublicId;
    const nowMilliseconds = serverNow();
    const cached = this.periodCache.get(key);
    if (cached !== undefined && cached.expiresAt > nowMilliseconds) return cached.period;
    const { quotaPeriodReader } = this;
    const read = await runInDatabaseSlot(() => quotaPeriodReader.readQuotaPeriod(scope));
    const period = {
      startDate: utcDate(read.start),
      endDate: utcDate(read.end),
      carry: quotaPeriodCarry(read),
    };
    this.periodCache.set(key, {
      period,
      expiresAt: Math.min(read.end.getTime(), nowMilliseconds + QUOTA_PERIOD_CACHE_MILLISECONDS),
    });
    return period;
  }

  /**
   * How the month is counted now: billing's quota period with `BILLING_PERIOD_COUNTERS_ENABLED` on and
   * a billing reader wired, else the calendar month.
   */
  get mode(): MessageMonthCountMode {
    return env.BILLING_PERIOD_COUNTERS_ENABLED && this.quotaPeriodReader !== undefined
      ? 'quota_period'
      : 'calendar_month';
  }

  /**
   * Recounts one organization's current month from the DMs really sent, once (bug R4 #10): a team
   * whose number had stopped gets the DMs it misses, and the DMs Instagram refused before the counts
   * of such were given back are taken out. Answers what changed, or `null` when it was recounted
   * already, another worker is at it, or a send held its period (it stays due then).
   *
   * @remarks
   * - **Algorithm:** billing's period history first, in its own unit (never nested in another). Then
   *   one unit in the scope: the organization's recount lock, the done record, one snapshot of the DMs
   *   really sent and the stored counts (`MessageMonthCountRepository.readRecount`), the missing DMs
   *   added, else those on record as refused taken out, the done record written — all or nothing, so a crash leaves the organization due. A
   *   quota period's number is its own DMs and those of every period it carried in, back to the first
   *   (`chooseCarriedStretches`). The record names the way of counting: after
   *   `BILLING_PERIOD_COUNTERS_ENABLED` is flipped the month is recounted once more, into the row that
   *   is read from then on.
   * - **Failure modes:** a billing or database error propagates; the organization stays due. So does a
   *   statement cancelled at {@link MESSAGE_MONTH_RECOUNT_STATEMENT_TIMEOUT} — sooner where the unit
   *   holds rows a send waits for (`MessageMonthCountRepository.openPeriod`).
   * - **Side effects:** the raised and lowered slots, the done record; the meter's Redis copy tombstoned after the
   *   commit, whatever the flag, when something changed.
   * - **Notes:** a count above the DMs found is lowered only by the DMs on record as refused, never
   *   below those found: history can be gone — a message row 30 days after its week, a conversation
   *   copy with its erased contact. That happens at an organization's first recount only: a later one
   *   (the flag flipped) would take out again what this release already gave back.
   */
  async recountMonth({
    scope,
    organizationId,
    workerStartedAt,
    runInDatabaseSlot,
  }: ChannelAccountPortScope & {
    /** When this worker process started: it gave back what was refused since, the release before not. */
    workerStartedAt: Date;
    /** The worker's slot of the database limiter, taken for each unit. */
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<MonthRecountResult | null> {
    const { mode, quotaPeriodReader } = this;
    const history =
      mode === 'quota_period' && quotaPeriodReader !== undefined
        ? await runInDatabaseSlot(() => quotaPeriodReader.readQuotaPeriodHistory(scope))
        : null;
    const recounted = runInDatabaseSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: async (databaseHandle) => {
          await setLocalDatabaseConfig({
            databaseHandle,
            key: 'statement_timeout',
            value: MESSAGE_MONTH_RECOUNT_STATEMENT_TIMEOUT,
          });
          if (!(await this.repository.tryLockRecount(organizationId))) return null;
          const recountedAs = await this.repository.readRecountedAs(organizationId);
          if (recountedAs === mode) return null;
          // Recounted once already: no refused DM of the release before is left in a month.
          const refusedBefore = recountedAs === null ? workerStartedAt : null;
          const result =
            history === null
              ? await this.correctCalendarMonth({ organizationId, refusedBefore })
              : await this.correctQuotaPeriod({ organizationId, history, refusedBefore });
          await this.repository.markRecounted({ organizationId, mode });
          if (result.addedCount > 0 || result.removedCount > 0) {
            await runEnqueueAfterCommit(() =>
              invalidateCachedMessageMonthCount(scope.organizationPublicId),
            );
          }
          return result;
        },
      }),
    );
    return recounted.catch((error: unknown) => {
      // A claim's carry held the period: the claim goes first, the organization stays due.
      if (isPostgresLockTimeout(error)) return null;
      throw error;
    });
  }

  /** {@link recountMonth} of the calendar month: every DM since the 1st in its time zone. */
  private async correctCalendarMonth({
    organizationId,
    refusedBefore,
  }: {
    organizationId: number;
    refusedBefore: Date | null;
  }): Promise<MonthRecountResult> {
    const periodStart = await this.repository.readMonthStart(organizationId);
    const { sends, refused, stored } = await this.repository.readRecount({
      organizationId,
      ranges: [{ fromDate: periodStart, toAt: null }],
      refusedBefore,
    });
    return this.correctTo({
      organizationId,
      periodStart,
      stored: stored.get(periodStart) ?? new Map(),
      counted: sumOfEachSlot(sends),
      refused: sumOfEachSlot(refused),
    });
  }

  /**
   * {@link recountMonth} of billing's quota period. A period with no row yet gets its rows first
   * (`MessageMonthCountRepository.openPeriod`): the count it carries is settled here, once, and no
   * claim or read carries one beside it or after it.
   */
  private async correctQuotaPeriod({
    organizationId,
    history,
    refusedBefore,
  }: {
    organizationId: number;
    history: Awaited<ReturnType<MessageQuotaPeriodReader['readQuotaPeriodHistory']>>;
    refusedBefore: Date | null;
  }): Promise<MonthRecountResult> {
    const reach = resolveMonthRecountReach(history);
    const { stretches, cutovers } = reach;
    const current = stretches.at(-1);
    if (current === undefined) return { addedCount: 0, removedCount: 0 };
    const wasEmpty = await this.repository.openPeriod({
      organizationId,
      periodStart: current.startDate,
    });
    const { sends, refused, stored } = await this.repository.readRecount({
      organizationId,
      refusedBefore,
      ranges: [
        ...stretches.map(({ from, to }) => ({ fromAt: from, toAt: to })),
        ...cutovers.map(({ stretchIndex, monthDate }) => ({
          fromDate: monthDate,
          toAt: stretches[stretchIndex]?.from ?? null,
        })),
      ],
    });
    const carried = chooseCarriedStretches({
      reach,
      storedPeriodStarts: new Set(stored.keys()),
      hasSendsIn: (stretchIndex) => (sends[stretchIndex]?.size ?? 0) > 0,
    });
    const rangeIndexes = [
      ...carried.stretchIndexes,
      ...(carried.cutoverIndex === null ? [] : [stretches.length + carried.cutoverIndex]),
    ];
    const sumOfRanges = (byRange: readonly ReadonlyMap<number, number>[]) =>
      sumOfEachSlot(rangeIndexes.map((index) => byRange[index] ?? new Map<number, number>()));
    const reallySent = sumOfRanges(sends);
    const reallyRefused = sumOfRanges(refused);
    // Not read or counted into yet: it takes in the stored count of the period before, when larger.
    const taken =
      wasEmpty && carried.carriedFrom !== null ? stored.get(carried.carriedFrom) : undefined;
    return this.correctTo({
      organizationId,
      periodStart: current.startDate,
      stored: stored.get(current.startDate) ?? new Map(),
      counted: largerOfEachSlot({
        first: reallySent,
        second: withoutRefused({ counts: taken ?? new Map(), refused: reallyRefused }),
      }),
      refused: reallyRefused,
      isLastCounted: true,
    });
  }

  /**
   * Adds what each slot misses of `counted`; from a slot above it takes out its `refused` DMs, down to
   * `counted` at most. Answers how many of each. `isLastCounted`: the period is marked as counted into
   * last in any case, so the next one never takes a wrong row's count (BP3).
   */
  private async correctTo({
    organizationId,
    periodStart,
    stored,
    counted,
    refused,
    isLastCounted = false,
  }: {
    organizationId: number;
    periodStart: string;
    stored: ReadonlyMap<number, number>;
    counted: ReadonlyMap<number, number>;
    /** Slot → DMs on record as refused though counted. */
    refused: ReadonlyMap<number, number>;
    isLastCounted?: boolean;
  }): Promise<MonthRecountResult> {
    const missing = new Map(
      [...counted]
        .map(([slot, count]) => [slot, count - (stored.get(slot) ?? 0)] as const)
        .filter(([, count]) => count > 0),
    );
    const lowest = largerOfEachSlot({
      first: counted,
      second: withoutRefused({ counts: stored, refused }),
    });
    const stillCounted = new Map(
      [...stored]
        .map(([slot, count]) => [slot, count - (lowest.get(slot) ?? 0)] as const)
        .filter(([, count]) => count > 0),
    );
    const addedCount = totalOf(missing);
    if (isLastCounted && missing.size === 0) missing.set([...stored.keys()][0] ?? 0, 0);
    await this.repository.raiseMonth({ organizationId, periodStart, missing });
    await this.repository.lowerMonth({ organizationId, periodStart, refused: stillCounted });
    return { addedCount, removedCount: totalOf(stillCounted) };
  }

  /**
   * This month's count for the meter (route 64), through the Redis copy.
   *
   * @remarks
   * Algorithm: the copy; on a miss, one Postgres read in the scope, then the copy populated.
   * Failure modes: an organization the scope cannot see reads a zero month at the epoch's 1st — the
   * caller already checked it. Side effects: one Redis populate on a miss.
   */
  async readMonth({
    scope,
    organizationId,
  }: ChannelAccountPortScope): Promise<MessageMonthCountRead> {
    const cached = await getCachedMessageMonthCount(scope.organizationPublicId);
    if (cached !== null) return cached;
    const month = await this.readMonthFromDatabase({ scope, organizationId });
    await setCachedMessageMonthCount({ organizationPublicId: scope.organizationPublicId, month });
    return month;
  }

  /**
   * This month's count from Postgres, in the caller's unit.
   *
   * @remarks
   * Algorithm: one read. Failure modes: as {@link readMonth}. Side effects: none.
   */
  async readMonthFromDatabase({
    scope,
    organizationId,
  }: ChannelAccountPortScope): Promise<MessageMonthCountRead> {
    const period = await this.readMonthPeriod({ scope });
    const month = await withAppDatabaseContext({
      scope,
      callback: () => this.repository.readMonth(organizationId, period),
    });
    return month ?? { monthStart: '1970-01-01', resetsOn: '1970-02-01', used: 0 };
  }

  /**
   * Adds messages to this month's slot of a channel account, in the caller's unit (the send's claim
   * commit, SN3, ROUTE row R42); the Redis copy is tombstoned after that commit.
   *
   * @remarks
   * Algorithm: one upsert; the tombstone through `runEnqueueAfterCommit` (immediately when no unit is
   * open). Failure modes: none of its own; a failed tombstone is logged and the copy ages out in
   * 10 s. Side effects: one slot row; one Redis key.
   */
  async addMessages({
    scope,
    organizationId,
    channelAccountId,
    count,
  }: ChannelAccountPortScope & { channelAccountId: number; count: number }): Promise<void> {
    const period = await this.readMonthPeriod({ scope });
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.repository.addToMonth({ organizationId, channelAccountId, count, period });
        await runEnqueueAfterCommit(() =>
          settleCachedMessageMonthCountAfterWrite(scope.organizationPublicId),
        );
      },
    });
  }
}
