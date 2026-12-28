import { BROADCAST_ACTIVE_STATUSES } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';
import {
  type AnyColumn,
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { sqlArrayParameter } from '@/infrastructure/database/utils/sql-array.util.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type BatchDeleteResult,
  deleteInBatchesByCondition,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import { contactChatWindowOpenSql } from '@/domains/app/sub-domains/contact/contact-chat-window.repository.js';
import { contactHoldsOpenRunSql } from '@/domains/app/sub-domains/contact/contact-open-run.repository.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { automation_run_open_keys } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.schema.js';
import { cursorTimestampSelection } from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage } from '@/shared/utils/http/list-query.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  BROADCAST_END_SKIP_REASONS,
  type BroadcastRecipientReason,
  type BroadcastRecipientReportFilter,
  type BroadcastRecipientStatus,
} from './broadcast-recipient.constants.js';
import { broadcastRecipientReportSortValue } from './broadcast-recipient-report-cursor.util.js';
import { broadcast_recipients } from './broadcast-recipient.schema.js';
import type {
  BroadcastRecipientReportBroadcast,
  BroadcastRecipientReportCursor,
  BroadcastRecipientReportListInput,
  BroadcastRecipientReportPage,
  BroadcastRecipientReportRow,
} from './broadcast-recipient.types.js';

/** One `app.broadcast_recipients` row as Drizzle reads it. */
export type BroadcastRecipientRow = typeof broadcast_recipients.$inferSelect;

/**
 * What the recipients read of their broadcast: its account, channel, status, audience copy, messages
 * and whether the audience build skips people in an automation (feat-audience BR1).
 */
export type BroadcastRecipientParentRow = Pick<
  typeof broadcasts.$inferSelect,
  | 'id'
  | 'public_id'
  | 'organization_id'
  | 'channel_account_id'
  | 'channel'
  | 'status'
  | 'conditions'
  | 'messages'
  | 'skip_in_automation'
  | 'started_at'
>;

/** One contact of an audience piece: her ids and whether she holds an open run (feat-audience BR1). */
export interface BroadcastAudienceContactRow {
  id: number;
  public_id: string;
  /** She holds an open automation run now — the one definition, `contactHoldsOpenRunSql`. */
  is_in_automation: boolean;
}

/**
 * A recipient a message's result settled, with the status she had before — `unknown` tells a late
 * proof from a first result, `skipped` a result that came after the broadcast's end had skipped her
 * (fix-broadcasts-tell-the-truth BR1).
 */
export type BroadcastRecipientSettledRow = BroadcastRecipientRow & {
  previous_status: 'waiting' | 'unknown' | 'skipped';
};

/** The broadcast's numbers a recipient move adds to (BC8 — moved in the result's commit). */
export interface BroadcastNumbersChange {
  matched?: number;
  sent?: number;
  /** How many of `sent` are not confirmed; a late proof takes 1 off. */
  unconfirmed?: number;
  /** A reopened `owner_chat` row, or a late result after the broadcast's end, takes 1 off. */
  skipped?: number;
  failed?: number;
  replies?: number;
  taps?: number;
}

/** The columns {@link BroadcastRecipientParentRow} reads. */
const PARENT_COLUMNS = {
  id: broadcasts.id,
  public_id: broadcasts.public_id,
  organization_id: broadcasts.organization_id,
  channel_account_id: broadcasts.channel_account_id,
  channel: broadcasts.channel,
  status: broadcasts.status,
  conditions: broadcasts.conditions,
  messages: broadcasts.messages,
  skip_in_automation: broadcasts.skip_in_automation,
  started_at: broadcasts.started_at,
};

/** The report's first sort key (11.B-D7): `true` for a `waiting` row, which the report lists last. */
const REPORT_IS_WAITING = sql<boolean>`(${broadcast_recipients.status} = 'waiting')`;

/**
 * The report's second sort key (11.B-D7): when her message went, or when the row last moved — the
 * expression `idx_broadcast_recipients_report` indexes.
 */
const REPORT_SORT_TIMESTAMP = sql`coalesce(${broadcast_recipients.sent_at}, ${broadcast_recipients.updated_at})`;

/** The contact is still there (an erased contact's row shows no contact fields, 11.B-Q2). */
const CONTACT_NOT_ERASED = sql`${contacts.deleted_at} IS NULL`;

/** A contact field shown only while the contact is not erased. */
function shownWhileNotErased(column: AnyColumn): SQL<string | null> {
  return sql<string | null>`CASE WHEN ${CONTACT_NOT_ERASED} THEN ${column} END`;
}

/** The report's one `status` filter (11.B-D6): `sent` takes `unknown`; `replied` / `tapped` any status. */
function reportFilterCondition(
  status: BroadcastRecipientReportFilter | undefined,
): SQL | undefined {
  switch (status) {
    case undefined:
      return undefined;
    case 'sent':
      return inArray(broadcast_recipients.status, ['sent', 'unknown']);
    case 'replied':
      return isNotNull(broadcast_recipients.replied_at);
    case 'tapped':
      return isNotNull(broadcast_recipients.tapped_at);
    default:
      return eq(broadcast_recipients.status, status);
  }
}

/**
 * The rows after the report's cursor (11.B-D7): after a `waiting` row, the waiting rows further down
 * `(sort timestamp, public id)`; after a settled row, the settled rows further down and every waiting
 * row (they come last).
 */
function reportCursorCondition(cursor: BroadcastRecipientReportCursor | null): SQL | undefined {
  if (cursor === null) return undefined;
  const afterCursor = sql`(${REPORT_SORT_TIMESTAMP}, ${broadcast_recipients.public_id}) < (${cursor.sortTimestamp}::timestamptz, ${cursor.publicId})`;
  return cursor.isWaiting
    ? and(REPORT_IS_WAITING, afterCursor)
    : or(REPORT_IS_WAITING, afterCursor);
}

/** `skipped` by the broadcast's own end — the only skip a late result undoes. */
const SKIPPED_BY_BROADCAST_END = and(
  eq(broadcast_recipients.status, 'skipped'),
  inArray(broadcast_recipients.reason, [...BROADCAST_END_SKIP_REASONS]),
);

/** How many recipients a broadcast has, whatever their status — a number inside another read. */
export function recipientCountSql({
  organizationId,
  broadcastId,
}: {
  organizationId: number;
  broadcastId: number;
}): SQL<number> {
  return sql<number>`(
    SELECT count(*) FROM ${broadcast_recipients}
    WHERE ${broadcast_recipients.organization_id} = ${organizationId}
      AND ${broadcast_recipients.broadcast_id} = ${broadcastId})`;
}

/**
 * An audience (`where` on `app.contacts`) without the people who have a recipient row of the broadcast
 * already — the matched count adds those apart, so nobody counts twice.
 */
export function audienceWithoutRecipientsSql({
  where,
  organizationId,
  broadcastId,
}: {
  where: SQL | undefined;
  organizationId: number;
  broadcastId: number;
}): SQL | undefined {
  return and(
    where,
    sql`NOT EXISTS (
      SELECT 1 FROM ${broadcast_recipients}
      WHERE ${broadcast_recipients.organization_id} = ${organizationId}
        AND ${broadcast_recipients.broadcast_id} = ${broadcastId}
        AND ${broadcast_recipients.contact_id} = ${contacts.id})`,
  );
}

/** A recipient's once-per-person key in SQL. */
function recipientKey({
  organizationId,
  broadcastId,
  contactId,
}: {
  organizationId: number;
  broadcastId: number;
  contactId: number;
}): SQL | undefined {
  return and(
    eq(broadcast_recipients.organization_id, organizationId),
    eq(broadcast_recipients.broadcast_id, broadcastId),
    eq(broadcast_recipients.contact_id, contactId),
  );
}

/**
 * Drizzle access to `app.broadcast_recipients` (feat-instagram-dm-sending routes-final § 7.C — BC16,
 * BC17): the audience piece's read of the account's contacts, the once-per-person insert, each status
 * move as one guarded `UPDATE`, the broadcast's numbers moved in the same commit, and the recipient
 * report's keyset read with the once-only tap stamp (feat-launch-ui-api-gaps § 11.B, D20).
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id` (tenant isolation does not rest on RLS
 *   alone); the status moves are `UPDATE … WHERE status = <from>`, so a repeat changes nothing. The
 *   audience piece reads 500 contacts by id after a cursor over BC13's audience expression (built by
 *   the condition service, feat-audience BRC1) plus "her chat is open now" (24 hours less 15
 *   minutes), each contact with whether she holds an open run (feat-audience BR1).
 * - **Failure modes:** none of its own; database errors roll the caller's commit back.
 * - **Side effects:** writes `app.broadcast_recipients` and the parent's numbers on
 *   `app.broadcasts` (its aggregate child, 7.C BC17); reads `app.contacts`,
 *   `app.contact_activities` (the audience) and `app.automation_run_open_keys` (through the contact
 *   folder's open-run fragment) — join-only uses inside the app domain.
 * - **Notes:** an HTTP path runs inside the caller's `withAppDatabaseContext`; a worker passes its
 *   job's handle.
 */
export class BroadcastRecipientRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** A live broadcast by public id, locked for this commit (the audience piece moves its `matched`). */
  async lockLiveBroadcastByPublicId(publicId: string): Promise<BroadcastRecipientParentRow | null> {
    const [row] = await this.db()
      .select(PARENT_COLUMNS)
      .from(broadcasts)
      .where(and(eq(broadcasts.public_id, publicId), isNull(broadcasts.deleted_at)))
      .for('no key update')
      .limit(1);
    return row ?? null;
  }

  /**
   * A broadcast by its internal id (deleted ones too — a result may still arrive), with its
   * `deleted_at` so a result saves no next message for a deleted one (B-09).
   */
  async findBroadcast({
    organizationId,
    broadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
  }): Promise<
    (BroadcastRecipientParentRow & Pick<typeof broadcasts.$inferSelect, 'deleted_at'>) | null
  > {
    const [row] = await this.db()
      .select({ ...PARENT_COLUMNS, deleted_at: broadcasts.deleted_at })
      .from(broadcasts)
      .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)))
      .limit(1);
    return row ?? null;
  }

  /**
   * The audience cursor's contact (WC-40): the internal id of the contact the previous piece ended
   * on, named by public id in the chained job (no bigserial in a job, be-workers-events); `null`
   * when there is none (the next piece then starts over — its inserts are once per person).
   */
  async findContactIdByPublicId({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<number | null> {
    const [row] = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(eq(contacts.organization_id, organizationId), eq(contacts.public_id, contactPublicId)),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * Where a broadcast's audience build stands (fix-dm-engine-hardening R12, BC1): the committed
   * cursor, its time and the "built" mark — read after {@link lockLiveBroadcastByPublicId} locked
   * the row, in the piece's unit.
   */
  async readAudienceProgress({
    organizationId,
    broadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
  }): Promise<{
    audience_cursor: string | null;
    audience_piece_at: Date | null;
    audience_built_at: Date | null;
  } | null> {
    const [row] = await this.db()
      .select({
        audience_cursor: broadcasts.audience_cursor,
        audience_piece_at: broadcasts.audience_piece_at,
        audience_built_at: broadcasts.audience_built_at,
      })
      .from(broadcasts)
      .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)))
      .limit(1);
    return row ?? null;
  }

  /**
   * An audience piece's cursor (fix-dm-engine-hardening R12, BC1): the contact it ended on and
   * `audience_piece_at` now, in the commit of its recipients, while the broadcast is `sending`.
   */
  async commitAudiencePiece({
    organizationId,
    broadcastId,
    cursor,
  }: {
    organizationId: number;
    broadcastId: number;
    cursor: string | null;
  }): Promise<void> {
    await this.db()
      .update(broadcasts)
      .set({ audience_cursor: cursor, audience_piece_at: sql`now()` })
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.id, broadcastId),
          eq(broadcasts.status, 'sending'),
        ),
      );
  }

  /**
   * A broadcast for a "chat opened" add, locked `FOR SHARE` (fix-dm-engine-hardening R12, BC2):
   * the end duty's `markDone` takes the row `FOR UPDATE` first, so the two take turns — an add
   * never commits a waiting recipient on a broadcast that just ended. `is_within_end` re-checks
   * `ends_at` under the lock, on the database clock (K13).
   */
  async lockBroadcastForChatOpened({
    organizationId,
    broadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
  }): Promise<(BroadcastRecipientParentRow & { is_within_end: boolean }) | null> {
    const [row] = await this.db()
      .select({
        ...PARENT_COLUMNS,
        is_within_end: sql<boolean>`(${broadcasts.ends_at} IS NULL OR ${broadcasts.ends_at} > now())`,
      })
      .from(broadcasts)
      .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)))
      .for('share')
      .limit(1);
    return row ?? null;
  }

  /**
   * The "audience built" mark (7.A.10, WC-40): set once, in the commit of the audience build's last
   * piece, while the broadcast is `sending` — the end duty (WC-29) ends it only after.
   */
  async markAudienceBuilt({
    organizationId,
    broadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
  }): Promise<void> {
    await this.db()
      .update(broadcasts)
      .set({ audience_built_at: sql`now()` })
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.id, broadcastId),
          eq(broadcasts.status, 'sending'),
          isNull(broadcasts.audience_built_at),
        ),
      );
  }

  /**
   * Whether she holds an open run of any automation (BC17: a "when her chat opens" row waits until
   * her runs finished) — the open-run keys (AU37), read through the one definition of "in a flow"
   * (`contactHoldsOpenRunSql`, feat-audience BR4), so the hold, the list, the condition, the count
   * and the build skip never disagree.
   */
  async hasOpenRun({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<boolean> {
    const result = await this.db().execute(
      sql`SELECT ${contactHoldsOpenRunSql({ organizationId, contactId })} AS holds_open_run`,
    );
    return result.rows[0]?.holds_open_run === true;
  }

  /**
   * Whether she holds a `waiting` recipient row of any broadcast (plan §27.15 rule 5 — ROUTE row
   * R56): one broadcast at a time, so several "when her chat opens" ones send her only the oldest.
   */
  async hasWaitingRecipient({
    organizationId,
    contactId,
  }: {
    organizationId: number;
    contactId: number;
  }): Promise<boolean> {
    const [row] = await this.db()
      .select({ id: broadcast_recipients.id })
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organizationId),
          eq(broadcast_recipients.contact_id, contactId),
          eq(broadcast_recipients.status, 'waiting'),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /**
   * Of the given contacts, those a waiting broadcast may take ({@link hasOpenRun} and
   * {@link hasWaitingRecipient} both no), each with whether her chat is open now —
   * {@link listAudiencePiece}'s rule — in id order.
   *
   * @remarks
   * Three reads of one table each, in one statement, put together here: joined on the contacts, the
   * planner took the ids for a handful of people on stale statistics and read the open keys once per
   * person — past the statement limit at 14,000. The ids are contacts of the caller's runs.
   */
  async listContactsFreeForBroadcast({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<Array<{ id: number; is_chat_open: boolean }>> {
    const ids = sqlArrayParameter({ type: 'bigint', values: contactIds });
    const rows = await this.db()
      .select({
        contact_id: automation_run_open_keys.contact_id,
        fact: sql<'taken' | 'chat_open'>`'taken'`.as('fact'),
      })
      .from(automation_run_open_keys)
      .where(
        and(
          eq(automation_run_open_keys.organization_id, organizationId),
          sql`${automation_run_open_keys.contact_id} = ANY(${ids})`,
        ),
      )
      .unionAll(
        this.db()
          .select({
            contact_id: broadcast_recipients.contact_id,
            fact: sql<'taken' | 'chat_open'>`'taken'`.as('fact'),
          })
          .from(broadcast_recipients)
          .where(
            and(
              eq(broadcast_recipients.organization_id, organizationId),
              eq(broadcast_recipients.status, 'waiting'),
              sql`${broadcast_recipients.contact_id} = ANY(${ids})`,
            ),
          ),
      )
      .unionAll(
        this.db()
          .select({
            contact_id: contact_activities.contact_id,
            fact: sql<'taken' | 'chat_open'>`'chat_open'`.as('fact'),
          })
          .from(contact_activities)
          .where(
            and(
              eq(contact_activities.organization_id, organizationId),
              sql`${contact_activities.contact_id} = ANY(${ids})`,
              contactChatWindowOpenSql({
                lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
                adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
              }),
            ),
          ),
      );
    const withFact = (fact: 'taken' | 'chat_open') =>
      new Set(rows.filter((row) => row.fact === fact).map((row) => row.contact_id));
    const taken = withFact('taken');
    const chatOpen = withFact('chat_open');
    return [...new Set(contactIds)]
      .filter((id) => !taken.has(id))
      .sort((first, second) => first - second)
      .map((id) => ({ id, is_chat_open: chatOpen.has(id) }));
  }

  /**
   * One piece of a broadcast's audience (WC-40): up to `limit` contacts (id and public id) after
   * `afterContactId`, in id order, that `where` matches — the audience SQL the condition service
   * built from the copy of its conditions, its exclusions included (BC13, 7.10; feat-audience BRC1) —
   * and whose chat is open now; each with `is_in_automation`, whether she holds an open run now
   * (feat-audience BR1 — a column only, the WHERE is unchanged).
   */
  async listAudiencePiece({
    where,
    afterContactId,
    limit,
  }: {
    /** `BroadcastSegmentConditionService.buildAudienceSql` — the account, the exclusions and the tree. */
    where: SQL | undefined;
    afterContactId: number;
    limit: number;
  }): Promise<BroadcastAudienceContactRow[]> {
    // Her window open now (feat-automation-health AW3 — the one rule, 24 h or an ad's 7 days).
    const chatOpen = contactChatWindowOpenSql({
      lastDirectMessageReceivedAt: sql`${contact_activities.last_direct_message_received_at}`,
      adConversationStartedAt: sql`${contact_activities.ad_conversation_started_at}`,
    });
    return this.db()
      .select({
        id: contacts.id,
        public_id: contacts.public_id,
        is_in_automation: sql<boolean>`${contactHoldsOpenRunSql({
          organizationId: contacts.organization_id,
          contactId: contacts.id,
        })}`,
      })
      .from(contacts)
      .innerJoin(
        contact_activities,
        and(
          eq(contact_activities.organization_id, contacts.organization_id),
          eq(contact_activities.contact_id, contacts.id),
        ),
      )
      .where(and(where, gt(contacts.id, afterContactId), chatOpen))
      .orderBy(asc(contacts.id))
      .limit(limit);
  }

  /**
   * `waiting` rows for the contacts (BC17 — `INSERT … ON CONFLICT DO NOTHING`): answers the rows
   * made; a contact who already has one for this broadcast is left out. Each row carries the
   * broadcast's split key (BC3: its `started_at`, its `created_at` when never started), read once in
   * this statement's commit and passed back as text so its microseconds survive — every recipient of
   * the broadcast lands in one week part under one unique key. No row when the broadcast is gone.
   * `versionNumbers` holds each contact's drawn version (feat-automation-messages M-D21); a contact
   * without one gets `version_number` empty.
   */
  async insertWaiting({
    organizationId,
    channelAccountId,
    broadcastId,
    contactIds,
    versionNumbers,
  }: {
    organizationId: number;
    channelAccountId: number;
    broadcastId: number;
    contactIds: readonly number[];
    versionNumbers?: ReadonlyMap<number, number> | undefined;
  }): Promise<BroadcastRecipientRow[]> {
    return this.insertOncePerPerson({
      organizationId,
      channelAccountId,
      broadcastId,
      contactIds,
      skippedReason: null,
      versionNumbers,
    });
  }

  /**
   * `skipped` rows with `reason` for the contacts, no message (feat-audience BR1 — the audience
   * build's `in_automation`): the same once-per-person `INSERT … ON CONFLICT DO NOTHING` and split
   * key as {@link insertWaiting}, so a re-run piece adds nothing. Answers the rows made.
   */
  async insertSkipped({
    organizationId,
    channelAccountId,
    broadcastId,
    contactIds,
    reason,
  }: {
    organizationId: number;
    channelAccountId: number;
    broadcastId: number;
    contactIds: readonly number[];
    reason: BroadcastRecipientReason;
  }): Promise<BroadcastRecipientRow[]> {
    return this.insertOncePerPerson({
      organizationId,
      channelAccountId,
      broadcastId,
      contactIds,
      skippedReason: reason,
    });
  }

  /**
   * The once-per-person insert behind {@link insertWaiting} (`skippedReason` `null` → `waiting`) and
   * {@link insertSkipped} (→ `skipped` with that reason).
   */
  private async insertOncePerPerson({
    organizationId,
    channelAccountId,
    broadcastId,
    contactIds,
    skippedReason,
    versionNumbers,
  }: {
    organizationId: number;
    channelAccountId: number;
    broadcastId: number;
    contactIds: readonly number[];
    skippedReason: string | null;
    versionNumbers?: ReadonlyMap<number, number> | undefined;
  }): Promise<BroadcastRecipientRow[]> {
    if (contactIds.length === 0) return [];
    const [parent] = await this.db()
      .select({
        splitKey: sql<string>`COALESCE(${broadcasts.started_at}, ${broadcasts.created_at})::text`,
      })
      .from(broadcasts)
      .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)))
      .limit(1);
    if (parent === undefined) return [];
    const broadcastStartedAt = sql`${parent.splitKey}::timestamptz`;
    return this.db()
      .insert(broadcast_recipients)
      .values(
        contactIds.map((contactId) => ({
          // The report's id (11.B-D2) — 21 random characters, so the once-per-person conflict is
          // the only one an insert meets.
          public_id: generatePublicId('broadcastRecipient'),
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          broadcast_id: broadcastId,
          contact_id: contactId,
          broadcast_started_at: broadcastStartedAt,
          version_number: versionNumbers?.get(contactId) ?? null,
          status: skippedReason === null ? 'waiting' : 'skipped',
          reason: skippedReason,
        })),
      )
      .onConflictDoNothing({
        target: [
          broadcast_recipients.organization_id,
          broadcast_recipients.broadcast_id,
          broadcast_recipients.contact_id,
          broadcast_recipients.broadcast_started_at,
        ],
      })
      .returning();
  }

  /**
   * `skipped` · `already_received` rows in a broadcast for everyone the broadcast it replaces reached
   * (fix-broadcasts-tell-the-truth BT1): her first message `sent` or `unknown`, or on its way now (its
   * answer is not known yet), and the ones that broadcast skipped `already_received` itself — so a
   * chain of edits never sends twice to one person. An erased contact is left out. Answers how many.
   *
   * @remarks
   * Call it in the send's unit, after the replaced broadcast is locked and the new one is marked sent.
   * The once-per-person key then keeps her out of the audience build and the "chat opens" match. A
   * `scheduled` broadcast has no start yet: its rows take this moment as the split key, and
   * {@link moveAlreadyReceivedToStart} gives them the real one.
   */
  async insertAlreadyReceived({
    organizationId,
    broadcastId,
    replacedBroadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
    replacedBroadcastId: number;
  }): Promise<number> {
    const result = await this.db().execute(sql`
      WITH inserted AS (
        INSERT INTO app.broadcast_recipients (
          organization_id, channel_account_id, broadcast_id, contact_id, broadcast_started_at,
          status, reason)
        SELECT b.organization_id, b.channel_account_id, b.id, r.contact_id,
          COALESCE(b.started_at, now()), 'skipped', 'already_received'
        FROM app.broadcasts b
        JOIN app.broadcast_recipients r
          ON r.organization_id = b.organization_id AND r.broadcast_id = ${replacedBroadcastId}
        JOIN app.contacts c
          ON c.organization_id = r.organization_id AND c.id = r.contact_id AND c.deleted_at IS NULL
        WHERE b.organization_id = ${organizationId} AND b.id = ${broadcastId}
          AND (r.status IN ('sent', 'unknown')
            OR (r.status = 'skipped' AND r.reason = 'already_received')
            OR (r.status = 'waiting' AND EXISTS (
              SELECT 1 FROM app.instagram_outgoing_messages m
              WHERE m.organization_id = r.organization_id AND m.broadcast_id = r.broadcast_id
                AND m.contact_id = r.contact_id AND m.message_number = 1
                AND m.status = 'sending')))
        ON CONFLICT DO NOTHING
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM inserted`);
    return Number(result.rows[0]?.count ?? 0);
  }

  /**
   * Gives a started broadcast's `already_received` rows its start as their split key, in the start's
   * unit: they were made at the send, before it had one, and the once-per-person key and the report
   * read by it. Answers how many — counted in the broadcast's numbers from here on.
   */
  async moveAlreadyReceivedToStart({
    organizationId,
    broadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
  }): Promise<number> {
    const result = await this.db().execute(sql`
      WITH moved AS (
        UPDATE app.broadcast_recipients r
        SET broadcast_started_at = b.started_at
        FROM app.broadcasts b
        WHERE b.organization_id = ${organizationId} AND b.id = ${broadcastId}
          AND b.started_at IS NOT NULL
          AND r.organization_id = b.organization_id AND r.broadcast_id = b.id
          AND r.status = 'skipped' AND r.reason = 'already_received'
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM moved`);
    return Number(result.rows[0]?.count ?? 0);
  }

  /**
   * Whether a broadcast still sends, read in a message's claim and held until that commits
   * (fix-broadcasts-tell-the-truth BT1, BT4). An edit, a cancel and a disconnect lock the row
   * `FOR UPDATE`: one that came first stops the message, one that comes after sees it `sending`.
   * `KEY SHARE` lets the numbers of other results go on.
   */
  async lockStillSending({
    organizationId,
    broadcastId,
  }: {
    organizationId: number;
    broadcastId: number;
  }): Promise<boolean> {
    const [row] = await this.db()
      .select({ status: broadcasts.status, deleted_at: broadcasts.deleted_at })
      .from(broadcasts)
      .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)))
      .for('key share');
    return (
      row !== undefined &&
      row.deleted_at === null &&
      (BROADCAST_ACTIVE_STATUSES as readonly string[]).includes(row.status)
    );
  }

  /** Her row of the broadcast, or `null`. */
  async find(key: {
    organizationId: number;
    broadcastId: number;
    contactId: number;
  }): Promise<BroadcastRecipientRow | null> {
    const [row] = await this.db()
      .select()
      .from(broadcast_recipients)
      .where(recipientKey(key))
      .limit(1);
    return row ?? null;
  }

  /**
   * A `waiting` row takes its first message's result (plan §20.10): the status, the reason
   * (`skipped` / `failed` / `unknown`) and `sent_at` with `sent`. An `unknown` row takes `sent` too —
   * its message proved sent late (fix-instagram-automation-test-run SN4). A row the broadcast's own end
   * skipped takes `sent` and `unknown`: her message was on its way at the cancel, and no other skip
   * reason gives way (fix-broadcasts-tell-the-truth BR1). Answers the row with the status it had, or
   * `null` when it no longer waits (a repeat).
   *
   * @remarks
   * One guarded `UPDATE` per former status, `waiting` first: the one that matched names the former
   * status, whoever else settles her at once — a row never goes from `unknown` back to `waiting`.
   */
  async settleWaiting({
    key,
    status,
    reason,
    at,
  }: {
    key: { organizationId: number; broadcastId: number; contactId: number };
    status: Exclude<BroadcastRecipientStatus, 'waiting'>;
    reason: string | null;
    at: Date;
  }): Promise<BroadcastRecipientSettledRow | null> {
    const wentOut = status === 'sent' || status === 'unknown';
    const previousStatuses: BroadcastRecipientSettledRow['previous_status'][] = [
      'waiting',
      ...(status === 'sent' ? (['unknown'] as const) : []),
      ...(wentOut ? (['skipped'] as const) : []),
    ];
    for (const previousStatus of previousStatuses) {
      const [row] = await this.db()
        .update(broadcast_recipients)
        .set({
          status,
          reason: status === 'sent' ? null : reason,
          sent_at: status === 'sent' ? at : null,
          updated_at: sql`greatest(now(), ${broadcast_recipients.created_at})`,
        })
        .where(
          and(
            recipientKey(key),
            previousStatus === 'skipped'
              ? SKIPPED_BY_BROADCAST_END
              : eq(broadcast_recipients.status, previousStatus),
          ),
        )
        .returning();
      if (row !== undefined) return { ...row, previous_status: previousStatus };
    }
    return null;
  }

  /**
   * A `skipped` · `owner_chat` row back to `waiting` (BC16, plan §20.10) — the same row. Answers it,
   * or `null` when it is not such a row.
   */
  async reopenOwnerChat(key: {
    organizationId: number;
    broadcastId: number;
    contactId: number;
  }): Promise<BroadcastRecipientRow | null> {
    const [row] = await this.db()
      .update(broadcast_recipients)
      .set({
        status: 'waiting',
        reason: null,
        updated_at: sql`greatest(now(), ${broadcast_recipients.created_at})`,
      })
      .where(
        and(
          recipientKey(key),
          eq(broadcast_recipients.status, 'skipped'),
          eq(broadcast_recipients.reason, 'owner_chat'),
        ),
      )
      .returning();
    return row ?? null;
  }

  /**
   * Her `waiting` rows of every broadcast `skipped` with the reason (her erasure or pause, plan
   * §20.10). Answers the broadcast id of each row moved.
   */
  async skipWaitingOfContact({
    organizationId,
    contactId,
    reason,
  }: {
    organizationId: number;
    contactId: number;
    reason: string;
  }): Promise<number[]> {
    const rows = await this.db()
      .update(broadcast_recipients)
      .set({
        status: 'skipped',
        reason,
        updated_at: sql`greatest(now(), ${broadcast_recipients.created_at})`,
      })
      .where(
        and(
          eq(broadcast_recipients.organization_id, organizationId),
          eq(broadcast_recipients.contact_id, contactId),
          eq(broadcast_recipients.status, 'waiting'),
        ),
      )
      .returning({ broadcast_id: broadcast_recipients.broadcast_id });
    return rows.map((row) => row.broadcast_id);
  }

  /**
   * Up to `limit` `waiting` rows of one broadcast `skipped` with the reason (a cancel or a move
   * down — the end duty's piece, R47). Answers how many moved.
   */
  async skipWaitingOfBroadcast({
    organizationId,
    broadcastId,
    reason,
    limit,
  }: {
    organizationId: number;
    broadcastId: number;
    reason: string;
    limit: number;
  }): Promise<number> {
    const piece = this.db()
      .select({ id: broadcast_recipients.id })
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organizationId),
          eq(broadcast_recipients.broadcast_id, broadcastId),
          eq(broadcast_recipients.status, 'waiting'),
        ),
      )
      .orderBy(asc(broadcast_recipients.id))
      .limit(limit);
    const rows = await this.db()
      .update(broadcast_recipients)
      .set({
        status: 'skipped',
        reason,
        updated_at: sql`greatest(now(), ${broadcast_recipients.created_at})`,
      })
      .where(
        and(
          eq(broadcast_recipients.organization_id, organizationId),
          eq(broadcast_recipients.status, 'waiting'),
          inArray(broadcast_recipients.id, piece),
        ),
      )
      .returning({ id: broadcast_recipients.id });
    return rows.length;
  }

  /**
   * Her first message after a broadcast went (BC17): `replied_at` on each of her `sent` and `unknown`
   * rows (both count in `sent`) settled before it that has none yet — set once. An `unknown` row has
   * no `sent_at`: its `updated_at` stands for it, so the reply leaves that as it is (as
   * {@link markTapped} does). Answers the broadcast id of each row set.
   */
  async recordReply({
    organizationId,
    contactId,
    repliedAt,
  }: {
    organizationId: number;
    contactId: number;
    repliedAt: Date;
  }): Promise<number[]> {
    const rows = await this.db()
      .update(broadcast_recipients)
      .set({
        replied_at: repliedAt,
        updated_at: sql`CASE WHEN ${broadcast_recipients.status} = 'unknown'
          THEN ${broadcast_recipients.updated_at}
          ELSE greatest(now(), ${broadcast_recipients.created_at}) END`,
      })
      .where(
        and(
          eq(broadcast_recipients.organization_id, organizationId),
          eq(broadcast_recipients.contact_id, contactId),
          inArray(broadcast_recipients.status, ['sent', 'unknown']),
          isNull(broadcast_recipients.replied_at),
          sql`${REPORT_SORT_TIMESTAMP} <= ${repliedAt.toISOString()}::timestamptz`,
        ),
      )
      .returning({ broadcast_id: broadcast_recipients.broadcast_id });
    return rows.map((row) => row.broadcast_id);
  }

  /**
   * A tapped broadcast button's broadcast (§ 7.A.10): its id and the public id of the automation
   * its "start automation" button names (`null` when it names none, or that automation is deleted)
   * — `null` when the broadcast is not this organization's or is deleted.
   */
  async findTapTarget({
    organizationId,
    broadcastPublicId,
  }: {
    organizationId: number;
    broadcastPublicId: string;
  }): Promise<{ broadcastId: number; startAutomationPublicId: string | null } | null> {
    const [row] = await this.db()
      .select({
        broadcastId: broadcasts.id,
        startAutomationPublicId: automations.public_id,
      })
      .from(broadcasts)
      .leftJoin(
        automations,
        and(
          eq(automations.organization_id, broadcasts.organization_id),
          eq(automations.id, broadcasts.start_automation_id),
          isNull(automations.deleted_at),
        ),
      )
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.public_id, broadcastPublicId),
          isNull(broadcasts.deleted_at),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Adds to a broadcast's numbers (BC8) — in the commit of the move that caused it. `unconfirmed`
   * stops at 0: an `unknown` result the release before the number saved was never counted in it.
   */
  async addToBroadcastNumbers({
    organizationId,
    broadcastId,
    change,
  }: {
    organizationId: number;
    broadcastId: number;
    change: BroadcastNumbersChange;
  }): Promise<void> {
    const entries = Object.entries(change).filter(
      ([, value]) => value !== undefined && value !== 0,
    );
    if (entries.length === 0) return;
    const values: Record<string, SQL> = {};
    for (const [field, value] of entries) {
      const column = broadcasts[field as keyof BroadcastNumbersChange];
      values[field] =
        field === 'unconfirmed'
          ? sql`greatest(${column} + ${value}, 0)`
          : sql`${column} + ${value}`;
    }
    await this.db()
      .update(broadcasts)
      .set(values)
      .where(and(eq(broadcasts.organization_id, organizationId), eq(broadcasts.id, broadcastId)));
  }

  /**
   * The broadcast the recipient report reads (feat-launch-ui-api-gaps § 11.B-D7, D8): its id, its
   * start and its recipients' split key — `null` when it is not this organization's or is deleted.
   */
  async findReportBroadcast({
    organizationId,
    broadcastPublicId,
  }: {
    organizationId: number;
    broadcastPublicId: string;
  }): Promise<BroadcastRecipientReportBroadcast | null> {
    const [row] = await this.db()
      .select({
        id: broadcasts.id,
        channel: broadcasts.channel,
        startedAt: broadcasts.started_at,
        splitKey: sql<string>`COALESCE(${broadcasts.started_at}, ${broadcasts.created_at})::text`,
      })
      .from(broadcasts)
      .where(
        and(
          eq(broadcasts.organization_id, organizationId),
          eq(broadcasts.public_id, broadcastPublicId),
          isNull(broadcasts.deleted_at),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * One page of a broadcast's recipient report (11.B-D4, D6, D7): each recipient with her contact's
   * display fields, waiting last, then newest first.
   *
   * @remarks
   * - **Algorithm:** reads only the broadcast's week part (`broadcast_started_at` = its split key),
   *   through `idx_broadcast_recipients_report` — `ORDER BY (status = 'waiting'), coalesce(sent_at,
   *   updated_at) DESC, public_id DESC` with the cursor's row comparison; `limit + 1` rows, the page
   *   built by `finishKeysetPage` (the cursor carries the sort timestamp as `created_at`, the waiting
   *   mark as `sort_value`, and the public id).
   * - **Joins:** her contact (`(organization_id, contact_id)`, the existing key) — an erased
   *   contact's fields read `null`. Her conversation is the channel's, read by the service through
   *   its conversation reader (BC18: `broadcast/` names no channel).
   */
  async listReport(
    input: BroadcastRecipientReportListInput,
  ): Promise<BroadcastRecipientReportPage> {
    const rows = (await this.db()
      .select({
        id: broadcast_recipients.id,
        public_id: broadcast_recipients.public_id,
        contact_id: broadcast_recipients.contact_id,
        status: broadcast_recipients.status,
        reason: broadcast_recipients.reason,
        sent_at: broadcast_recipients.sent_at,
        updated_at: broadcast_recipients.updated_at,
        replied_at: broadcast_recipients.replied_at,
        tapped_at: broadcast_recipients.tapped_at,
        is_waiting: REPORT_IS_WAITING,
        contact_public_id: shownWhileNotErased(contacts.public_id),
        username: shownWhileNotErased(contacts.username),
        full_name: shownWhileNotErased(contacts.full_name),
        profile_picture_url: shownWhileNotErased(contacts.profile_picture_url),
        cursor_created_at: cursorTimestampSelection(REPORT_SORT_TIMESTAMP),
      })
      .from(broadcast_recipients)
      .innerJoin(
        contacts,
        and(
          eq(contacts.organization_id, broadcast_recipients.organization_id),
          eq(contacts.id, broadcast_recipients.contact_id),
        ),
      )
      .where(
        and(
          eq(broadcast_recipients.organization_id, input.organizationId),
          eq(broadcast_recipients.broadcast_id, input.broadcast.id),
          eq(
            broadcast_recipients.broadcast_started_at,
            sql`${input.broadcast.splitKey}::timestamptz`,
          ),
          reportFilterCondition(input.status),
          reportCursorCondition(input.cursor),
        ),
      )
      .orderBy(
        asc(REPORT_IS_WAITING),
        desc(REPORT_SORT_TIMESTAMP),
        desc(broadcast_recipients.public_id),
      )
      .limit(input.limit + 1)) as BroadcastRecipientReportRow[];
    const page = finishKeysetPage({
      rows,
      args: {
        limit: input.limit,
        sortValueFor: broadcastRecipientReportSortValue,
        filterFingerprint: input.filterFingerprint,
      },
    });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /**
   * Her first tap on the broadcast (11.B-D3, D20): `tapped_at` = now on her row when it has none —
   * set once, so a second tap or click changes nothing. Answers whether this call set it — the caller
   * then counts her in the broadcast's `taps` (fix-broadcasts-tell-the-truth BR2).
   *
   * @remarks
   * `updated_at` is left as it is: an `unknown` row shows `updated_at` as its `sent_at` and the
   * report orders by it (11.B-D5, D7), so a tap must not move the moment her result was saved.
   */
  async markTapped({
    organizationId,
    broadcastId,
    contactId,
  }: {
    organizationId: number;
    broadcastId: number;
    contactId: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(broadcast_recipients)
      .set({ tapped_at: sql`now()` })
      .where(
        and(
          recipientKey({ organizationId, broadcastId, contactId }),
          isNull(broadcast_recipients.tapped_at),
        ),
      )
      .returning({ id: broadcast_recipients.id });
    return rows.length > 0;
  }

  /**
   * The recipients' clean-up (WC-53, BCC9): deletes recipients made before `cutoff`, at most
   * `maxBatches` batches in this unit of work (`idx_broadcast_recipients_created_at`). Needs the
   * retention context ({@link createRetentionBroadcastRecipientRepository}).
   */
  async deleteCreatedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: broadcast_recipients,
      idColumn: broadcast_recipients.id,
      whereCondition: sql`${broadcast_recipients.created_at} < ${cutoff.toISOString()}::timestamptz`,
      maxBatches,
      logContext: 'broadcast-recipient-retention',
      tableLabel: 'app.broadcast_recipients',
    });
  }

  /** Seconds the oldest recipient made before `cutoff` is past it — the clean-up's gauge (P92). */
  async readCreatedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: broadcast_recipients,
      column: broadcast_recipients.created_at,
      cutoff,
      whereCondition: sql`${broadcast_recipients.created_at} < ${cutoff.toISOString()}::timestamptz`,
    });
  }
}

/**
 * {@link BroadcastRecipientRepository} bound to a retention handle (`runGlobalRetentionWorkerJob`) — the recipients' 90-day clean-up (WC-53), which only
 * deletes (the policy's sweep arm is in `USING`).
 */
export function createRetentionBroadcastRecipientRepository(
  databaseHandle: WorkerDatabaseHandle,
): BroadcastRecipientRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new BroadcastRecipientRepository(databaseHandle);
}
