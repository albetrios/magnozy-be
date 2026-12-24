import { and, count, eq, inArray, ne, type SQL, sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  acquireResourceQuotaLock,
  RESOURCE_QUOTA_LOCK_NAMESPACE,
} from '@/infrastructure/database/resource-quota-lock.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  getPostgresConstraintName,
  runInsertWithPublicIdentifierRetry,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import {
  CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES,
  type ContactTagColor,
} from './contact-tag.constants.js';
import { contact_tags } from './contact-tag.schema.js';
import type { ContactTagRow, ContactTagUsage, ContactTagUser } from './contact-tag.types.js';

/**
 * The unique index on a tag's name: the account's exact name. One name in any case (9-D2) is the
 * code's to hold until the contract migration adds a `lower(name)` index (pending-and-deferred DS-2).
 */
const TAG_NAME_UNIQUE_INDEXES: ReadonlySet<string> = new Set(['idx_contact_tags_account_name']);

/**
 * Whether a failed tag write broke the one-name-per-account rule (feat-launch-ui-api-gaps 9-D2),
 * from the violated index's name.
 *
 * @remarks
 * Failure modes: none — `false` is the answer. Side effects: none. Notes: the create route turns
 * `true` into `409 contact_tag_name_taken`, so a lost race answers what its pre-check answers.
 */
export function isContactTagNameConflict(error: unknown): boolean {
  const constraint = getPostgresConstraintName(error);
  return constraint !== undefined && TAG_NAME_UNIQUE_INDEXES.has(constraint);
}

/** The account's live tag names as a `text[]` literal of bound values. */
function nameArrayOf(names: readonly string[]): SQL {
  return sql`ARRAY[${sql.join(
    names.map((name) => sql`${name}`),
    sql`, `,
  )}]::text[]`;
}

/** A tag name in SQL in composed Unicode form (NFC), as `contactTagText` saves it today. */
function composedName(name: SQL): SQL {
  return sql`normalize(${name}, NFC)`;
}

/**
 * The one form every spelling of a tag name shares in SQL (feat-launch-ui-api-gaps 9-D2;
 * fix-audience-tags-notes-and-filters TG1, D4): composed and in lower case, so "Café" equals "café"
 * and a name stored before the composed-form rule equals the one typed today. Composed again after
 * `lower()`: a capital with no composed form of its own may have a small letter that has one. Case
 * is folded by Postgres `lower()` only (JavaScript's `toLowerCase()` differs on letters such as "İ").
 */
function foldedName(name: SQL): SQL {
  return composedName(sql`lower(${composedName(name)})`);
}

/** The columns a tag read returns: the row and its account's public id. */
const TAG_COLUMNS = {
  id: contact_tags.id,
  public_id: contact_tags.public_id,
  organization_id: contact_tags.organization_id,
  channel_account_id: contact_tags.channel_account_id,
  channel_account_public_id: channel_accounts.public_id,
  name: contact_tags.name,
  color: contact_tags.color,
  created_at: contact_tags.created_at,
  updated_at: contact_tags.updated_at,
};

/**
 * Drizzle access to `app.contact_tags` (feat-notifications-links-tags-and-inbox routes-final § 2.A,
 * CG2–CG8): the list's on-demand rows, the tag routes' reads and writes, the in-use reads over
 * automations and segments, and the "another tag job is running" check over
 * `app.contact_bulk_actions`.
 *
 * @remarks
 * - **Algorithm:** every statement runs in the caller's organization unit and names
 *   `organization_id`. A name is unique per account in any case (feat-launch-ui-api-gaps 9-D2):
 *   the on-demand insert leaves out a name another row holds in another case and is
 *   `ON CONFLICT DO NOTHING`, so two lists at once make one row; the rename's clash check and the
 *   create's taken check compare the folded name (the create under the account's add lock). Every
 *   such compare goes through one fold — composed Unicode form and lower case — so a name stored in
 *   the other form before fix-audience-tags-notes-and-filters TG1 is found and reused; migration
 *   `20261224120000` joined the pairs, its key the same fold in SQL (`app.fn_contact_tag_key`). The
 *   spelling read maps a typed name to the account's own spelling of it (9-D5); the contact
 *   sub-domain's tag adds read it under the same add lock (fix-lane-three-and-five-edge-cases CT1,
 *   D11), so two first adds of one name in two cases at the same moment hold one spelling. No
 *   index holds the rule yet (pending-and-deferred DS-2): the contract migration's clash check
 *   finds what older writes left.
 * - **Failure modes:** none of its own; database errors propagate (the create's name conflict as a
 *   unique violation — {@link isContactTagNameConflict}).
 * - **Side effects:** writes `app.contact_tags` only — {@link ContactTagRepository.mergeStoredSpellings}
 *   also the contacts, counts, segments and broadcasts naming the tag; the in-use, running, count and
 *   spelling reads are read-only; the create's add lock is a transaction-scoped advisory lock.
 */
export class ContactTagRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The account's rows of these names (any order). */
  async listByNames({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<ContactTagRow[]> {
    if (names.length === 0) return [];
    return this.db()
      .select(TAG_COLUMNS)
      .from(contact_tags)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, contact_tags.organization_id),
          eq(channel_accounts.id, contact_tags.channel_account_id),
        ),
      )
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          eq(contact_tags.channel_account_id, channelAccountId),
          inArray(contact_tags.name, [...names]),
        ),
      );
  }

  /**
   * Makes a gray row for each name that has none (CG2); a name another call made first — or that
   * another row, or an earlier name of the list, holds in another case (9-D2) — is skipped; the
   * other Unicode form of a name is a row of its own until {@link mergeStoredSpellings} joins them.
   */
  async insertMissing({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<void> {
    if (names.length === 0) return;
    // Case only, never the Unicode form: contacts that hold both forms of a name keep both tags in
    // the list, each with its count, until the two are joined. No new pair is made here: an
    // add stores the account's own spelling (`findSpellings`).
    const result = await this.db().execute(sql`
      SELECT picked.name FROM (
        SELECT DISTINCT ON (lower(listed.name)) listed.name, listed.list_order
        FROM unnest(${nameArrayOf(names)}) WITH ORDINALITY AS listed (name, list_order)
        WHERE NOT EXISTS (
          SELECT 1 FROM app.contact_tags AS tag
          WHERE tag.organization_id = ${organizationId}
            AND tag.channel_account_id = ${channelAccountId}
            AND lower(tag.name) = lower(listed.name)
        )
        ORDER BY lower(listed.name), listed.list_order
      ) AS picked
      ORDER BY picked.list_order
    `);
    const missing = (
      ((result as { rows?: unknown[] }).rows ?? result) as Array<{ name: string }>
    ).map((row) => row.name);
    if (missing.length === 0) return;
    await this.db()
      .insert(contact_tags)
      .values(
        missing.map((name) => ({
          public_id: generatePublicId('contactTag'),
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          name,
        })),
      )
      .onConflictDoNothing();
  }

  /**
   * Inserts one tag the create route asked for (feat-launch-ui-api-gaps 9-D1) and returns it with
   * its account's public id.
   *
   * @remarks
   * Failure modes: a unique violation on the name (another row holds it exactly — the create maps
   * it with {@link isContactTagNameConflict}; another case is the create's taken check, under the
   * account's add lock); a `public_id` collision is retried with a new id.
   */
  async insert({
    organizationId,
    channelAccountId,
    channelAccountPublicId,
    name,
    color,
  }: {
    organizationId: number;
    channelAccountId: number;
    channelAccountPublicId: string;
    name: string;
    color: ContactTagColor;
  }): Promise<ContactTagRow> {
    const rows = await runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(contact_tags)
          .values({
            public_id: generatePublicId('contactTag'),
            organization_id: organizationId,
            channel_account_id: channelAccountId,
            name,
            color,
          })
          .returning(),
    });
    const row = rows[0];
    if (row === undefined) throw new Error('contact tag insert returned no row');
    return { ...row, channel_account_public_id: channelAccountPublicId };
  }

  /** The organization's channel account with this public id (any status), or `null` (9-E2). */
  async findChannelAccountId({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: channel_accounts.id })
      .from(channel_accounts)
      .where(
        and(
          eq(channel_accounts.organization_id, organizationId),
          eq(channel_accounts.public_id, channelAccountPublicId),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /**
   * Serializes the account's tag creates (9-D7's cap) and the contact sub-domain's tag adds (their
   * spelling read, fix-lane-three-and-five-edge-cases CT1) until this transaction ends — the shared
   * transaction-scoped quota lock, keyed on `<organization id>:<channel account id>`.
   */
  async lockAccountAdds({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<void> {
    await acquireResourceQuotaLock({
      namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.CONTACT_TAG,
      key: `${organizationId}:${channelAccountId}`,
      databaseHandle: this.db(),
    });
  }

  /** How many tag rows the account has (9-D7's cap). */
  async countForAccount({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<number> {
    const rows = await this.db()
      .select({ value: count() })
      .from(contact_tags)
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          eq(contact_tags.channel_account_id, channelAccountId),
        ),
      );
    return Number(rows[0]?.value ?? 0);
  }

  /**
   * The spellings of `name` the account's live contacts hold now — equal to it by {@link foldedName}, the
   * folded count plus the pending deltas above 0 (as the list reads them), most held first. A name
   * nobody holds reads `[]`.
   */
  async findHeldSpellings({
    organizationId,
    channelAccountId,
    name,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<string[]> {
    const result = await this.db().execute(sql`
      SELECT held.tag AS name
      FROM (
        SELECT counts.tag, counts.contact_count AS change FROM app.contact_tag_counts AS counts
        WHERE counts.organization_id = ${organizationId}
          AND counts.channel_account_id = ${channelAccountId}
          AND ${foldedName(sql`counts.tag`)} = ${foldedName(sql`${name}::text`)}
        UNION ALL
        SELECT deltas.tag, deltas.change FROM app.contact_tag_count_deltas AS deltas
        WHERE deltas.organization_id = ${organizationId}
          AND deltas.channel_account_id = ${channelAccountId}
          AND ${foldedName(sql`deltas.tag`)} = ${foldedName(sql`${name}::text`)}
      ) AS held
      GROUP BY held.tag
      HAVING sum(held.change) > 0
      ORDER BY sum(held.change) DESC, held.tag
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{ name: string }>;
    return rows.map((row) => row.name);
  }

  /**
   * The account's own spelling of each name (feat-launch-ui-api-gaps 9-D5): the tag row equal to
   * it by {@link foldedName}; else the spelling its live contacts hold most (counts plus pending deltas
   * above 0); else the name as given. A name held exactly keeps its spelling. Keyed by the name
   * as given.
   */
  async findSpellings({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Map<string, string>> {
    if (names.length === 0) return new Map();
    const result = await this.db().execute(sql`
      SELECT listed.name,
        coalesce(
          (
            SELECT tag.name FROM app.contact_tags AS tag
            WHERE tag.organization_id = ${organizationId}
              AND tag.channel_account_id = ${channelAccountId}
              AND ${foldedName(sql`tag.name`)} = ${foldedName(sql`listed.name`)}
            ORDER BY (tag.name = listed.name) DESC, tag.id
            LIMIT 1
          ),
          (
            SELECT held.tag FROM (
              SELECT counts.tag, counts.contact_count AS change FROM app.contact_tag_counts AS counts
              WHERE counts.organization_id = ${organizationId}
                AND counts.channel_account_id = ${channelAccountId}
                AND ${foldedName(sql`counts.tag`)} = ${foldedName(sql`listed.name`)}
              UNION ALL
              SELECT deltas.tag, deltas.change FROM app.contact_tag_count_deltas AS deltas
              WHERE deltas.organization_id = ${organizationId}
                AND deltas.channel_account_id = ${channelAccountId}
                AND ${foldedName(sql`deltas.tag`)} = ${foldedName(sql`listed.name`)}
            ) AS held
            GROUP BY held.tag
            HAVING sum(held.change) > 0
            ORDER BY (held.tag = listed.name) DESC, sum(held.change) DESC, held.tag
            LIMIT 1
          ),
          listed.name
        ) AS spelling
      FROM unnest(${nameArrayOf(names)}) AS listed (name)
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{
      name: string;
      spelling: string;
    }>;
    return new Map(rows.map((row) => [row.name, row.spelling]));
  }

  /** This organization's tags by public id, locked `FOR UPDATE` (a change reads them first). */
  async lockByPublicIds({
    organizationId,
    publicIds,
  }: {
    organizationId: number;
    publicIds: readonly string[];
  }): Promise<ContactTagRow[]> {
    if (publicIds.length === 0) return [];
    return this.lockThenRead({
      organizationId,
      where: and(
        eq(contact_tags.organization_id, organizationId),
        inArray(contact_tags.public_id, [...publicIds]),
      ),
    });
  }

  /**
   * Locks the matching tag rows `FOR UPDATE` in id order, then reads them with their account's
   * public id. Two statements on purpose: Postgres refuses `FOR UPDATE OF` a schema-qualified
   * table (SQLSTATE 42601), and a plain `FOR UPDATE` on the join would lock the channel account too.
   */
  private async lockThenRead({
    organizationId,
    where,
  }: {
    organizationId: number;
    where: SQL | undefined;
  }): Promise<ContactTagRow[]> {
    const locked = await this.db()
      .select({ id: contact_tags.id })
      .from(contact_tags)
      .where(where)
      .orderBy(contact_tags.id)
      .for('update');
    if (locked.length === 0) return [];
    return this.db()
      .select(TAG_COLUMNS)
      .from(contact_tags)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, contact_tags.organization_id),
          eq(channel_accounts.id, contact_tags.channel_account_id),
        ),
      )
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          inArray(
            contact_tags.id,
            locked.map((row) => row.id),
          ),
        ),
      )
      .orderBy(contact_tags.id);
  }

  /**
   * The account's row of this name in ANY case (feat-launch-ui-api-gaps 9-D2, 9-D6), locked
   * `FOR UPDATE`, or `null` — the rename's clash check (leaving out the renamed tag itself, so a
   * new case, or the composed form, of its own name stays a rename) and the create's taken check.
   * An account may hold two Unicode forms of one name as two rows, saved by the release before
   * and not joined yet ({@link mergeStoredSpellings}): the row of exactly this name is then the answer.
   */
  async lockByName({
    organizationId,
    channelAccountId,
    name,
    exceptContactTagId,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
    exceptContactTagId?: number;
  }): Promise<ContactTagRow | null> {
    const storedName = foldedName(sql`${contact_tags.name}`);
    const askedName = foldedName(sql`${name}::text`);
    const rows = await this.lockThenRead({
      organizationId,
      where: and(
        eq(contact_tags.organization_id, organizationId),
        eq(contact_tags.channel_account_id, channelAccountId),
        sql`${storedName} = ${askedName}`,
        exceptContactTagId === undefined ? undefined : ne(contact_tags.id, exceptContactTagId),
      ),
    });
    return rows.find((row) => row.name === name) ?? rows[0] ?? null;
  }

  /** Changes a tag's name and / or colour; `updated_at` moves. */
  async update({
    organizationId,
    contactTagId,
    values,
  }: {
    organizationId: number;
    contactTagId: number;
    values: Partial<Pick<ContactTagRow, 'name' | 'color'>>;
  }): Promise<void> {
    await this.db()
      .update(contact_tags)
      .set({ ...values, updated_at: sql`now()` })
      .where(
        and(eq(contact_tags.organization_id, organizationId), eq(contact_tags.id, contactTagId)),
      );
  }

  /** Deletes one tag's row (hard delete, § 2.A.3). */
  async delete({
    organizationId,
    contactTagId,
  }: {
    organizationId: number;
    contactTagId: number;
  }): Promise<void> {
    await this.db()
      .delete(contact_tags)
      .where(
        and(eq(contact_tags.organization_id, organizationId), eq(contact_tags.id, contactTagId)),
      );
  }

  /** Deletes the account's row of this name, if any (a merge source when its job ends). */
  async deleteByName({
    organizationId,
    channelAccountId,
    name,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<void> {
    await this.db()
      .delete(contact_tags)
      .where(
        and(
          eq(contact_tags.organization_id, organizationId),
          eq(contact_tags.channel_account_id, channelAccountId),
          eq(contact_tags.name, name),
        ),
      );
  }

  /**
   * Joins the organization's tags saved in more than one Unicode form of one word, and writes one
   * saved only in another form composed (Round 5 bug 9): `app.fn_merge_contact_tag_spellings`, the
   * function its migration ran once at the deploy. Answers how many tags it joined or rewrote; a tag
   * a rename, merge or delete job is changing now is left for the next call.
   */
  async mergeStoredSpellings(organizationId: number): Promise<number> {
    const result = await this.db().execute(sql`
      SELECT app.fn_merge_contact_tag_spellings(${organizationId}) AS merged
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{ merged: number }>;
    return Number(rows[0]?.merged ?? 0);
  }

  /**
   * How many live contacts of the account hold each name: the folded count plus the account's
   * pending deltas (as route 2 reads them); a name nobody holds is absent.
   */
  async readContactCounts({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Map<string, number>> {
    if (names.length === 0) return new Map();
    const nameArray = nameArrayOf(names);
    const result = await this.db().execute(sql`
      SELECT listed.name,
        (
          coalesce((
            SELECT counts.contact_count FROM app.contact_tag_counts AS counts
            WHERE counts.organization_id = ${organizationId}
              AND counts.channel_account_id = ${channelAccountId}
              AND counts.tag = listed.name
          ), 0)
          + coalesce((
            SELECT sum(deltas.change) FROM app.contact_tag_count_deltas AS deltas
            WHERE deltas.organization_id = ${organizationId}
              AND deltas.channel_account_id = ${channelAccountId}
              AND deltas.tag = listed.name
          ), 0)
        )::int AS contact_count
      FROM unnest(${nameArray}) AS listed (name)
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{
      name: string;
      contact_count: number;
    }>;
    return new Map(
      rows
        .filter((row) => Number(row.contact_count) > 0)
        .map((row) => [row.name, Number(row.contact_count)]),
    );
  }

  /**
   * The names of these that a tag job is changing now (CG7): a `running` `rename_tag` or
   * `remove_tag` action of the account naming it as its tag or its new name, whose last piece is
   * under {@link CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES} old (L-D41).
   */
  async findNamesWithRunningChange({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Set<string>> {
    if (names.length === 0) return new Set();
    const nameList = sql.join(
      names.map((name) => sql`${name}`),
      sql`, `,
    );
    const result = await this.db().execute(sql`
      SELECT DISTINCT changed.name
      FROM app.contact_bulk_actions AS action
      CROSS JOIN LATERAL (VALUES (action.tag), (action.target_tag)) AS changed (name)
      WHERE action.organization_id = ${organizationId}
        AND action.channel_account_id = ${channelAccountId}
        AND action.status = 'running'
        AND action.action IN ('rename_tag', 'remove_tag')
        AND action.last_piece_at > now() - make_interval(mins => ${CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES})
        AND changed.name IN (${nameList})
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{ name: string }>;
    return new Set(rows.map((row) => row.name));
  }

  /**
   * How many of the account's live automations add each name (`steps.tags.list`) and how many of
   * its live segments name it in a `tags` condition (CG8, § 2.10's `used_by`) — the same name in
   * either Unicode form, as their tag step and filter read it (fix-audience-tags-notes-and-filters
   * TG1); another case is another name here.
   */
  async countUsage({
    organizationId,
    channelAccountId,
    names,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
  }): Promise<Map<string, ContactTagUsage>> {
    if (names.length === 0) return new Map();
    const result = await this.db().execute(sql`
      SELECT
        listed.name,
        (
          SELECT count(*)::int FROM app.automations AS automation
          WHERE automation.organization_id = ${organizationId}
            AND automation.channel_account_id = ${channelAccountId}
            AND automation.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(automation.steps -> 'tags' -> 'list') = 'array'
                  THEN automation.steps -> 'tags' -> 'list' ELSE '[]'::jsonb END
              ) AS added (tag)
              WHERE ${composedName(sql`btrim(added.tag)`)} = ${composedName(sql`listed.name`)}
            )
        ) AS automation_count,
        (
          SELECT count(*)::int FROM app.segments AS segment
          WHERE segment.organization_id = ${organizationId}
            AND segment.channel_account_id = ${channelAccountId}
            AND segment.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM jsonb_path_query(
                segment.conditions, 'lax $.** ? (@.field == "tags").values[*]'
              ) AS named (value)
              WHERE ${composedName(sql`btrim(named.value #>> '{}')`)} = ${composedName(sql`listed.name`)}
            )
        ) AS segment_count
      FROM unnest(${nameArrayOf(names)}) AS listed (name)
    `);
    const rows = ((result as { rows?: unknown[] }).rows ?? result) as Array<{
      name: string;
      automation_count: number;
      segment_count: number;
    }>;
    return new Map(
      rows.map((row) => [
        row.name,
        {
          automation_count: Number(row.automation_count),
          segment_count: Number(row.segment_count),
        },
      ]),
    );
  }

  /**
   * The account's live automations and segments that name this tag, in either Unicode form
   * (CG8's warnings), by name.
   */
  async listUsers({
    organizationId,
    channelAccountId,
    name,
  }: {
    organizationId: number;
    channelAccountId: number;
    name: string;
  }): Promise<{ automations: ContactTagUser[]; segments: ContactTagUser[] }> {
    const automationResult = await this.db().execute(sql`
      SELECT automation.public_id AS id, automation.name
      FROM app.automations AS automation
      WHERE automation.organization_id = ${organizationId}
        AND automation.channel_account_id = ${channelAccountId}
        AND automation.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(automation.steps -> 'tags' -> 'list') = 'array'
              THEN automation.steps -> 'tags' -> 'list' ELSE '[]'::jsonb END
          ) AS added (tag)
          WHERE ${composedName(sql`btrim(added.tag)`)} = ${composedName(sql`${name}::text`)}
        )
      ORDER BY automation.name, automation.id
    `);
    const segmentResult = await this.db().execute(sql`
      SELECT segment.public_id AS id, segment.name
      FROM app.segments AS segment
      WHERE segment.organization_id = ${organizationId}
        AND segment.channel_account_id = ${channelAccountId}
        AND segment.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_path_query(
            segment.conditions, 'lax $.** ? (@.field == "tags").values[*]'
          ) AS named (value)
          WHERE ${composedName(sql`btrim(named.value #>> '{}')`)} = ${composedName(sql`${name}::text`)}
        )
      ORDER BY segment.name, segment.id
    `);
    const rowsOf = (result: unknown) =>
      ((result as { rows?: unknown[] }).rows ?? result) as ContactTagUser[];
    return { automations: rowsOf(automationResult), segments: rowsOf(segmentResult) };
  }
}

/**
 * {@link ContactTagRepository} on a worker job's handle (the run's tag step reads the account's
 * spellings in its unit, feat-launch-ui-api-gaps 9-D5).
 *
 * @remarks
 * Failure modes: throws outside an organization-scoped worker context. Side effects: none.
 */
export function createWorkerContactTagRepository(
  databaseHandle: WorkerDatabaseHandle,
): ContactTagRepository {
  assertWorkerDatabaseContext(['organization']);
  return new ContactTagRepository(databaseHandle);
}
