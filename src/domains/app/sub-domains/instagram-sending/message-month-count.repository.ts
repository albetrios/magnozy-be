import { type SQL, and, eq, isNotNull, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  exchangeLocalDatabaseConfig,
  resolveRepositoryDatabaseHandle,
  setLocalDatabaseConfig,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type BatchDeleteResult,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { sqlArrayParameter } from '@/infrastructure/database/utils/sql-array.util.js';
import { DEFAULT_BATCH_DELETE_ROW_COUNT } from '@/shared/constants/limits.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { message_month_counts } from './message-month-count.schema.js';
import {
  INSTAGRAM_REFUSED_RESULT_GROUPS,
  MESSAGE_MONTH_COUNT_SLOTS,
  MESSAGE_MONTH_OPENED_STATEMENT_TIMEOUT,
  MESSAGE_MONTH_OPEN_LOCK_TIMEOUT,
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

/** A stretch of time the recount reads; a date starts at midnight in the organization's time zone. */
export type MessageMonthRecountRange = ({ fromAt: Date } | { fromDate: string }) & {
  /** Exclusive; `null` = until now. */
  toAt: Date | null;
};

/** What {@link MessageMonthCountRepository.readRecount} found. */
export interface MessageMonthRecountRead {
  /** By range: slot → DMs really sent. */
  sends: Map<number, number>[];
  /** By range: slot → DMs on record as refused though their claim stayed counted. */
  refused: Map<number, number>[];
  /** By stored `period_start`: slot → count. */
  stored: Map<string, Map<number, number>>;
}

/**
 * The 1st of the month `moment` is in (now, unless given) in the organization's time zone, as a `date`
 * (`tenancy.organizations.timezone`).
 */
function organizationMonthStart(organizationId: number, moment: SQL = sql`now()`) {
  return sql`(SELECT date_trunc('month', ${moment} AT TIME ZONE ${organizations.timezone})::date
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

/** When a DM's claim began — its newest attempt (`claims`) begun by `moment` — else `moment`. */
function claimTimeOf(moment: SQL): SQL {
  return sql`coalesce(max(claims.started_at) FILTER (WHERE claims.started_at <= ${moment}), ${moment})`;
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
 *   {@link MessageMonthCountRepository.raiseMonth}) raises the slots that miss DMs and takes out those
 *   on record as refused ({@link MessageMonthCountRepository.lowerMonth}).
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

  /** The way of counting the organization's month was last recounted for; `null` = never recounted. */
  async readRecountedAs(organizationId: number): Promise<string | null> {
    const [row] = await this.db()
      .select({ recountedAs: message_month_counts.recounted_as })
      .from(message_month_counts)
      .where(
        and(
          eq(message_month_counts.organization_id, organizationId),
          isNotNull(message_month_counts.recounted_as),
        ),
      )
      .limit(1);
    return row?.recountedAs ?? null;
  }

  /**
   * What the recount decides from (bug R4 #10), as one snapshot: the DMs really sent and the DMs
   * refused though counted in each range, by slot, and every count row of the organization.
   *
   * @remarks
   * - **Algorithm:** one statement, so each claim is seen whole (its message `sending` and its add) or
   *   not at all: the difference between the two is exact, and adding it later
   *   ({@link raiseMonth}) neither loses nor doubles a claim that commits meanwhile. The read locks no
   *   slot; only the rows {@link openPeriod} just made in the same unit make a claim wait meanwhile.
   * - **A DM really sent:** a message counted as a DM that is `sent`, `unknown` (Meta may have
   *   delivered it) or `sending` — the statuses the daily check compares
   *   (`InstagramSendingRepairRepository.listMonthChecks`); a message put back, cancelled, skipped,
   *   expired or failed is not. Beside it the conversation's copy, one per DM sent: it holds the
   *   earlier sends of a question asked again (the message row keeps only the newest) and the DMs
   *   whose message row went with its week part (30 days after the week). An erased contact's DMs are
   *   in the message rows only.
   * - **A DM refused though counted:** a claim of a message counted as a DM, begun in the range, that
   *   Meta refused for good and whose attempt is not marked `is_month_count_returned`: the release
   *   before gave no such count back, and wrote no mark. One for each claim, whatever became of the
   *   message since (the owner's retry sent it). Refused for good: {@link INSTAGRAM_REFUSED_RESULT_GROUPS};
   *   a `try_later` that failed the message (`tries_used_up`: its newest claim, or its newest before the
   *   owner's retry); an `already_sent_first` that ended `duplicate`. Any other claim's count went back
   *   even then. Attempts are kept 8 days, so an older refusal is not on record.
   * - **When it counts:** at its claim, as the live count does: a DM claimed just before a month's end
   *   and sent just after it is the old month's. The claim is the message's newest send attempt begun
   *   by the time it was sent; attempts are kept 8 days, an older DM is dated by when it was sent.
   * - **Failure modes:** a very large organization's read is cancelled at the unit's
   *   `statement_timeout` (`57014`). History already deleted is not found.
   * - **Side effects:** none.
   */
  async readRecount({
    organizationId,
    ranges,
    isRefusedRead,
  }: {
    organizationId: number;
    ranges: readonly MessageMonthRecountRange[];
    /** Whether the DMs refused though counted are read; else none is answered. */
    isRefusedRead: boolean;
  }): Promise<MessageMonthRecountRead> {
    const rows = rowsOf<{
      kind: 'sent' | 'refused' | 'stored';
      range_index: number | null;
      period_start: string | null;
      slot: number;
      count: number;
    }>(
      await this.db().execute(sql`
        WITH ranges AS MATERIALIZED (
          SELECT given.range_index::int AS range_index,
                 coalesce(given.from_at, given.from_date::timestamp AT TIME ZONE o.timezone) AS from_at,
                 coalesce(given.to_at, 'infinity') AS to_at
          FROM jsonb_to_recordset(${JSON.stringify(
            ranges.map((range, index) => ({
              range_index: index,
              from_at: 'fromAt' in range ? range.fromAt.toISOString() : null,
              from_date: 'fromDate' in range ? range.fromDate : null,
              to_at: range.toAt?.toISOString() ?? null,
            })),
          )}::jsonb) AS given (range_index int, from_at timestamptz, from_date date, to_at timestamptz),
            tenancy.organizations o
          WHERE o.id = ${organizationId}
        ),
        claims AS MATERIALIZED (
          SELECT a.instagram_message_id AS id, a.started_at, a.result_group, a.is_month_count_returned
          FROM app.instagram_send_attempts a
          WHERE a.organization_id = ${organizationId}
        ),
        dated_messages AS (
          SELECT m.id, m.channel_account_id, m.status, ${claimTimeOf(sql`m.moment`)} AS counted_at
          FROM (
            SELECT id, channel_account_id, status, coalesce(sent_at, sending_at, updated_at) AS moment
            FROM app.instagram_outgoing_messages
            WHERE organization_id = ${organizationId}
              AND is_counted_as_direct_message
              AND status IN ('sent', 'unknown', 'sending')
              AND coalesce(sent_at, sending_at, updated_at) >= (SELECT min(from_at) FROM ranges)
          ) m
          LEFT JOIN claims ON claims.id = m.id
          GROUP BY m.id, m.channel_account_id, m.status, m.moment
        ),
        messages AS (
          SELECT r.range_index, m.id, m.channel_account_id, m.status
          FROM dated_messages m
          JOIN ranges r ON m.counted_at >= r.from_at AND m.counted_at < r.to_at
        ),
        dated_copies AS (
          SELECT c.instagram_outgoing_message_id AS id, c.channel_account_id,
                 ${claimTimeOf(sql`c.sent_at`)} AS counted_at
          FROM app.instagram_conversation_messages c
          LEFT JOIN claims ON claims.id = c.instagram_outgoing_message_id
          WHERE c.organization_id = ${organizationId}
            AND c.sender_type IN ('automation', 'broadcast')
            AND c.instagram_outgoing_message_id IS NOT NULL
            AND c.sent_at >= (SELECT min(from_at) FROM ranges)
          GROUP BY c.id, c.sent_at, c.instagram_outgoing_message_id, c.channel_account_id
        ),
        copies AS (
          SELECT r.range_index, c.id, c.channel_account_id, count(*)::int AS sends
          FROM dated_copies c
          JOIN ranges r ON c.counted_at >= r.from_at AND c.counted_at < r.to_at
          GROUP BY r.range_index, c.id, c.channel_account_id
        ),
        ordered_claims AS (
          SELECT claims.*, lead(started_at) OVER (PARTITION BY id ORDER BY started_at) AS next_started_at
          FROM claims
          WHERE ${isRefusedRead}::boolean
        ),
        refused AS (
          SELECT r.range_index, m.channel_account_id
          FROM ordered_claims c
          JOIN ranges r ON c.started_at >= r.from_at AND c.started_at < r.to_at
          JOIN app.instagram_outgoing_messages m ON m.id = c.id
          WHERE NOT c.is_month_count_returned
            AND m.organization_id = ${organizationId}
            AND m.is_counted_as_direct_message
            AND m.updated_at >= (SELECT min(from_at) FROM ranges)
            AND (
              c.result_group = ANY(${sqlArrayParameter({
                type: 'text',
                values: INSTAGRAM_REFUSED_RESULT_GROUPS,
              })})
              OR (c.result_group = 'try_later' AND (
                (c.next_started_at IS NULL AND m.status = 'failed' AND m.reason = 'tries_used_up')
                -- Only a failed message is retried by the owner: the claim before the press failed it.
                OR (c.started_at < m.owner_retry_at
                  AND coalesce(c.next_started_at, 'infinity') >= m.owner_retry_at)))
              OR (c.result_group = 'already_sent_first' AND c.next_started_at IS NULL
                AND m.status = 'skipped' AND m.reason = 'duplicate'))
        )
        -- A sent message has its own copy (unless erased); one unknown or on its way has none yet.
        SELECT 'sent' AS kind, coalesce(m.range_index, c.range_index) AS range_index,
               NULL::text AS period_start,
               (coalesce(m.channel_account_id, c.channel_account_id)
                 % ${sql.raw(String(MESSAGE_MONTH_COUNT_SLOTS))})::int AS slot,
               sum(CASE
                 WHEN m.id IS NULL THEN c.sends
                 WHEN m.status = 'sent' THEN greatest(coalesce(c.sends, 0), 1)
                 ELSE coalesce(c.sends, 0) + 1
               END)::int AS count
        FROM messages m
        FULL JOIN copies c ON c.id = m.id AND c.range_index = m.range_index
        GROUP BY 2, 4
        UNION ALL
        SELECT 'refused', range_index, NULL,
               (channel_account_id % ${sql.raw(String(MESSAGE_MONTH_COUNT_SLOTS))})::int, count(*)::int
        FROM refused
        GROUP BY 2, 4
        UNION ALL
        SELECT 'stored', NULL, k.period_start::text, k.slot, k.count
        FROM app.message_month_counts k
        WHERE k.organization_id = ${organizationId}`),
    );
    const read: MessageMonthRecountRead = {
      sends: ranges.map(() => new Map<number, number>()),
      refused: ranges.map(() => new Map<number, number>()),
      stored: new Map(),
    };
    for (const row of rows) {
      if (row.range_index !== null) {
        const byRange = row.kind === 'refused' ? read.refused : read.sends;
        byRange[row.range_index]?.set(Number(row.slot), Number(row.count));
      } else if (row.period_start !== null) {
        const slots = read.stored.get(row.period_start) ?? new Map<number, number>();
        read.stored.set(row.period_start, slots.set(Number(row.slot), Number(row.count)));
      }
    }
    return read;
  }

  /**
   * Gives a period that has no row yet its {@link MESSAGE_MONTH_COUNT_SLOTS} rows at 0, before the
   * recount reads (bug R4 #10); answers whether it had none, so the recount brings in what it carries.
   *
   * @remarks
   * - **Algorithm:** a carry ({@link carryPreviousPeriodInto}) writes only into a period without rows
   *   and skips a slot that is there. So one under way commits first and is read, and one that comes
   *   later — or waits on these rows — finds every slot and writes nothing: exactly one side carries.
   * - **Failure modes:** a claim's carry under way can hold a later slot and then want an earlier one
   *   of these. The wait here is short ({@link MESSAGE_MONTH_OPEN_LOCK_TIMEOUT}), under both the
   *   claim's own and Postgres's deadlock check, so this side gives way (`55P03`) and the claim goes on.
   * - **Side effects:** the rows; the unit's `lock_timeout` is put back. A claim or a meter read of
   *   the period waits on the new rows until the unit ends, so from here on its statements get
   *   {@link MESSAGE_MONTH_OPENED_STATEMENT_TIMEOUT} only. An organization too large for that is
   *   recounted once a claim or a read made the period's rows: nothing is held then.
   */
  async openPeriod({
    organizationId,
    periodStart,
  }: {
    organizationId: number;
    periodStart: string;
  }): Promise<boolean> {
    const databaseHandle = this.db();
    const [stored] = await databaseHandle
      .select({ slot: message_month_counts.slot })
      .from(message_month_counts)
      .where(
        and(
          eq(message_month_counts.organization_id, organizationId),
          eq(message_month_counts.period_start, periodStart),
        ),
      )
      .limit(1);
    if (stored !== undefined) return false;
    const usualLockTimeout = await exchangeLocalDatabaseConfig({
      databaseHandle,
      key: 'lock_timeout',
      value: MESSAGE_MONTH_OPEN_LOCK_TIMEOUT,
    });
    const opened = await databaseHandle
      .insert(message_month_counts)
      .values(
        Array.from({ length: MESSAGE_MONTH_COUNT_SLOTS }, (_, slot) => ({
          organization_id: organizationId,
          period_start: periodStart,
          slot,
        })),
      )
      .onConflictDoNothing()
      .returning({ slot: message_month_counts.slot });
    await setLocalDatabaseConfig({
      databaseHandle,
      key: 'lock_timeout',
      value: usualLockTimeout ?? '0',
    });
    if (opened.length > 0) {
      await setLocalDatabaseConfig({
        databaseHandle,
        key: 'statement_timeout',
        value: MESSAGE_MONTH_OPENED_STATEMENT_TIMEOUT,
      });
    }
    return opened.length === MESSAGE_MONTH_COUNT_SLOTS;
  }

  /** The 1st of this month in the organization's time zone, `YYYY-MM-DD`. */
  async readMonthStart(organizationId: number): Promise<string> {
    const [row] = rowsOf<{ month_start: string }>(
      await this.db().execute(
        sql`SELECT ${organizationMonthStart(organizationId)}::text AS month_start`,
      ),
    );
    return row!.month_start;
  }

  /**
   * Adds the missing DMs to the slots of one period (bug R4 #10) — added to whatever each slot holds
   * by now, never written as a total.
   */
  async raiseMonth({
    organizationId,
    periodStart,
    missing,
  }: {
    organizationId: number;
    periodStart: string;
    /** Slot → DMs to add. */
    missing: ReadonlyMap<number, number>;
  }): Promise<void> {
    if (missing.size === 0) return;
    await this.db()
      .insert(message_month_counts)
      .values(
        // One order for every writer of several slots.
        [...missing]
          .sort(([first], [second]) => first - second)
          .map(([slot, count]) => ({
            organization_id: organizationId,
            period_start: periodStart,
            slot,
            count,
          })),
      )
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
   * Takes DMs on record as refused out of the slots of one period (bug R4 #10) — subtracted from
   * whatever each slot holds by now, never below zero.
   */
  async lowerMonth({
    organizationId,
    periodStart,
    refused,
  }: {
    organizationId: number;
    periodStart: string;
    /** Slot → DMs to take out. */
    refused: ReadonlyMap<number, number>;
  }): Promise<void> {
    // One order for every writer of several slots.
    for (const [slot, count] of [...refused].sort(([first], [second]) => first - second)) {
      await this.db()
        .update(message_month_counts)
        .set({
          count: sql`greatest(${message_month_counts.count} - ${count}, 0)`,
          updated_at: sql`greatest(${message_month_counts.updated_at}, now())`,
        })
        .where(
          and(
            eq(message_month_counts.organization_id, organizationId),
            eq(message_month_counts.period_start, periodStart),
            eq(message_month_counts.slot, slot),
          ),
        );
    }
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
   * Gives `count` messages back to the channel account's slot (a claimed DM was not sent: it went back
   * to `waiting`, SN4, or ended so for good, bug R4 #10), never below zero — in the period the claim
   * counted in: `period` when given (fix-dm-engine-hardening D42), else the calendar month of
   * `claimedAt`, which can be over by now.
   */
  async subtractFromMonth({
    organizationId,
    channelAccountId,
    count,
    claimedAt,
    period,
  }: {
    organizationId: number;
    channelAccountId: number;
    count: number;
    claimedAt: Date;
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
              ? organizationMonthStart(organizationId, sql`${claimedAt.toISOString()}::timestamptz`)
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
