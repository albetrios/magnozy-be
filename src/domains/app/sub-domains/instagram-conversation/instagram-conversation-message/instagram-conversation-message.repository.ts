import { and, desc, eq, getTableColumns, gte, inArray, lt, ne, type SQL, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  type CursorTimestampRow,
  cursorTimestampSelection,
} from '@/shared/utils/http/pagination.util.js';
import { finishKeysetPage, resolveKeysetSort } from '@/shared/utils/http/list-query.util.js';
import { memberships } from '@/domains/tenancy/sub-domains/membership/membership.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { instagram_conversation_messages } from './instagram-conversation-message.schema.js';
import {
  INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS,
  INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS,
  INSTAGRAM_TEAM_REPLY_TEXT_NOT_SENT_REASON,
} from './instagram-conversation-message.constants.js';

/**
 * The month split key `sent_at` matched within its millisecond: a key read back into a JS `Date`
 * keeps milliseconds while Postgres stores microseconds, so an exact `=` would miss a row written
 * with `now()`. A half-open range keeps partition pruning.
 */
function sentAtKeyMatches(sentAt: Date): SQL {
  return sql`${instagram_conversation_messages.sent_at} >= ${sentAt.toISOString()}::timestamptz
    AND ${instagram_conversation_messages.sent_at} < ${sentAt.toISOString()}::timestamptz + interval '1 millisecond'`;
}

/** A file reply's stored files with the id its file went out as (fix-inbox-truth-and-handover IE2). */
function withFileMetaMessageId(fileMetaMessageId: string): SQL {
  return sql`jsonb_set(${instagram_conversation_messages.attachments}, '{0,meta_message_id}', to_jsonb(${fileMetaMessageId}::text))`;
}

/** One `app.instagram_conversation_messages` row as Drizzle reads it. */
export type InstagramConversationMessageRow = typeof instagram_conversation_messages.$inferSelect;

/** The rows of a raw `execute` answer (an array, or `{ rows }`). */
function rowsOf(result: unknown): unknown[] {
  return Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
}

/** A new message row (the public id and every copy already resolved). */
export type NewInstagramConversationMessage = typeof instagram_conversation_messages.$inferInsert;

/** A message with what route 164 shows beside it: its automation, broadcast or member. */
export type InstagramConversationMessageViewRow = InstagramConversationMessageRow & {
  automation_public_id: string | null;
  automation_name: string | null;
  broadcast_public_id: string | null;
  broadcast_name: string | null;
  sent_by_membership_public_id: string | null;
  /** The sending member's user id — the service resolves the name (`auth.users` is FORCE RLS). */
  sent_by_user_id: number | null;
  /** `igcm_…` of the message this one answers, when the account holds it. */
  reply_to_public_id: string | null;
};

/** A view row with the sending member's name the service resolved — what the serializer reads. */
export type InstagramConversationMessageNamedRow = InstagramConversationMessageViewRow & {
  sent_by_first_name: string | null;
  sent_by_last_name: string | null;
};

/** A list row: the view row and the cursor timestamp. */
export type InstagramConversationMessageListRow = InstagramConversationMessageViewRow &
  CursorTimestampRow;

/** One page of route 164 as the repository returns it. */
export interface InstagramConversationMessagePage {
  items: InstagramConversationMessageListRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/**
 * An echo matched against our team replies (CV5): whether it is ours, and the reply it moved to
 * `sent` — from `sending`, or from `failed` with a maybe-delivered reason (fix-lane-twelve-edge-cases
 * D12) — what that reply's accepted-reply change reads, or `null` when it moved none.
 */
export interface InstagramConversationTeamReplyEcho {
  isOurs: boolean;
  /**
   * A file that may be a reply's own, whose id is not known yet: kept as the owner's message, with
   * nothing else changed, until the reply's answer tells (fix-inbox-truth-and-handover IE3).
   */
  isUndecided: boolean;
  settled: {
    sent_at: Date;
    text: string | null;
    /** The reply's member — `null` once the member's user was purged. */
    sent_by_membership_id: number | null;
  } | null;
}

/** Route 164's filters as the repository reads them. */
export interface InstagramConversationMessageListQuery {
  kind: string | undefined;
  senderType: string | undefined;
  limit: number;
  after: string | undefined;
}

/** Whether `reply`'s text is the echo's, spaces and line breaks around it aside. */
function isSameText(text: string | null): SQL {
  return sql`btrim(reply.text, E' \\t\\r\\n') = btrim(${text}::text, E' \\t\\r\\n')`;
}

/**
 * The SQL of an echo's match with our team replies ({@link
 * InstagramConversationMessageRepository.matchTeamReplyEcho}): the conversation's recent team
 * replies, whether the echo looks like one, and the one it settles.
 */
function teamReplyEchoSql({
  organizationId,
  conversation,
  since,
  kind,
  text,
}: {
  organizationId: number;
  /** The conversation's internal id, or a query of it. */
  conversation: SQL;
  since: Date;
  kind: string;
  text: string | null;
}): { looksLikeEcho: SQL; recentTeamReplies: SQL; replyToSettle: SQL } {
  const maybeDeliveredReasons = sql.join(
    [...INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS].map((reason) => sql`${reason}`),
    sql`, `,
  );
  // The same words, or, for an echo without text, a file reply of the echo's kind.
  const looksLikeEcho = sql`(${isSameText(text)}
    OR (${text}::text IS NULL AND reply.kind <> 'text' AND reply.kind = ${kind}))`;
  const recentTeamReplies = sql`reply.organization_id = ${organizationId}
    AND reply.instagram_conversation_id = ${conversation}
    AND reply.sender_type = 'team_member'
    AND reply.sent_at >= ${since.toISOString()}::timestamptz`;
  // A file's echo never settles a reply still being sent: only the reply's own answer can tell it
  // from a photo the owner sent in the same seconds. Nor a `failed` one while another file is sent.
  const isFileBeingSent = sql`EXISTS (SELECT 1 FROM app.instagram_conversation_messages AS being_sent
    WHERE being_sent.organization_id = ${organizationId}
      AND being_sent.instagram_conversation_id = ${conversation}
      AND being_sent.sender_type = 'team_member' AND being_sent.send_status = 'sending'
      AND being_sent.kind <> 'text' AND being_sent.sent_at >= ${since.toISOString()}::timestamptz)`;
  const replyToSettle = sql`SELECT reply.id, reply.sent_at
    FROM app.instagram_conversation_messages AS reply
    WHERE ${recentTeamReplies} AND ${looksLikeEcho}
      AND ((reply.send_status = 'sending' AND ${text}::text IS NOT NULL)
        OR (reply.send_status = 'failed' AND reply.failure_reason IN (${maybeDeliveredReasons})
          AND (${text}::text IS NOT NULL OR NOT ${isFileBeingSent})))
    ORDER BY reply.send_status = 'sending' DESC, reply.sent_at, reply.id
    LIMIT 1`;
  return { looksLikeEcho, recentTeamReplies, replyToSettle };
}

/** The columns every view read selects. */
const VIEW_COLUMNS = {
  ...getTableColumns(instagram_conversation_messages),
  automation_public_id: automations.public_id,
  automation_name: automations.name,
  broadcast_public_id: broadcasts.public_id,
  broadcast_name: broadcasts.name,
  sent_by_membership_public_id: memberships.public_id,
  sent_by_user_id: memberships.user_id,
  reply_to_public_id: sql<string | null>`(
    SELECT replied.public_id FROM app.instagram_conversation_messages AS replied
    WHERE replied.organization_id = ${instagram_conversation_messages.organization_id}
      AND replied.channel_account_id = ${instagram_conversation_messages.channel_account_id}
      AND replied.meta_message_id = ${instagram_conversation_messages.reply_to_meta_message_id}
    LIMIT 1
  )`,
};

/** The automation a message was sent by (a copy — the automation may be deleted). */
const AUTOMATION_JOIN = and(
  eq(automations.organization_id, instagram_conversation_messages.organization_id),
  eq(automations.id, instagram_conversation_messages.automation_id),
);

/** The broadcast a message was sent by (a copy). */
const BROADCAST_JOIN = and(
  eq(broadcasts.organization_id, instagram_conversation_messages.organization_id),
  eq(broadcasts.id, instagram_conversation_messages.broadcast_id),
);

/** The member who sent a team reply. */
const MEMBER_JOIN = and(
  eq(memberships.organization_id, instagram_conversation_messages.organization_id),
  eq(memberships.id, instagram_conversation_messages.sent_by_membership_id),
);

/**
 * The uncounted message kinds (`INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS`, a reaction) as a
 * SQL parameter list, for a raw `m.kind NOT IN (…)` (fix-mark-read-reactions M-D12).
 *
 * @remarks
 * The one list the intake, route 162's recount and the analytics and automation-outcome reply
 * fills share, so a reaction never counts as unread or as a reply anywhere.
 */
export function uncountedMessageKindsSql(): SQL {
  return sql.join(
    INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS.map((kind) => sql`${kind}`),
    sql`, `,
  );
}

/**
 * `app.instagram_conversation_messages` reads and writes (feat-instagram-inbox routes-final § 2.B,
 * ROUTE row R8): route 164's page, one message by public id, the once-per-Meta-id insert, a team
 * reply's send result and the removal of a first try that never reached Meta.
 *
 * @remarks
 * - **Algorithm:** every read is scoped by `organization_id` and the conversation; the insert is
 *   guarded by a look-up of Meta's id on the account (the split table's unique index carries
 *   `sent_at`, so the look-up is the dedupe across a re-delivered message's other time).
 * - **Failure modes:** database errors propagate.
 * - **Side effects:** the writes change message rows only.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`; intake passes its worker
 *   handle.
 */
export class InstagramConversationMessageRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Whether the account already holds a message with this Meta id (the intake's and echo's dedupe). */
  async findIdByMetaMessageId({
    organizationId,
    channelAccountId,
    metaMessageId,
  }: {
    organizationId: number;
    channelAccountId: number;
    metaMessageId: string;
  }): Promise<{ id: number; sent_at: Date } | null> {
    const rows = await this.db()
      .select({
        id: instagram_conversation_messages.id,
        sent_at: instagram_conversation_messages.sent_at,
      })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.channel_account_id, channelAccountId),
          eq(instagram_conversation_messages.meta_message_id, metaMessageId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The automation of the conversation's newest automation message at or before `lastMessageAt`
   * (feat-automation-health AO2 `replied`) — read from an hour before it, so only the parts that can
   * hold it are scanned; `null` when there is none.
   */
  async findNewestAutomationId({
    organizationId,
    conversationId,
    lastMessageAt,
  }: {
    organizationId: number;
    conversationId: number;
    lastMessageAt: Date;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ automation_id: instagram_conversation_messages.automation_id })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.sender_type, 'automation'),
          sql`${instagram_conversation_messages.sent_at} <= ${lastMessageAt.toISOString()}::timestamptz`,
          sql`${instagram_conversation_messages.sent_at} >= ${lastMessageAt.toISOString()}::timestamptz - interval '1 hour'`,
        ),
      )
      .orderBy(
        sql`${instagram_conversation_messages.sent_at} DESC`,
        sql`${instagram_conversation_messages.id} DESC`,
      )
      .limit(1);
    return rows[0]?.automation_id ?? null;
  }

  /** Inserts one message; `null` when the unique Meta id (with its `sent_at`) is already there. */
  async insert(
    values: NewInstagramConversationMessage,
  ): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .insert(instagram_conversation_messages)
      .values(values)
      .onConflictDoNothing()
      .returning();
    return rows[0] ?? null;
  }

  /** Route 164's page: newest first, then id, with the optional kind and sender filters. */
  async list({
    organizationId,
    conversationId,
    query,
  }: {
    organizationId: number;
    conversationId: number;
    query: InstagramConversationMessageListQuery;
  }): Promise<InstagramConversationMessagePage> {
    const { orderBy, cursorCondition, sortValueFor, filterFingerprint } =
      resolveKeysetSort<InstagramConversationMessageListRow>({
        columns: {
          sent_at: { column: instagram_conversation_messages.sent_at, kind: 'created_at' },
        },
        idColumn: instagram_conversation_messages.id,
        defaultSort: 'sent_at',
        sort: undefined,
        order: 'desc',
        filters: { kind: query.kind, sender_type: query.senderType },
        after: query.after,
      });
    const filters: Array<SQL | undefined> = [];
    if (query.kind !== undefined) {
      filters.push(eq(instagram_conversation_messages.kind, query.kind));
    }
    if (query.senderType !== undefined) {
      filters.push(eq(instagram_conversation_messages.sender_type, query.senderType));
    }
    const rows = (await this.db()
      .select({
        ...VIEW_COLUMNS,
        cursor_created_at: cursorTimestampSelection(instagram_conversation_messages.sent_at),
      })
      .from(instagram_conversation_messages)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(broadcasts, BROADCAST_JOIN)
      .leftJoin(memberships, MEMBER_JOIN)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          ...filters,
          cursorCondition,
        ),
      )
      .orderBy(...orderBy)
      .limit(query.limit + 1)) as InstagramConversationMessageListRow[];
    const page = finishKeysetPage({
      rows,
      args: { limit: query.limit, sortValueFor, filterFingerprint },
    });
    return {
      items: page.items,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /**
   * The names of the automations and broadcasts a page's taps name (A4 IX5), by public id — this
   * organization's only; a deleted automation's or broadcast's row is still named, as the view's
   * joins name it.
   */
  async findTapNames({
    organizationId,
    automationPublicIds,
    broadcastPublicIds,
  }: {
    organizationId: number;
    automationPublicIds: readonly string[];
    broadcastPublicIds: readonly string[];
  }): Promise<{ automations: Map<string, string>; broadcasts: Map<string, string> }> {
    const automationRows =
      automationPublicIds.length === 0
        ? []
        : await this.db()
            .select({ public_id: automations.public_id, name: automations.name })
            .from(automations)
            .where(
              and(
                eq(automations.organization_id, organizationId),
                inArray(automations.public_id, [...automationPublicIds]),
              ),
            );
    const broadcastRows =
      broadcastPublicIds.length === 0
        ? []
        : await this.db()
            .select({ public_id: broadcasts.public_id, name: broadcasts.name })
            .from(broadcasts)
            .where(
              and(
                eq(broadcasts.organization_id, organizationId),
                inArray(broadcasts.public_id, [...broadcastPublicIds]),
              ),
            );
    return {
      automations: new Map(automationRows.map((row) => [row.public_id, row.name])),
      broadcasts: new Map(broadcastRows.map((row) => [row.public_id, row.name])),
    };
  }

  /**
   * Her newest reaction to each of these messages (fix-lane-twelve-edge-cases RE1–RE2, D15–D16):
   * the emoji of her newest `reaction` row of this conversation (`sender_type` `contact`) whose
   * target is one of `targetMetaMessageIds`, keyed by that Meta id — Meta keeps one reaction of hers
   * per message, so the newest row is the current one. Only rows from `since` on are read, through
   * the partial index `idx_instagram_conversation_messages_contact_reactions` (her reactions by
   * conversation and time — the scan reads her reactions only, never the thread's other messages,
   * and older month parts are pruned); none read when no target is given. The `kind` and
   * `sender_type` tests are written as literals so a generic plan still proves the index's
   * predicate.
   */
  async findContactReactions({
    organizationId,
    conversationId,
    targetMetaMessageIds,
    since,
  }: {
    organizationId: number;
    conversationId: number;
    targetMetaMessageIds: readonly string[];
    /**
     * The scan's lower bound on the split key — the caller's oldest target's `sent_at`, less the
     * longest a target's stored time can trail her reaction (`readContactReactions`).
     */
    since: Date;
  }): Promise<Map<string, string>> {
    if (targetMetaMessageIds.length === 0) return new Map();
    const target = sql<string>`${instagram_conversation_messages.reaction} ->> 'target_meta_message_id'`;
    const rows = await this.db()
      .selectDistinctOn([target], {
        target_meta_message_id: target,
        emoji: sql<string>`${instagram_conversation_messages.reaction} ->> 'emoji'`,
      })
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          gte(instagram_conversation_messages.sent_at, since),
          sql`${instagram_conversation_messages.kind} = 'reaction'`,
          sql`${instagram_conversation_messages.sender_type} = 'contact'`,
          inArray(target, [...targetMetaMessageIds]),
        ),
      )
      .orderBy(
        target,
        desc(instagram_conversation_messages.sent_at),
        desc(instagram_conversation_messages.id),
      );
    return new Map(rows.map((row) => [row.target_meta_message_id, row.emoji]));
  }

  /** One message of this conversation by its `igcm_…` id, with its view columns, or `null`. */
  async findViewByPublicId({
    organizationId,
    conversationId,
    messagePublicId,
  }: {
    organizationId: number;
    conversationId: number;
    messagePublicId: string;
  }): Promise<InstagramConversationMessageViewRow | null> {
    const rows = await this.db()
      .select(VIEW_COLUMNS)
      .from(instagram_conversation_messages)
      .leftJoin(automations, AUTOMATION_JOIN)
      .leftJoin(broadcasts, BROADCAST_JOIN)
      .leftJoin(memberships, MEMBER_JOIN)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.public_id, messagePublicId),
        ),
      )
      .limit(1);
    return (rows[0] as InstagramConversationMessageViewRow | undefined) ?? null;
  }

  /**
   * Whether an echo to this contact settles a team reply of hers — `matchTeamReplyEcho`'s first
   * question, read without a lock before the conversation is locked: the hand-over's stop of her runs
   * comes first (contact, automations, runs, conversation — fix-inbox-truth-and-handover IH1).
   */
  async hasTeamReplyToSettle({
    organizationId,
    contactId,
    since,
    kind,
    text,
  }: {
    organizationId: number;
    contactId: number;
    since: Date;
    kind: string;
    text: string | null;
  }): Promise<boolean> {
    const { replyToSettle } = teamReplyEchoSql({
      organizationId,
      conversation: sql`(SELECT conversation.id FROM app.instagram_conversations AS conversation
        WHERE conversation.organization_id = ${organizationId} AND conversation.contact_id = ${contactId})`,
      since,
      kind,
      text,
    });
    return rowsOf(await this.db().execute(replyToSettle)).length > 0;
  }

  /**
   * An echo matched with our team replies of this conversation since `since` (CV5): ours only by
   * Meta's id or by its words (fix-inbox-truth-and-handover IE1–IE2, bug #1) — never by time alone,
   * which took the owner's own message for the reply and dropped it. What cannot be told yet is not
   * ours: the caller keeps it as the owner's, and the reply's own answer removes it when it was the
   * reply's copy after all ({@link removeEchoCopies}).
   *
   * @remarks
   * - **Algorithm:** two questions, in order.
   *   1. *Does it settle a reply?* One with the echo's text still `sending`, or one the echo looks
   *      like that `failed` with a maybe-delivered reason
   *      (`INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS`, fix-lane-twelve-edge-cases D12–D14), takes
   *      the echo's id (kept when it had one) and becomes `sent` with no failure reason; it is
   *      answered as `settled`, for its accepted-reply change in the echo's commit. A `failed` file
   *      reply keeps the echo's id as its file's; with a caption it saves `text_not_sent` (D28), as
   *      its send failed before the caption left.
   *   2. *Is it a message of a reply already `sent`?* Its own id, or its file's (IE2: a file with a
   *      text is two messages). The caption's echo of a reply settled by its file's; a reply Meta gave
   *      no id for: by looks. A file that may be one still being sent, or the file of a reply its caption's echo settled first, is
   *      `isUndecided`. The caption's echo of a reply saved `text_not_sent` clears the reason (D35).
   * - **Failure modes:** database errors propagate. **Side effects:** at most one reply's row.
   * - **Notes:** of several candidates one still `sending` goes before a `failed` one, then the oldest
   *   (D34): a member who retypes a failed reply's text gets the new reply's echo on the new reply.
   */
  async matchTeamReplyEcho({
    organizationId,
    conversationId,
    since,
    undecidedUntil,
    metaMessageId,
    kind,
    text,
  }: {
    organizationId: number;
    conversationId: number;
    since: Date;
    /** A reply sent later than this is never the one a file is undecided for: Instagram's late delivery. */
    undecidedUntil: Date;
    metaMessageId: string;
    /** The echo's kind — its file's, for an echo without text. */
    kind: string;
    /** The echo's text — `null` for an echo of a file alone. */
    text: string | null;
  }): Promise<InstagramConversationTeamReplyEcho> {
    const { looksLikeEcho, recentTeamReplies, replyToSettle } = teamReplyEchoSql({
      organizationId,
      conversation: sql`${conversationId}`,
      since,
      kind,
      text,
    });
    const settled = rowsOf(
      await this.db().execute(sql`
        UPDATE app.instagram_conversation_messages AS message
        SET send_status = 'sent', meta_message_id = COALESCE(message.meta_message_id, ${metaMessageId}),
          attachments = CASE WHEN ${text}::text IS NULL
            THEN jsonb_set(message.attachments, '{0,meta_message_id}', to_jsonb(${metaMessageId}::text))
            ELSE message.attachments END,
          failure_reason = CASE
            WHEN message.send_status = 'failed' AND ${text}::text IS NULL
              AND COALESCE(message.text, '') <> '' THEN ${INSTAGRAM_TEAM_REPLY_TEXT_NOT_SENT_REASON}
            ELSE NULL END
        WHERE (message.id, message.sent_at) IN (${replyToSettle})
        RETURNING message.sent_at, message.text,
          message.sent_by_membership_id::text AS sent_by_membership_id`),
    ) as Array<{
      sent_at: Date | string;
      text: string | null;
      sent_by_membership_id: string | null;
    }>;
    const [reply] = settled;
    if (reply !== undefined) {
      return {
        isOurs: true,
        isUndecided: false,
        settled: {
          sent_at: new Date(reply.sent_at),
          text: reply.text,
          sent_by_membership_id:
            reply.sent_by_membership_id === null ? null : Number(reply.sent_by_membership_id),
        },
      };
    }
    if (text !== null) {
      // The caption's echo of a file reply saved `text_not_sent`: the caption did leave (D35).
      const captioned = await this.db().execute(sql`
        UPDATE app.instagram_conversation_messages AS message SET failure_reason = NULL
        WHERE (message.id, message.sent_at) IN (
          SELECT reply.id, reply.sent_at FROM app.instagram_conversation_messages AS reply
          WHERE ${recentTeamReplies}
            AND reply.send_status = 'sent'
            AND reply.failure_reason = ${INSTAGRAM_TEAM_REPLY_TEXT_NOT_SENT_REASON}
            AND ${isSameText(text)}
            AND reply.meta_message_id IS DISTINCT FROM ${metaMessageId}
          ORDER BY reply.sent_at, reply.id
          LIMIT 1)
        RETURNING message.id`);
      if (rowsOf(captioned).length > 0) return { isOurs: true, isUndecided: false, settled: null };
    }
    const fileMetaMessageId = sql`reply.attachments -> 0 ->> 'meta_message_id'`;
    const [verdict] = rowsOf(
      await this.db().execute(sql`
        SELECT
          COALESCE(bool_or(reply.send_status = 'sent' AND (
            reply.meta_message_id = ${metaMessageId}
            OR ${fileMetaMessageId} = ${metaMessageId}
            OR (reply.meta_message_id IS NULL AND ${looksLikeEcho})
            OR (reply.kind <> 'text' AND ${isSameText(text)}
              AND (${fileMetaMessageId} IS NULL OR ${fileMetaMessageId} = reply.meta_message_id))
          )), false) AS is_ours,
          COALESCE(bool_or(${text}::text IS NULL AND reply.kind <> 'text' AND reply.kind = ${kind}
            AND (reply.send_status = 'sending' OR (reply.send_status = 'sent'
              AND COALESCE(reply.text, '') <> '' AND ${fileMetaMessageId} IS NULL))
            AND reply.sent_at <= ${undecidedUntil.toISOString()}::timestamptz
          ), false) AS is_undecided
        FROM app.instagram_conversation_messages AS reply
        WHERE ${recentTeamReplies}`),
    ) as Array<{ is_ours: boolean; is_undecided: boolean }>;
    const isOurs = verdict?.is_ours === true;
    return { isOurs, isUndecided: !isOurs && verdict?.is_undecided === true, settled: null };
  }

  /**
   * Removes the Instagram-app copies of a team reply's own messages (fix-inbox-truth-and-handover
   * IE3): an echo that came before the reply's answer and could not be told was kept as the owner's;
   * Meta's ids in that answer say it was the reply's. Answers the removed rows' files; run behind the
   * conversation lock. One probe of the Meta-id index per month part since `since`.
   */
  async removeEchoCopies({
    organizationId,
    conversationId,
    channelAccountId,
    since,
    metaMessageIds,
  }: {
    organizationId: number;
    conversationId: number;
    channelAccountId: number;
    since: Date;
    metaMessageIds: readonly string[];
  }): Promise<Array<Pick<InstagramConversationMessageRow, 'attachments'>>> {
    if (metaMessageIds.length === 0) return [];
    return this.db()
      .delete(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.channel_account_id, channelAccountId),
          gte(instagram_conversation_messages.sent_at, since),
          eq(instagram_conversation_messages.sender_type, 'instagram_app'),
          inArray(instagram_conversation_messages.meta_message_id, [...metaMessageIds]),
        ),
      )
      .returning({ attachments: instagram_conversation_messages.attachments });
  }

  /**
   * The conversation's newest message of the sender named (any when none is), sent before
   * `before` when given, or `null`. A team reply that did not go out is never one, nor her reaction.
   */
  async findNewest({
    organizationId,
    conversationId,
    senderType,
    before,
  }: {
    organizationId: number;
    conversationId: number;
    senderType?: string | undefined;
    before?: Date | undefined;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .select()
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          senderType === undefined
            ? undefined
            : eq(instagram_conversation_messages.sender_type, senderType),
          before === undefined ? undefined : lt(instagram_conversation_messages.sent_at, before),
          sql`(${instagram_conversation_messages.send_status} IS NULL OR ${instagram_conversation_messages.send_status} = 'sent')`,
          ne(instagram_conversation_messages.kind, 'reaction'),
        ),
      )
      .orderBy(
        desc(instagram_conversation_messages.sent_at),
        desc(instagram_conversation_messages.id),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * Takes the mark off the Instagram app's files kept undecided since `since` (IE3) and answers the
   * newest one's time and text, or `null` when none was kept.
   */
  async decideKeptFiles({
    organizationId,
    conversationId,
    since,
  }: {
    organizationId: number;
    conversationId: number;
    since: Date;
  }): Promise<Pick<InstagramConversationMessageRow, 'sent_at' | 'text'> | null> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({
        attachments: sql`${instagram_conversation_messages.attachments} #- '{0,is_undecided}'`,
      })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.sender_type, 'instagram_app'),
          gte(instagram_conversation_messages.sent_at, since),
          sql`${instagram_conversation_messages.attachments} -> 0 ->> 'is_undecided' = 'true'`,
        ),
      )
      .returning({
        sent_at: instagram_conversation_messages.sent_at,
        text: instagram_conversation_messages.text,
      });
    return rows.reduce<(typeof rows)[number] | null>(
      (newest, row) => (newest === null || row.sent_at > newest.sent_at ? row : newest),
      null,
    );
  }

  /** Keeps the id a reply's file went out as when its echo settled the reply first (IE2). */
  async saveFileMetaMessageId({
    organizationId,
    messageId,
    sentAt,
    fileMetaMessageId,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    fileMetaMessageId: string;
  }): Promise<void> {
    await this.db()
      .update(instagram_conversation_messages)
      .set({ attachments: withFileMetaMessageId(fileMetaMessageId) })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
        ),
      );
  }

  /**
   * A failed team reply taken for its retry (A4 IX3): `sending` again, its reason cleared, `sent_at`
   * moved to `retryAt` — in one guarded update, so of two retries at once only one takes it. Answers
   * the row as taken, or `null` when it is no longer a failed team reply with that reason.
   *
   * @remarks
   * The update locks the row; moving `sent_at` (the month split key) moves the row to the retry's
   * month part when the month changed. A row taken here is settled by {@link finishTeamReply} on its
   * new `sent_at`; the echo of the retry and the stuck-`sending` upkeep read that time.
   */
  async claimFailedTeamReply({
    organizationId,
    conversationId,
    messageId,
    sentAt,
    failureReason,
    retryAt,
  }: {
    organizationId: number;
    conversationId: number;
    messageId: number;
    sentAt: Date;
    /** The reason the caller checked — a changed reason refuses the take. */
    failureReason: string | null;
    retryAt: Date;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ send_status: 'sending', failure_reason: null, sent_at: retryAt })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.sender_type, 'team_member'),
          sql`${instagram_conversation_messages.send_status} = 'failed'`,
          sql`${instagram_conversation_messages.failure_reason} IS NOT DISTINCT FROM ${failureReason}`,
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /**
   * A team reply's send result (CV5): `sent` with Meta's id, or `failed` with the reason; `true` when
   * it settled a reply still `sending` (one already settled, or gone, changes nothing). A failed
   * retry that reached nothing puts its first `sent_at` back (`restoreSentAt`, A4 IX3); a retry
   * Instagram took, or one that failed but may have reached her, keeps the retry time
   * (fix-lane-twelve-edge-cases D26, `retrySave` in the service).
   */
  async finishTeamReply({
    organizationId,
    messageId,
    sentAt,
    sendStatus,
    metaMessageId,
    fileMetaMessageId = null,
    failureReason,
    restoreSentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    sendStatus: 'sent' | 'failed';
    metaMessageId: string | null;
    /** The id the reply's file went out as, kept in its stored file (IE2); `null` keeps it as it is. */
    fileMetaMessageId?: string | null | undefined;
    failureReason: string | null;
    restoreSentAt?: Date | undefined;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({
        send_status: sendStatus,
        meta_message_id: metaMessageId,
        failure_reason: failureReason,
        ...(restoreSentAt === undefined ? {} : { sent_at: restoreSentAt }),
        ...(fileMetaMessageId === null
          ? {}
          : {
              attachments: withFileMetaMessageId(fileMetaMessageId),
            }),
      })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          sql`${instagram_conversation_messages.send_status} = 'sending'`,
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }

  /**
   * Removes a first-try team reply that never reached Instagram (bug #34): still `sending`, its
   * request answered with an error (`503`, or the stop's `409`), which frees its idempotency key — so
   * no failed copy is left for a Retry beside the resend that key allows. `true` when it removed one;
   * a reply no longer `sending` is never removed — it can only be settled here when
   * {@link matchTeamReplyEcho} gave it another message's echo with the same words, which sends
   * nothing twice.
   */
  async deleteUnsentTeamReply({
    organizationId,
    messageId,
    sentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
  }): Promise<boolean> {
    const rows = await this.db()
      .delete(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.sender_type, 'team_member'),
          sql`${instagram_conversation_messages.send_status} = 'sending'`,
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }

  /** One message by its key — the copy job's and a change's read (ROUTE row R11). */
  async findById({
    organizationId,
    messageId,
    sentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .select()
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** One message by its public id and `sent_at` (the copy job's key). */
  async findByPublicId({
    organizationId,
    publicId,
    sentAt,
  }: {
    organizationId: number;
    publicId: string;
    sentAt: Date;
  }): Promise<InstagramConversationMessageRow | null> {
    const rows = await this.db()
      .select()
      .from(instagram_conversation_messages)
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.public_id, publicId),
          sentAtKeyMatches(sentAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** Her edit (WC-2): the new text, `is_edited`, `edited_at`; an unsent message stays unsent. */
  async applyEdit({
    organizationId,
    messageId,
    sentAt,
    text,
    editedAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    text: string | null;
    editedAt: Date;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ text, is_edited: true, edited_at: editedAt })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.is_unsent, false),
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }

  /** Her unsend (WC-2): the text and the files erased, `is_unsent`; answers the files it held. */
  async applyUnsent({
    organizationId,
    messageId,
    sentAt,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
  }): Promise<InstagramConversationMessageRow['attachments'] | null> {
    const before = await this.findById({ organizationId, messageId, sentAt });
    if (before === null || before.is_unsent) return null;
    await this.db()
      .update(instagram_conversation_messages)
      .set({ text: null, attachments: [], is_unsent: true })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
        ),
      );
    return before.attachments;
  }

  /**
   * Her read receipt (CV9): `seen_at` on every outbound message of the conversation sent up to
   * `upToSentAt` that has none yet; answers how many.
   */
  async markSeenUpTo({
    organizationId,
    conversationId,
    upToSentAt,
    seenAt,
  }: {
    organizationId: number;
    conversationId: number;
    upToSentAt: Date;
    seenAt: Date;
  }): Promise<number> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ seen_at: seenAt })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.instagram_conversation_id, conversationId),
          sql`${instagram_conversation_messages.sender_type} <> 'contact'`,
          sql`${instagram_conversation_messages.seen_at} IS NULL`,
          // Up to and including the read message's own millisecond (the key's precision, see above).
          sql`${instagram_conversation_messages.sent_at} < ${upToSentAt.toISOString()}::timestamptz + interval '1 millisecond'`,
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length;
  }

  /** The copy job's write (WC-6): the message's files with our copies' upload ids. */
  async setAttachments({
    organizationId,
    messageId,
    sentAt,
    attachments,
  }: {
    organizationId: number;
    messageId: number;
    sentAt: Date;
    attachments: InstagramConversationMessageRow['attachments'];
  }): Promise<boolean> {
    const rows = await this.db()
      .update(instagram_conversation_messages)
      .set({ attachments })
      .where(
        and(
          eq(instagram_conversation_messages.organization_id, organizationId),
          eq(instagram_conversation_messages.id, messageId),
          sentAtKeyMatches(sentAt),
          eq(instagram_conversation_messages.is_unsent, false),
        ),
      )
      .returning({ id: instagram_conversation_messages.id });
    return rows.length > 0;
  }
}
