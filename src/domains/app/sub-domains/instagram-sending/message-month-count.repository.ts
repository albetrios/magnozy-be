import { and, eq, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type BatchDeleteResult,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { DEFAULT_BATCH_DELETE_ROW_COUNT } from '@/shared/constants/limits.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { message_month_counts } from './message-month-count.schema.js';
import {
  MESSAGE_MONTH_COUNT_SLOTS,
  MESSAGE_MONTH_RECOUNT_ADVISORY_LOCK_NAMESPACE,
  type MessageMonthCountMode,
} from './instagram-sending.constants.js';

/**
 * One organization's current count as Postgres reads it in the organization's time zone (SN15): the
 * calendar month, or the quota period with `BILLING_PERIOD_COUNTERS_ENABLED`.
 */
export interface MessageMonthCountRead {
  /** The count's start, `YYYY-MM-DD` — the 1st of this month, or the quota period's start. */
  monthStart: string;
  /**
   * When the count starts again, `YYYY-MM-DD` — the next 1st, or the quota period's end with
   * `BILLING_PERIOD_COUNTERS_ENABLED`.
   */
  resetsOn: string;
  /** The sum of the month's 16 slots. */
  used: number;
}

/**
 * What a new quota period, while it has no rows yet, takes in once
 * ({@link MessageMonthCountRepository.carryPreviousPeriodInto}; fix-dm-engine-hardening BP3, D8,
 * D68). The caller picks it from billing's period read; the repository decides nothing about billing:
 * - `previous_period` — the count of the stored period in force just before (the one counted into
 *   last; a subscription period: trial → paid, Free → paid, an anchor change).
 * - `calendar_month` — only the pre-switch calendar-month row, the 1st of the month the period
 *   starts in (the switch-on cutover, D8: the Free window of an organization that never subscribed).
 * - `none` — nothing (the Free window an ended subscription falls back to, D68: it counts only its
 *   own Free messages).
 */
export type MessageQuotaPeriodCarry = 'previous_period' | 'calendar_month' | 'none';

/**
 * One quota period as the month count keys it (fix-dm-engine-hardening R4, D2, D41): its start and
 * end as UTC dates, `YYYY-MM-DD`, and what it carries in once ({@link MessageQuotaPeriodCarry}).
 * Absent (`undefined`) means calendar mode — the organization's month in its time zone, the
 * behaviour while `BILLING_PERIOD_COUNTERS_ENABLED` is off.
 */
export interface MessageQuotaPeriodKey {
  startDate: string;
  endDate: string;
  /** What this period takes in once while it has no rows yet. */
  carry: MessageQuotaPeriodCarry;
}

/** A quota period the recount works, with the exact moment it began (its key holds only the date). */
export interface MessageMonthRecountPeriod extends MessageQuotaPeriodKey {
  startsAt: Date;
}

/** The month's 1st in the organization's time zone, as a `date` (`tenancy.organizations.timezone`). */
function organizationMonthStart(organizationId: number) {
  return sql`(SELECT date_trunc('month', now() AT TIME ZONE ${organizations.timezone})::date
    FROM ${organizations} WHERE ${organizations.id} = ${organizationId})`;
}

/** The stored period before `startDate` that was counted into last — the one in force just before it. */
function latestCountedPeriodBefore({
  organizationId,
  startDate,
}: {
  organizationId: number;
  startDate: string;
}) {
  return sql`SELECT earlier.period_start FROM ${message_month_counts} AS earlier
          WHERE earlier.organization_id = ${organizationId}
            AND earlier.period_start < ${startDate}::date
          ORDER BY earlier.updated_at DESC, earlier.period_start DESC
          LIMIT 1`;
}

/** The rows of a raw `execute` — postgres-js answers an array, node-postgres `{ rows }`. */
function rowsOf<Row>(result: unknown): Row[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];
}

/**
 * Drizzle access to `app.message_month_counts` (feat-instagram-dm-sending routes-final § 6.A.3, SN8,
 * D34): the month's read for the meter and the plan stop, and the add the send's claim makes.
 *
 * @remarks
 * - **Algorithm:** the month is the organization's (`now()` in `tenancy.organizations.timezone`,
 *   read in the same statement — the organization arm lets the scope read its own row), or, with a
 *   {@link MessageQuotaPeriodKey}, billing's quota period, which takes in once what its key's
 *   `carry` names — the previous period's count, the pre-switch calendar month, or nothing
 *   ({@link MessageMonthCountRepository.carryPreviousPeriodInto}); the slot is
 *   the channel account's internal id modulo {@link MESSAGE_MONTH_COUNT_SLOTS}, so accounts never
 *   wait on each other's row lock. Every statement names `organization_id`.
 * - **Failure modes:** none of its own; an organization the scope cannot see reads a zero month.
 * - **Side effects:** the add upserts one slot row; the once-only recount (bug R4 #10,
 *   {@link MessageMonthCountRepository.addMissingToMonth}) raises the slots that miss DMs.
 * - **Notes:** the 13-month delete (WC-54) is the hourly clean-up's (ROUTE row R50, {@link MessageMonthCountRepository.deleteMonthsBefore}).
 */
export class MessageMonthCountRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * The current count's used total (the sum of its slots), its start and when it resets: the
   * calendar month without `period`, else that quota period (the previous period's count carried in
   * once as `period.carry` names, {@link MessageMonthCountRepository.carryPreviousPeriodInto}).
   */
  async readMonth(
    organizationId: number,
    period?: MessageQuotaPeriodKey | undefined,
  ): Promise<MessageMonthCountRead | null> {
    if (period !== undefined) await this.carryPreviousPeriodInto({ organizationId, period });
    const monthStart =
      period === undefined
        ? organizationMonthStart(organizationId)
        : sql`${period.startDate}::date`;
    const resetsOn =
      period === undefined
        ? sql`(month.month_start + interval '1 month')::date::text`
        : sql`${period.endDate}::text`;
    const result = await this.db().execute(sql`
      SELECT month.month_start::text AS month_start,
             ${resetsOn} AS resets_on,
             COALESCE((
               SELECT sum(${message_month_counts.count})
               FROM ${message_month_counts}
               WHERE ${message_month_counts.organization_id} = ${organizationId}
                 AND ${message_month_counts.period_start} = month.month_start
             ), 0)::int AS used
      FROM (SELECT ${monthStart} AS month_start) AS month
      WHERE month.month_start IS NOT NULL
    `);
    const [row] = (
      Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])
    ) as { month_start: string; resets_on: string; used: number }[];
    return row === undefined
      ? null
      : { monthStart: row.month_start, resetsOn: row.resets_on, used: Number(row.used) };
  }

  /**
   * The one carry of `used` into a new quota period (fix-dm-engine-hardening D8 the cutover, BP3 the
   * trial → paid carry, D24 Free → subscribing, D65, D68), once per period, as `period.carry` names
   * it ({@link MessageQuotaPeriodCarry}) — and only while the period has no rows yet:
   * - `previous_period`: the slots of the **previous period** — the one in force just before the
   *   anchor change: of the organization's stored periods that start before it, the one counted
   *   into last (its latest `updated_at`, the latest start on a tie) — unless a full period has
   *   passed since that previous period started (its start + 1 month, the month end clamped as
   *   `addMonths` does, is on or before the new start); then it starts at 0. Not the latest START:
   *   paid from Nov 5, cancelled at once on Nov 10 (back on the Free window of Oct 20, its sends
   *   Nov 10–15), re-subscribed on Nov 15 — the new period takes the Free window's count, never the
   *   cancelled subscription's paid one.
   * - `calendar_month`: the slots of the calendar-month row of the month the period starts in (its
   *   1st, before the start), and only while the organization has no period row off the 1st yet —
   *   the switch-on cutover, once per organization.
   * - `none`: nothing.
   *
   * @remarks
   * - **Algorithm:** nothing for `none`; else one guarded `INSERT … SELECT … ON CONFLICT DO
   *   NOTHING`. The previous period is read from the stored rows, never from the subscription
   *   (Stripe overwrites its anchor): a calendar month's row (the cutover, D8), a trial's period
   *   (BP3) or a signup-day period (D24) — the one last written (every add, give-back and carry
   *   sets `updated_at`, never backwards), so a period the organization moved back to after a
   *   cancel wins over a later-starting one it left. A plain roll-forward never carries: the next window of the
   *   same anchor starts on or after the previous start + 1 month (31st → 28th → 31st included). The
   *   calendar carry stops for good once any period row off the 1st exists (a quota period has
   *   started counting), so a later window never takes a calendar row written before the switch.
   *   Which carry a period gets is the caller's choice (billing's period kind), never this
   *   repository's.
   * - **Failure modes:** none of its own.
   * - **Side effects:** copies the chosen rows' slots under the new start; the source rows stay, so
   *   a give-back to a claim made there still lands in the claim's period (D42) — after a carry it
   *   no longer lowers the new period's copy.
   * - **Notes:** safe to run on every read and add, and a no-op once the period has any row; two
   *   concurrent carries insert the same slot keys, so the second waits on the first and does nothing.
   */
  async carryPreviousPeriodInto({
    organizationId,
    period,
  }: {
    organizationId: number;
    period: MessageQuotaPeriodKey;
  }): Promise<void> {
    if (period.carry === 'none') return;
    const periodHasNoRows = sql`NOT EXISTS (
          SELECT 1 FROM ${message_month_counts} AS current_period
          WHERE current_period.organization_id = ${organizationId}
            AND current_period.period_start = ${period.startDate}::date)`;
    const source =
      period.carry === 'calendar_month'
        ? sql`source.period_start = date_trunc('month', ${period.startDate}::date)::date
        AND source.period_start < ${period.startDate}::date
        AND NOT EXISTS (
          SELECT 1 FROM ${message_month_counts} AS counted_period
          WHERE counted_period.organization_id = ${organizationId}
            AND counted_period.period_start <> date_trunc('month', counted_period.period_start)::date)`
        : sql`source.period_start = (
          ${latestCountedPeriodBefore({ organizationId, startDate: period.startDate })})
        AND (source.period_start + interval '1 month')::date > ${period.startDate}::date`;
    await this.db().execute(sql`
      INSERT INTO ${message_month_counts} (organization_id, period_start, slot, count, updated_at)
      SELECT source.organization_id, ${period.startDate}::date, source.slot, source.count, now()
      FROM ${message_month_counts} AS source
      WHERE source.organization_id = ${organizationId}
        AND ${source}
        AND ${periodHasNoRows}
      ON CONFLICT DO NOTHING`);
  }

  /**
   * Takes the organization's recount until this transaction ends; `false` when another worker holds
   * it. The send's claim never takes this lock.
   */
  async tryLockRecount(organizationId: number): Promise<boolean> {
    const [row] = rowsOf<{ is_locked: boolean }>(
      await this.db().execute(sql`
        SELECT pg_try_advisory_xact_lock(
          ${MESSAGE_MONTH_RECOUNT_ADVISORY_LOCK_NAMESPACE}::integer, ${organizationId}::integer
        ) AS is_locked`),
    );
    return row?.is_locked === true;
  }

  /** Whether the organization's current month was already recounted for this way of counting. */
  async isRecounted({
    organizationId,
    mode,
  }: {
    organizationId: number;
    mode: MessageMonthCountMode;
  }): Promise<boolean> {
    const rows = await this.db()
      .select({ slot: message_month_counts.slot })
      .from(message_month_counts)
      .where(
        and(
          eq(message_month_counts.organization_id, organizationId),
          eq(message_month_counts.recounted_as, mode),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Adds to the current count the DMs really sent that it misses (bug R4 #10), slot by slot; answers
   * how many it added. A slot is never lowered.
   *
   * @remarks
   * - **Algorithm:** one statement. Its snapshot reads the DMs and the slots together, so each claim
   *   is seen whole (its message `sending` and its add) or not at all, and the difference is **added**
   *   (`count + excluded.count`) — a claim or a give-back that commits meanwhile is neither lost nor
   *   counted twice, and no slot is locked while the DMs are read.
   * - **A DM really sent:** a message counted as a DM that is `sent`, `unknown` (Meta may have
   *   delivered it) or `sending` — the statuses the daily check compares
   *   (`InstagramSendingRepairRepository.listMonthChecks`); a message put back, cancelled, skipped,
   *   expired or failed is not. Beside it the conversation's copy, one per DM sent: it holds the
   *   earlier sends of a question asked again (the message row keeps only the newest) and the DMs
   *   whose message row went with its week part (30 days after the week). An erased contact's DMs are
   *   in the message rows only.
   * - **Since when:** the calendar month's start in the organization's time zone, or the quota
   *   period's exact start — from the start of the period it carried in, when it carried one
   *   ({@link recountStart}).
   * - **Failure modes:** none of its own. History already deleted is not found, so the count is only
   *   ever raised.
   * - **Side effects:** the raised slots.
   */
  async addMissingToMonth({
    organizationId,
    period,
  }: {
    organizationId: number;
    period?: MessageMonthRecountPeriod | undefined;
  }): Promise<number> {
    if (period !== undefined) await this.carryPreviousPeriodInto({ organizationId, period });
    const periodStart =
      period === undefined
        ? organizationMonthStart(organizationId)
        : sql`${period.startDate}::date`;
    const added = rowsOf<{ added: number }>(
      await this.db().execute(sql`
        WITH bounds AS MATERIALIZED (
          SELECT ${periodStart} AS period_start,
                 ${this.recountStart({ organizationId, period })} AS counted_from
        ),
        messages AS (
          SELECT m.id, m.channel_account_id, m.status
          FROM app.instagram_outgoing_messages m
          WHERE m.organization_id = ${organizationId}
            AND m.is_counted_as_direct_message
            AND m.status IN ('sent', 'unknown', 'sending')
            AND coalesce(m.sent_at, m.sending_at, m.updated_at) >= (SELECT counted_from FROM bounds)
        ),
        copies AS (
          SELECT c.instagram_outgoing_message_id AS id, c.channel_account_id, count(*)::int AS sends
          FROM app.instagram_conversation_messages c
          WHERE c.organization_id = ${organizationId}
            AND c.sender_type IN ('automation', 'broadcast')
            AND c.instagram_outgoing_message_id IS NOT NULL
            AND c.sent_at >= (SELECT counted_from FROM bounds)
          GROUP BY c.instagram_outgoing_message_id, c.channel_account_id
        ),
        really_sent AS (
          -- A sent message has its own copy (unless erased); one unknown or on its way has none yet.
          SELECT (coalesce(m.channel_account_id, c.channel_account_id)
                   % ${sql.raw(String(MESSAGE_MONTH_COUNT_SLOTS))})::smallint AS slot,
                 sum(CASE
                   WHEN m.id IS NULL THEN c.sends
                   WHEN m.status = 'sent' THEN greatest(coalesce(c.sends, 0), 1)
                   ELSE coalesce(c.sends, 0) + 1
                 END)::int AS sends
          FROM messages m
          FULL JOIN copies c ON c.id = m.id
          GROUP BY 1
        ),
        missing AS (
          SELECT r.slot, r.sends - coalesce(k.count, 0) AS count
          FROM really_sent r
          LEFT JOIN app.message_month_counts k
            ON k.organization_id = ${organizationId}
           AND k.period_start = (SELECT period_start FROM bounds)
           AND k.slot = r.slot
          WHERE r.sends > coalesce(k.count, 0)
        ),
        raised AS (
          INSERT INTO app.message_month_counts AS k (organization_id, period_start, slot, count)
          SELECT ${organizationId}::bigint, (SELECT period_start FROM bounds), missing.slot, missing.count
          FROM missing
          ORDER BY missing.slot
          ON CONFLICT (organization_id, period_start, slot) DO UPDATE
            SET count = k.count + excluded.count, updated_at = greatest(k.updated_at, now())
          RETURNING 1
        )
        SELECT coalesce(sum(missing.count), 0)::int AS added FROM missing`),
    );
    return Number(added[0]?.added ?? 0);
  }

  /**
   * The moment the recounted number begins: the calendar month's 1st at midnight in the organization's
   * time zone, or the quota period's exact start — else the start of the stored period whose count it
   * carried in, by the rule of {@link carryPreviousPeriodInto} read as if this period had no rows yet.
   * One exception: right after a period of the same length ended at this start (a plain roll-forward)
   * a calendar month's row is no source — it holds only what the previous release's worker counted
   * into the wrong row (bug R4 #10).
   */
  private recountStart({
    organizationId,
    period,
  }: {
    organizationId: number;
    period: MessageMonthRecountPeriod | undefined;
  }) {
    if (period === undefined) {
      return sql`(SELECT date_trunc('month', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone
        FROM tenancy.organizations o WHERE o.id = ${organizationId})`;
    }
    const startsAt = sql`${period.startsAt.toISOString()}::timestamptz`;
    if (period.carry === 'none') return startsAt;
    const startDate = sql`${period.startDate}::date`;
    const earlierOffTheFirst = sql`SELECT 1 FROM app.message_month_counts AS earlier_period
          WHERE earlier_period.organization_id = ${organizationId}
            AND earlier_period.period_start < ${startDate}
            AND earlier_period.period_start <> date_trunc('month', earlier_period.period_start)::date`;
    const source =
      period.carry === 'calendar_month'
        ? sql`SELECT DISTINCT source.period_start FROM app.message_month_counts AS source
          WHERE source.organization_id = ${organizationId}
            AND source.period_start = date_trunc('month', ${startDate})::date
            AND source.period_start < ${startDate}
            AND NOT EXISTS (${earlierOffTheFirst})`
        : sql`SELECT latest.period_start FROM (
            ${latestCountedPeriodBefore({ organizationId, startDate: period.startDate })}
          ) AS latest
          WHERE (latest.period_start + interval '1 month')::date > ${startDate}
            AND NOT (
              latest.period_start = date_trunc('month', latest.period_start)::date
              -- A 31st anchor's window ends up to 3 days before the next one starts.
              AND EXISTS (${earlierOffTheFirst}
                AND (earlier_period.period_start + interval '1 month')::date
                  BETWEEN ${startDate} - 3 AND ${startDate}))`;
    return sql`coalesce((
      SELECT carried.period_start::timestamp AT TIME ZONE (
        CASE WHEN carried.period_start = date_trunc('month', carried.period_start)::date
          THEN o.timezone ELSE 'UTC' END)
      FROM (${source}) AS carried, tenancy.organizations o
      WHERE o.id = ${organizationId}), ${startsAt})`;
  }

  /**
   * Records that the organization's current month was recounted for `mode`: on its newest row, taken
   * off any other. An organization with no row has sent no DM and is never due.
   */
  async markRecounted({
    organizationId,
    mode,
  }: {
    organizationId: number;
    mode: MessageMonthCountMode;
  }): Promise<void> {
    await this.db().execute(sql`
      UPDATE app.message_month_counts AS k
      SET recounted_as = CASE WHEN (k.period_start, k.slot) = (newest.period_start, newest.slot)
        THEN ${mode}::varchar END
      FROM (
        SELECT n.period_start, n.slot FROM app.message_month_counts AS n
        WHERE n.organization_id = ${organizationId}
        ORDER BY n.period_start DESC, n.slot
        LIMIT 1
      ) AS newest
      WHERE k.organization_id = ${organizationId}
        AND ((k.period_start, k.slot) = (newest.period_start, newest.slot)
          OR k.recounted_as IS NOT NULL)`);
  }

  /** Adds `count` messages to the current count's slot of the channel account (the send's claim, SN3). */
  async addToMonth({
    organizationId,
    channelAccountId,
    count,
    period,
  }: {
    organizationId: number;
    channelAccountId: number;
    count: number;
    period?: MessageQuotaPeriodKey | undefined;
  }): Promise<void> {
    if (period !== undefined) await this.carryPreviousPeriodInto({ organizationId, period });
    await this.db()
      .insert(message_month_counts)
      .values({
        organization_id: organizationId,
        period_start:
          period === undefined
            ? sql`${organizationMonthStart(organizationId)}`
            : sql`${period.startDate}::date`,
        slot: channelAccountId % MESSAGE_MONTH_COUNT_SLOTS,
        count,
      })
      .onConflictDoUpdate({
        target: [
          message_month_counts.organization_id,
          message_month_counts.period_start,
          message_month_counts.slot,
        ],
        set: {
          count: sql`${message_month_counts.count} + excluded.count`,
          updated_at: sql`greatest(${message_month_counts.updated_at}, now())`,
        },
      });
  }

  /**
   * Gives `count` messages back to the channel account's slot (SN4: a claimed DM went back to
   * `waiting`), never below zero — in `period` when given, the period the claim counted in
   * (fix-dm-engine-hardening D42), else the current calendar month.
   */
  async subtractFromMonth({
    organizationId,
    channelAccountId,
    count,
    period,
  }: {
    organizationId: number;
    channelAccountId: number;
    count: number;
    period?: MessageQuotaPeriodKey | undefined;
  }): Promise<void> {
    await this.db()
      .update(message_month_counts)
      .set({
        count: sql`greatest(${message_month_counts.count} - ${count}, 0)`,
        updated_at: sql`greatest(${message_month_counts.updated_at}, now())`,
      })
      .where(
        and(
          eq(message_month_counts.organization_id, organizationId),
          eq(
            message_month_counts.period_start,
            period === undefined
              ? sql`${organizationMonthStart(organizationId)}`
              : sql`${period.startDate}::date`,
          ),
          eq(message_month_counts.slot, channelAccountId % MESSAGE_MONTH_COUNT_SLOTS),
        ),
      );
  }

  /**
   * The month counts' clean-up (WC-54): deletes the months that began before `cutoff` (13 months
   * back), at most `maxBatches` batches of {@link DEFAULT_BATCH_DELETE_ROW_COUNT} rows in this
   * unit of work (`idx_message_month_counts_month`). The table has no single id (its key is
   * organization, month and slot), so each batch deletes by `ctid` from a capped pick. Needs the
   * retention context ({@link createRetentionMessageMonthCountRepository}).
   */
  async deleteMonthsBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    let deletedCount = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const result = await this.db().execute(sql`
        DELETE FROM app.message_month_counts
        WHERE ctid IN (
          SELECT ctid FROM app.message_month_counts
          WHERE period_start < ${cutoff.toISOString()}::timestamptz::date
          LIMIT ${DEFAULT_BATCH_DELETE_ROW_COUNT}
        )`);
      const deleted = result.rowCount ?? 0;
      deletedCount += deleted;
      if (deleted < DEFAULT_BATCH_DELETE_ROW_COUNT) {
        return { deletedCount, blockedCount: 0, hasMore: false };
      }
    }
    return { deletedCount, blockedCount: 0, hasMore: true };
  }

  /** Seconds the oldest month that began before `cutoff` is past it — the clean-up's gauge (P92). */
  async readMonthsOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: message_month_counts,
      column: message_month_counts.period_start,
      cutoff,
      whereCondition: sql`${message_month_counts.period_start} < ${cutoff.toISOString()}::timestamptz::date`,
    });
  }
}

/**
 * {@link MessageMonthCountRepository} bound to a retention handle (`runGlobalRetentionWorkerJob`) — the month
 * counts' 13-month clean-up (WC-54), which only reads and deletes (the policy's sweep arm is in
 * `USING`).
 *
 * @remarks
 * Asserts the worker context kind, as the other retention repositories do.
 */
export function createRetentionMessageMonthCountRepository(
  databaseHandle: WorkerDatabaseHandle,
): MessageMonthCountRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new MessageMonthCountRepository(databaseHandle);
}
