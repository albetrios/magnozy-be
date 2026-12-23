import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  type BatchDeleteResult,
  deleteInBatchesByCondition,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { cursorTimestampSelection } from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage, resolveKeysetSort } from '@/shared/utils/http/list-query.util.js';
import { servedAutomationHealthStatusSql } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { channel_connections } from '@/domains/app/sub-domains/channel-connection/channel-connection.schema.js';
import {
  INSTAGRAM_MESSAGE_KEEP_DAYS,
  INSTAGRAM_MESSAGE_PERSON_REASONS,
  INSTAGRAM_OTHER_APP_ERRORS,
  INSTAGRAM_SEND_ATTEMPT_KEEP_DAYS,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import {
  type AutomationHealthStatus,
  HEALTH_DELIVERY_REASONS_MAX,
  type HealthProblemKind,
  type HealthProblemState,
  type HealthProblemSubject,
} from './health-problem.constants.js';
import { health_problems } from './health-problem.schema.js';

/** One `app.health_problems` row. */
export type HealthProblemRow = typeof health_problems.$inferSelect;

/** A row of route 3's or route 4's read, with the public ids the object shows. */
export type HealthProblemViewRow = HealthProblemRow & {
  automation_public_id: string | null;
  automation_name: string | null;
  channel_account_public_id: string | null;
  channel_connection_public_id: string | null;
  cursor_created_at: string;
};

/** One connection's recorded facts (HP3). */
export interface HealthConnectionFacts {
  id: number;
  status: string;
  scopes: string[];
  tokenExpiresAt: Date | null;
}

/** One Instagram account's recorded facts (HP3). */
export interface HealthAccountFacts {
  id: number;
  channelConnectionId: number | null;
  connectionStatus: string;
  /** The account's own permissions, or `null` when the connection's stand. */
  scopes: string[] | null;
  messagesWebhookMissingAt: Date | null;
  /** The missed-comment look's silence mark (feat-automation-health AH4). */
  webhooksSilentSince: Date | null;
  /**
   * When Instagram last said another app owns a conversation (feat-never-silent RG4) — `null` when
   * never, or when it is older than the kept send attempts (nothing left to tell a later send by).
   */
  routingOwnedElsewhereAt: Date | null;
  /** A send got through after {@link routingOwnedElsewhereAt} (the problem resolves). */
  isSentAfterRouting: boolean;
  /** The last hand-off notice's reason, if any. */
  lastHandoffReason: string | null;
}

/** One live automation's recorded facts of the window (HP3, HP4). */
export interface HealthAutomationFacts {
  id: number;
  name: string;
  channelAccountId: number;
  triggerType: string;
  healthStatus: AutomationHealthStatus | null;
  healthReason: string | null;
  healthSince: Date | null;
  lastDeliveredAt: Date | null;
  lastFailedAt: Date | null;
  /** Its automation messages that ended in the window. */
  settledCount: number;
  failedCount: number;
  sentCount: number;
  /**
   * Its runs of the stopped-delivery window that started after its last sent message and before the
   * grace — less those that wait for a planned time and those that ended because of the person or
   * her comment (#28).
   */
  runCount: number;
  /** Those of {@link runCount} that started in the 24-hour window. */
  recentRunCount: number;
  /** An automatic stop is on it (`stopped_reason`), which its own notice tells (#25). */
  isStopped: boolean;
  newestSentAt: Date | null;
  newestFailedAt: Date | null;
  /**
   * The post the automation's matching depends on — a `specific` target or a linked `next` post —
   * when it is stored and Meta said it no longer exists; `null` otherwise
   * (feat-instagram-collabs-and-media HL2).
   */
  targetInstagramMediaId: string | null;
  /** When that post first read as gone (`app.instagram_media.unavailable_at`, HL2). */
  targetUnavailableAt: Date | null;
}

/** Why messages did not go out: one reason and how many (#29). */
export interface HealthDeliveryReason {
  reason: string;
  count: number;
}

/** An unnotified open episode with its automation's public id, which its notice opens (#29). */
export type HealthProblemNoticeRow = HealthProblemRow & { automation_public_id: string | null };

/** The subject keys of one episode — the open-once key with its kind. */
export interface HealthProblemKey {
  kind: HealthProblemKind;
  automationId: number | null;
  channelAccountId: number | null;
  channelConnectionId: number | null;
}

/** The filters of route 3 (§ 2.8). */
export interface HealthProblemListFilter {
  state: HealthProblemState;
  subjects: HealthProblemSubject[];
  kinds: HealthProblemKind[];
  automationId?: number | undefined;
  channelAccountId?: number | undefined;
}

/** The rows an `execute` answered, whatever the driver's shape. */
function rowsOf<TRow>(result: unknown): TRow[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as TRow[];
}

/** A timestamp column as the driver may answer it. */
type TimestampValue = string | Date | null;

/** A nullable timestamp column read back as a `Date`. */
function dateOrNull(value: TimestampValue): Date | null {
  return value === null ? null : new Date(value);
}

/** The reasons that are about the person or her comment, as an SQL list. */
const PERSON_REASONS_SQL = sql.raw(
  INSTAGRAM_MESSAGE_PERSON_REASONS.map((reason) => `'${reason}'`).join(', '),
);

/** Whether Instagram refused the message `message` because another app owns the chat. */
function isRefusedForOtherAppSql(message: string): SQL {
  const alias = sql.raw(message);
  const errors = INSTAGRAM_OTHER_APP_ERRORS.map(
    ({ code, subcode }) =>
      sql`(${alias}.error_code = ${code} AND ${alias}.error_subcode = ${subcode})`,
  );
  const anyError = sql.join(errors, sql` OR `);
  return sql`((${anyError}) IS TRUE)`;
}

/**
 * Whether the message `message` was held back because of the person or her comment (#28). Another
 * app owning the chat is stored as `person_error` too, but stops everyone, so it is not about her.
 */
function isAboutPersonSql(message: string): SQL {
  const alias = sql.raw(message);
  return sql`((${alias}.reason IN (${PERSON_REASONS_SQL})) IS TRUE AND NOT ${isRefusedForOtherAppSql(message)})`;
}

/**
 * Whether the message `message` was refused for its text before the automation `a` was last saved
 * (#25): the owner has been at it since, so an old refusal no longer speaks for it. Any save counts
 * — a rename and a resume too — because the automation keeps no time of its last text change.
 */
function isRefusedTextBeforeLastSaveSql(message: string): SQL {
  const alias = sql.raw(message);
  return sql`(${alias}.status = 'failed' AND ${alias}.reason = 'bad_text' AND ${alias}.updated_at < a.updated_at)`;
}

/** The public-id columns every view row carries. */
const VIEW_COLUMNS = {
  automation_public_id: automations.public_id,
  automation_name: automations.name,
  channel_account_public_id: channel_accounts.public_id,
  channel_connection_public_id: channel_connections.public_id,
};

/**
 * Drizzle access to `app.health_problems` and the facts the health evaluation reads
 * (feat-automation-health routes-final § 2, HP3–HP6, HP11).
 *
 * @remarks
 * - **Algorithm:** the evaluation reads its facts in three statements (connections, accounts, live
 *   automations with their window's messages and runs); an episode opens once per subject and kind
 *   (`ON CONFLICT DO NOTHING` on the open-once index), is refreshed or resolved by id.
 * - **Failure modes:** none of its own; database errors propagate.
 * - **Side effects:** the evaluation's writes; the automation's health fields never touch
 *   `updated_at` (HP5).
 * - **Notes:** every statement names `organization_id`; RLS holds it to the scope's organization.
 */
export class HealthProblemRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The organization's connections not revoked, with their token's end (HP3). */
  async readConnectionFacts(organizationId: number): Promise<HealthConnectionFacts[]> {
    const result = await this.db().execute(sql`
      SELECT c.id, c.status, c.scopes,
             (SELECT t.expires_at FROM app.channel_connection_tokens t
              WHERE t.organization_id = c.organization_id AND t.channel_connection_id = c.id
              LIMIT 1) AS token_expires_at
      FROM app.channel_connections c
      WHERE c.organization_id = ${organizationId} AND c.status <> 'revoked'
      ORDER BY c.id
    `);
    return rowsOf<{
      id: number;
      status: string;
      scopes: string[] | null;
      token_expires_at: TimestampValue;
    }>(result).map((row) => ({
      id: Number(row.id),
      status: row.status,
      scopes: row.scopes ?? [],
      tokenExpiresAt: dateOrNull(row.token_expires_at),
    }));
  }

  /** The organization's Instagram accounts not revoked, with their recorded marks (HP3). */
  async readAccountFacts(organizationId: number): Promise<HealthAccountFacts[]> {
    const result = await this.db().execute(sql`
      SELECT ca.id, ca.channel_connection_id, ca.connection_status, ca.scopes,
             ia.messages_webhook_missing_at, ia.webhooks_silent_since,
             CASE WHEN ia.routing_owned_elsewhere_at > now() - make_interval(days => ${INSTAGRAM_SEND_ATTEMPT_KEEP_DAYS})
                  THEN ia.routing_owned_elsewhere_at END AS routing_owned_elsewhere_at,
             ia.last_handoff_reason,
             (ia.routing_owned_elsewhere_at IS NOT NULL AND EXISTS (
                SELECT 1 FROM app.instagram_send_attempts a
                WHERE a.organization_id = ca.organization_id AND a.channel_account_id = ca.id
                  AND a.started_at > ia.routing_owned_elsewhere_at AND a.result_group = 'sent'
             )) AS is_sent_after_routing
      FROM app.channel_accounts ca
      JOIN app.instagram_accounts ia
        ON ia.organization_id = ca.organization_id AND ia.channel_account_id = ca.id
      WHERE ca.organization_id = ${organizationId}
        AND ca.channel = 'instagram'
        AND ca.connection_status <> 'revoked'
      ORDER BY ca.id
    `);
    return rowsOf<{
      id: number;
      channel_connection_id: number | null;
      connection_status: string;
      scopes: string[] | null;
      messages_webhook_missing_at: TimestampValue;
      webhooks_silent_since: TimestampValue;
      routing_owned_elsewhere_at: TimestampValue;
      last_handoff_reason: string | null;
      is_sent_after_routing: boolean;
    }>(result).map((row) => ({
      id: Number(row.id),
      channelConnectionId:
        row.channel_connection_id === null ? null : Number(row.channel_connection_id),
      connectionStatus: row.connection_status,
      scopes: row.scopes,
      messagesWebhookMissingAt: dateOrNull(row.messages_webhook_missing_at),
      webhooksSilentSince: dateOrNull(row.webhooks_silent_since),
      routingOwnedElsewhereAt: dateOrNull(row.routing_owned_elsewhere_at),
      isSentAfterRouting: row.is_sent_after_routing === true,
      lastHandoffReason: row.last_handoff_reason,
    }));
  }

  /**
   * The organization's live automations with their window's numbers (HP4): the automation messages
   * that ended since `windowStart`, the newest sent and failed of the messages still kept, and the
   * runs started from `stoppedWindowStart` (or its last sent message, when later) to `runsBefore` (the
   * grace), those since `windowStart` apart — less those whose next message
   * waits on a planned future `not_before`, which are waiting, not stopped, and those that ended
   * because of the person or her comment (#28). A text refused before the last save counts nowhere
   * (#25).
   */
  async readAutomationFacts({
    organizationId,
    windowStart,
    stoppedWindowStart,
    runsBefore,
  }: {
    organizationId: number;
    windowStart: Date;
    stoppedWindowStart: Date;
    runsBefore: Date;
  }): Promise<HealthAutomationFacts[]> {
    const keep = sql.raw(`'${INSTAGRAM_MESSAGE_KEEP_DAYS} days'`);
    const since = windowStart.toISOString();
    const result = await this.db().execute(sql`
      SELECT a.id, a.name, a.channel_account_id, a.trigger_type, a.health_status, a.health_reason,
             a.health_since, a.last_delivered_at, a.last_failed_at,
             a.stopped_reason IS NOT NULL AS is_stopped,
             coalesce(m.settled_count, 0)::int AS settled_count,
             coalesce(m.failed_count, 0)::int AS failed_count,
             coalesce(m.sent_count, 0)::int AS sent_count,
             m.newest_sent_at, m.newest_failed_at,
             coalesce(r.run_count, 0)::int AS run_count,
             coalesce(r.recent_run_count, 0)::int AS recent_run_count,
             g.instagram_media_id AS target_instagram_media_id,
             g.unavailable_at AS target_unavailable_at
      FROM app.automations a
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE x.status IN ('sent', 'unknown', 'skipped', 'failed', 'expired')
                                  AND coalesce(x.sent_at, x.updated_at) >= ${since}::timestamptz
                                  AND ${isRefusedTextBeforeLastSaveSql('x')} IS NOT TRUE) AS settled_count,
               count(*) FILTER (WHERE x.status = 'failed' AND x.updated_at >= ${since}::timestamptz
                                  AND ${isRefusedTextBeforeLastSaveSql('x')} IS NOT TRUE) AS failed_count,
               count(*) FILTER (WHERE x.status = 'sent' AND x.sent_at >= ${since}::timestamptz) AS sent_count,
               max(x.sent_at) FILTER (WHERE x.status = 'sent') AS newest_sent_at,
               max(x.updated_at) FILTER (WHERE x.status = 'failed') AS newest_failed_at
        FROM app.instagram_outgoing_messages x
        WHERE x.organization_id = a.organization_id
          AND x.automation_id = a.id
          AND x.created_at >= now() - interval ${keep}
      ) m ON true
      LEFT JOIN LATERAL (
        SELECT count(*) AS run_count,
               count(*) FILTER (WHERE y.started_at >= ${since}::timestamptz) AS recent_run_count
        FROM app.automation_runs y
        WHERE y.organization_id = a.organization_id
          AND y.automation_id = a.id
          -- Since its last sent message (none of the kept ones: the whole window).
          AND y.started_at >= greatest(${stoppedWindowStart.toISOString()}::timestamptz, m.newest_sent_at)
          AND y.started_at < ${runsBefore.toISOString()}::timestamptz
          -- A run whose next message waits on a planned time (the 24-hour gap between opening DMs
          -- to one person, quiet hours, an owner retry) is not stopped: it sends at that time.
          AND NOT EXISTS (
            SELECT 1
            FROM app.instagram_outgoing_messages w
            WHERE w.organization_id = y.organization_id
              AND w.automation_run_id = y.id
              AND w.automation_run_started_at = y.started_at
              AND w.status = 'waiting'
              AND w.not_before > now()
          )
          -- #28, #25: a run held back because of the person or her comment, or refused for its text before
          -- the last save, says nothing about the automation — unless another message of it
          -- failed on its own account.
          AND NOT (
            EXISTS (
              SELECT 1
              FROM app.instagram_outgoing_messages p
              WHERE p.organization_id = y.organization_id
                AND p.automation_run_id = y.id
                AND p.automation_run_started_at = y.started_at
                AND ((p.status IN ('skipped', 'cancelled', 'expired') AND ${isAboutPersonSql('p')})
                  OR ${isRefusedTextBeforeLastSaveSql('p')})
            )
            AND NOT EXISTS (
              SELECT 1
              FROM app.instagram_outgoing_messages f
              WHERE f.organization_id = y.organization_id
                AND f.automation_run_id = y.id
                AND f.automation_run_started_at = y.started_at
                AND f.status = 'failed'
                AND ${isRefusedTextBeforeLastSaveSql('f')} IS NOT TRUE
            )
          )
      ) r ON true
      -- feat-instagram-collabs-and-media HL2: the targeted post's "gone" time — only for the scopes whose
      -- matching depends on that one post (a specific post, a linked next post); the partial index
      -- idx_instagram_media_unavailable holds only gone posts.
      LEFT JOIN app.instagram_media g
        ON g.organization_id = a.organization_id
       AND g.channel_account_id = a.channel_account_id
       AND g.instagram_media_id = a.target_instagram_media_id
       AND g.unavailable_at IS NOT NULL
       AND (a.target_scope = 'specific' OR (a.target_scope = 'next' AND a.next_post_status = 'linked'))
      WHERE a.organization_id = ${organizationId}
        AND a.status = 'live'
        AND a.deleted_at IS NULL
      ORDER BY a.id
    `);
    return rowsOf<{
      id: number;
      name: string;
      channel_account_id: number;
      trigger_type: string;
      health_status: AutomationHealthStatus | null;
      health_reason: string | null;
      health_since: TimestampValue;
      last_delivered_at: TimestampValue;
      last_failed_at: TimestampValue;
      settled_count: number;
      failed_count: number;
      sent_count: number;
      newest_sent_at: TimestampValue;
      newest_failed_at: TimestampValue;
      run_count: number;
      recent_run_count: number;
      is_stopped: boolean;
      target_instagram_media_id: string | null;
      target_unavailable_at: TimestampValue;
    }>(result).map((row) => ({
      id: Number(row.id),
      name: row.name,
      channelAccountId: Number(row.channel_account_id),
      triggerType: row.trigger_type,
      healthStatus: row.health_status,
      healthReason: row.health_reason,
      healthSince: dateOrNull(row.health_since),
      lastDeliveredAt: dateOrNull(row.last_delivered_at),
      lastFailedAt: dateOrNull(row.last_failed_at),
      settledCount: Number(row.settled_count),
      failedCount: Number(row.failed_count),
      sentCount: Number(row.sent_count),
      runCount: Number(row.run_count),
      recentRunCount: Number(row.recent_run_count),
      isStopped: row.is_stopped === true,
      newestSentAt: dateOrNull(row.newest_sent_at),
      newestFailedAt: dateOrNull(row.newest_failed_at),
      targetInstagramMediaId: row.target_instagram_media_id,
      targetUnavailableAt: dateOrNull(row.target_unavailable_at),
    }));
  }

  /**
   * Why one automation's messages did not go out since `since` (#29): the reasons about the sending
   * itself, most frequent first, at most {@link HEALTH_DELIVERY_REASONS_MAX}; an unclear send with
   * no reason reads as `no_answer`, a chat another app owns as `conversation_owned_elsewhere`.
   * Empty when nothing has ended yet. A text refused before the last save is left out, as in the
   * facts.
   */
  async readDeliveryReasons({
    organizationId,
    automationId,
    since,
  }: {
    organizationId: number;
    automationId: number;
    since: Date;
  }): Promise<HealthDeliveryReason[]> {
    const keep = sql.raw(`'${INSTAGRAM_MESSAGE_KEEP_DAYS} days'`);
    const result = await this.db().execute(sql`
      SELECT ended.reason, count(*)::int AS count
      FROM (
        SELECT CASE WHEN ${isRefusedForOtherAppSql('x')} THEN 'conversation_owned_elsewhere'
                    ELSE coalesce(x.reason, 'no_answer') END AS reason
        FROM app.instagram_outgoing_messages x
        JOIN app.automations a ON a.organization_id = x.organization_id AND a.id = x.automation_id
        WHERE x.organization_id = ${organizationId}
          AND x.automation_id = ${automationId}
          AND x.created_at >= now() - interval ${keep}
          AND x.updated_at >= ${since.toISOString()}::timestamptz
          AND x.status IN ('failed', 'skipped', 'expired', 'unknown')
          AND NOT ${isAboutPersonSql('x')}
          AND ${isRefusedTextBeforeLastSaveSql('x')} IS NOT TRUE
      ) ended
      GROUP BY ended.reason
      ORDER BY count(*) DESC, ended.reason
      LIMIT ${HEALTH_DELIVERY_REASONS_MAX}
    `);
    return rowsOf<{ reason: string; count: number }>(result).map((row) => ({
      reason: row.reason,
      count: Number(row.count),
    }));
  }

  /** The organization's open episodes. */
  async listOpen(organizationId: number): Promise<HealthProblemRow[]> {
    return this.db()
      .select()
      .from(health_problems)
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          isNull(health_problems.resolved_at),
        ),
      )
      .orderBy(health_problems.id);
  }

  /**
   * Opens one episode — `null` when one of the subject and kind is already open (the open-once
   * index).
   */
  async open({
    organizationId,
    publicId,
    subject,
    key,
    detail,
    isNotifiedByExistingNotice,
  }: {
    organizationId: number;
    publicId: string;
    subject: HealthProblemSubject;
    key: HealthProblemKey;
    detail: Record<string, unknown>;
    isNotifiedByExistingNotice: boolean;
  }): Promise<HealthProblemRow | null> {
    const rows = await this.db()
      .insert(health_problems)
      .values({
        public_id: publicId,
        organization_id: organizationId,
        subject,
        kind: key.kind,
        automation_id: key.automationId,
        channel_account_id: key.channelAccountId,
        channel_connection_id: key.channelConnectionId,
        detail,
        notified_by_existing_notice: isNotifiedByExistingNotice,
      })
      .onConflictDoNothing({
        target: [
          health_problems.organization_id,
          health_problems.kind,
          health_problems.automation_id,
          health_problems.channel_account_id,
          health_problems.channel_connection_id,
        ],
        where: sql`${health_problems.resolved_at} IS NULL`,
      })
      .returning();
    return rows[0] ?? null;
  }

  /** Refreshes an open episode: seen now, with its latest detail. */
  async refresh({
    organizationId,
    id,
    detail,
  }: {
    organizationId: number;
    id: number;
    detail: Record<string, unknown>;
  }): Promise<void> {
    await this.db()
      .update(health_problems)
      .set({
        last_seen_at: sql`greatest(${health_problems.opened_at}, now())`,
        detail,
        updated_at: sql`now()`,
      })
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          eq(health_problems.id, id),
          isNull(health_problems.resolved_at),
        ),
      );
  }

  /** Resolves open episodes by id (their cause is gone). */
  async resolve({ organizationId, ids }: { organizationId: number; ids: number[] }): Promise<void> {
    if (ids.length === 0) return;
    await this.db()
      .update(health_problems)
      .set({
        resolved_at: sql`greatest(${health_problems.opened_at}, now())`,
        updated_at: sql`now()`,
      })
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          inArray(health_problems.id, ids),
          isNull(health_problems.resolved_at),
        ),
      );
  }

  /** The open episodes no notice has told yet (HP6) — the alert step's work. */
  async listUnnotifiedOpen(organizationId: number): Promise<HealthProblemNoticeRow[]> {
    return this.db()
      .select({
        ...getTableColumns(health_problems),
        automation_public_id: automations.public_id,
      })
      .from(health_problems)
      .leftJoin(automations, AUTOMATION_JOIN)
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          isNull(health_problems.resolved_at),
          isNull(health_problems.notified_at),
          eq(health_problems.notified_by_existing_notice, false),
        ),
      )
      .orderBy(health_problems.id);
  }

  /** Stamps the alert of one episode (HP6). */
  async markNotified({
    organizationId,
    id,
  }: {
    organizationId: number;
    id: number;
  }): Promise<void> {
    await this.db()
      .update(health_problems)
      .set({ notified_at: sql`now()`, updated_at: sql`now()` })
      .where(and(eq(health_problems.organization_id, organizationId), eq(health_problems.id, id)));
  }

  /**
   * Writes a live automation's health fields when they changed (HP5) — never `updated_at`, so a
   * person's `expected_updated_at` save never meets a `409` the evaluation caused. `false` when
   * nothing changed (or it is no longer live).
   */
  async updateAutomationHealth({
    organizationId,
    automationId,
    health,
  }: {
    organizationId: number;
    automationId: number;
    health: {
      status: AutomationHealthStatus;
      reason: HealthProblemKind | null;
      since: Date;
      lastDeliveredAt: Date | null;
      lastFailedAt: Date | null;
    };
  }): Promise<boolean> {
    const rows = await this.db()
      .update(automations)
      .set({
        health_status: health.status,
        health_reason: health.reason,
        health_since: health.since,
        last_delivered_at: health.lastDeliveredAt,
        last_failed_at: health.lastFailedAt,
      })
      .where(
        and(
          eq(automations.organization_id, organizationId),
          eq(automations.id, automationId),
          eq(automations.status, 'live'),
          isNull(automations.deleted_at),
          sql`(${automations.health_status}, ${automations.health_reason}, ${automations.health_since},
               ${automations.last_delivered_at}, ${automations.last_failed_at})
              IS DISTINCT FROM (${health.status}::varchar, ${health.reason}::varchar,
               ${health.since.toISOString()}::timestamptz,
               ${health.lastDeliveredAt?.toISOString() ?? null}::timestamptz,
               ${health.lastFailedAt?.toISOString() ?? null}::timestamptz)`,
        ),
      )
      .returning({ id: automations.id });
    return rows.length > 0;
  }

  /** Route 3's page, newest first, with the public ids (§ 2.8). */
  async list({
    organizationId,
    filter,
    limit,
    after,
  }: {
    organizationId: number;
    filter: HealthProblemListFilter;
    limit: number;
    after: string | undefined;
  }) {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<HealthProblemViewRow>({
        columns: { created_at: { column: health_problems.opened_at, kind: 'created_at' } },
        idColumn: health_problems.id,
        defaultSort: 'created_at',
        sort: undefined,
        order: 'desc',
        filters: {
          state: filter.state,
          subject: filter.subjects.join(','),
          kind: filter.kinds.join(','),
          automation_id: filter.automationId,
          channel_account_id: filter.channelAccountId,
        },
        after,
      });
    const stateCondition = stateConditionOf(filter.state);
    const rows = (await this.db()
      .select({
        ...getTableColumns(health_problems),
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(health_problems.opened_at),
      })
      .from(health_problems)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(channel_accounts, ACCOUNT_JOIN)
      .leftJoin(channel_connections, CONNECTION_JOIN)
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          stateCondition,
          filter.subjects.length === 0
            ? undefined
            : inArray(health_problems.subject, filter.subjects),
          filter.kinds.length === 0 ? undefined : inArray(health_problems.kind, filter.kinds),
          filter.automationId === undefined
            ? undefined
            : eq(health_problems.automation_id, filter.automationId),
          filter.channelAccountId === undefined
            ? undefined
            : eq(health_problems.channel_account_id, filter.channelAccountId),
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(limit + 1)) as HealthProblemViewRow[];
    return finishKeysetPage({ rows, args: { limit, sortValueFor, filterFingerprint } });
  }

  /**
   * The open problems route 4 shows for one automation (§ 2.6): its own, its account's and its
   * account's connection's, newest first.
   */
  async listOpenForAutomation({
    organizationId,
    automationId,
    channelAccountId,
    channelConnectionId,
  }: {
    organizationId: number;
    automationId: number;
    channelAccountId: number;
    channelConnectionId: number | null;
  }): Promise<HealthProblemViewRow[]> {
    const rows = await this.db()
      .select({
        ...getTableColumns(health_problems),
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(health_problems.opened_at),
      })
      .from(health_problems)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(channel_accounts, ACCOUNT_JOIN)
      .leftJoin(channel_connections, CONNECTION_JOIN)
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          isNull(health_problems.resolved_at),
          or(
            eq(health_problems.automation_id, automationId),
            and(
              eq(health_problems.subject, 'instagram_account'),
              eq(health_problems.channel_account_id, channelAccountId),
            ),
            channelConnectionId === null
              ? undefined
              : eq(health_problems.channel_connection_id, channelConnectionId),
          ),
        ),
      )
      .orderBy(desc(health_problems.opened_at), desc(health_problems.id));
    return rows as HealthProblemViewRow[];
  }

  /**
   * The open problems route 7 shows for one Instagram account (feat-automation-health § 3.6): its
   * own, its automations' and its connection's, newest first.
   */
  async listOpenForAccount({
    organizationId,
    channelAccountId,
    channelConnectionId,
  }: {
    organizationId: number;
    channelAccountId: number;
    channelConnectionId: number | null;
  }): Promise<HealthProblemViewRow[]> {
    const rows = await this.db()
      .select({
        ...getTableColumns(health_problems),
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(health_problems.opened_at),
      })
      .from(health_problems)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(channel_accounts, ACCOUNT_JOIN)
      .leftJoin(channel_connections, CONNECTION_JOIN)
      .where(
        and(
          eq(health_problems.organization_id, organizationId),
          isNull(health_problems.resolved_at),
          or(
            eq(health_problems.channel_account_id, channelAccountId),
            channelConnectionId === null
              ? undefined
              : eq(health_problems.channel_connection_id, channelConnectionId),
          ),
        ),
      )
      .orderBy(desc(health_problems.opened_at), desc(health_problems.id));
    return rows as HealthProblemViewRow[];
  }

  /** The ways to start of the account's live automations (route 7's needed permissions). */
  async listLiveTriggerTypes({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<string[]> {
    const rows = await this.db()
      .selectDistinct({ triggerType: automations.trigger_type })
      .from(automations)
      .where(
        and(
          eq(automations.organization_id, organizationId),
          eq(automations.channel_account_id, channelAccountId),
          eq(automations.status, 'live'),
          isNull(automations.deleted_at),
        ),
      );
    return rows.map((row) => row.triggerType);
  }

  /** The organization's live automations counted by health status (route 3's `meta.totals`). */
  async countLiveByHealth(organizationId: number): Promise<Record<AutomationHealthStatus, number>> {
    const rows = await this.db()
      .select({
        status: sql<string>`${servedAutomationHealthStatusSql()}`,
        count: sql<number>`count(*)::int`,
      })
      .from(automations)
      .where(
        and(
          eq(automations.organization_id, organizationId),
          eq(automations.status, 'live'),
          isNull(automations.deleted_at),
        ),
      )
      .groupBy(servedAutomationHealthStatusSql());
    const totals: Record<AutomationHealthStatus, number> = { healthy: 0, degraded: 0, stopped: 0 };
    for (const row of rows) {
      totals[row.status as AutomationHealthStatus] = Number(row.count);
    }
    return totals;
  }

  /**
   * The daily clean-up (HP11): resolved episodes older than `cutoff`, in batches — under the
   * retention sweep's arm.
   */
  async deleteResolvedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: health_problems,
      idColumn: health_problems.id,
      whereCondition: resolvedBefore(cutoff),
      maxBatches,
      logContext: 'health-problem-retention',
      tableLabel: 'app.health_problems',
    });
  }

  /** Seconds the oldest resolved episode past `cutoff` is overdue — the clean-up's gauge. */
  async readResolvedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: health_problems,
      column: health_problems.resolved_at,
      cutoff,
      whereCondition: resolvedBefore(cutoff),
    });
  }

  /**
   * The organizations the evaluation visits (HP3), under the retention sweep's arm: those with a
   * live automation, a connection not revoked, or an open episode to resolve — never a deleted one
   * (its job scope could not read it).
   */
  async listOrganizationsToEvaluate(): Promise<string[]> {
    const result = await this.db().execute(sql`
      SELECT o.public_id FROM tenancy.organizations o
      WHERE o.deleted_at IS NULL
        AND (EXISTS (SELECT 1 FROM app.automations a
                    WHERE a.organization_id = o.id AND a.status = 'live' AND a.deleted_at IS NULL)
         OR EXISTS (SELECT 1 FROM app.channel_connections c
                    WHERE c.organization_id = o.id AND c.status <> 'revoked')
         OR EXISTS (SELECT 1 FROM app.health_problems p
                    WHERE p.organization_id = o.id AND p.resolved_at IS NULL))
      ORDER BY o.id
    `);
    return rowsOf<{ public_id: string }>(result).map((row) => row.public_id);
  }
}

/** Route 3's `state` filter (§ 2.8): open, resolved, or all (no condition). */
function stateConditionOf(state: HealthProblemState): SQL | undefined {
  if (state === 'open') return isNull(health_problems.resolved_at);
  if (state === 'resolved') return isNotNull(health_problems.resolved_at);
  return undefined;
}

/** The clean-up's due rows: resolved before `cutoff`. */
function resolvedBefore(cutoff: Date): SQL {
  return sql`${health_problems.resolved_at} < ${cutoff.toISOString()}::timestamptz`;
}

/** {@link HealthProblemRepository} bound to the retention sweep's handle (the clean-up, the sweep's list). */
export function createRetentionHealthProblemRepository(
  databaseHandle: WorkerDatabaseHandle,
): HealthProblemRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new HealthProblemRepository(databaseHandle);
}

/** The episode's automation. */
const AUTOMATION_JOIN = and(
  eq(automations.organization_id, health_problems.organization_id),
  eq(automations.id, health_problems.automation_id),
);

/** The episode's account. */
const ACCOUNT_JOIN = and(
  eq(channel_accounts.organization_id, health_problems.organization_id),
  eq(channel_accounts.id, health_problems.channel_account_id),
);

/** The episode's connection. */
const CONNECTION_JOIN = and(
  eq(channel_connections.organization_id, health_problems.organization_id),
  eq(channel_connections.id, health_problems.channel_connection_id),
);
