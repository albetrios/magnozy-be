import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  foreignKey,
  pgPolicy,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { CONTACT_TAG_MAX_LENGTH } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  CONTACT_TAG_COLOR_MAX_LENGTH,
  CONTACT_TAG_COLORS,
  CONTACT_TAG_DEFAULT_COLOR,
  type ContactTagColor,
} from './contact-tag.constants.js';

/**
 * `app.contact_tags` — one tag of one channel account, with a public id and a colour, so the tags
 * screen can rename, recolour, merge and delete it (feat-notifications-links-tags-and-inbox
 * routes-final § 2.A.3, CG2, CG9).
 *
 * @remarks
 * - **Names, not keys:** contacts keep holding tag names (`app.contacts.tags`), and the counts stay
 *   in `app.contact_tag_counts`; this row adds identity and colour only. Unique per
 *   account on `lower(name)` (feat-launch-ui-api-gaps 9-D2, migration
 *   `20261213100900_app_contact_tags_name_unique_ignoring_case.sql`): "VIP" and "vip" are one tag,
 *   kept in the case it was given (L-D42) — the create route's conflict, the on-demand insert's
 *   `ON CONFLICT DO NOTHING` and the rename's clash check. The older case-sensitive unique index
 *   stays until its contract migration.
 * - **Writers:** the deploy backfill (WC-3), the list's on-demand insert
 *   (`ON CONFLICT DO NOTHING`), the tag routes (create, rename, recolour, merge, delete).
 *   Hard-deleted — the contacts' tag events keep the history.
 * - **Keys:** the account is `(organization_id, channel_account_id)` `CASCADE`, as is the
 *   organization.
 * - **RLS:** the organization arm only (USING + WITH CHECK).
 */
export const contact_tags = appSchema
  .table(
    'contact_tags',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      public_id: varchar('public_id', { length: 28 }).notNull(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      /** The tag as contacts hold it: trimmed, no comma, 1–50 characters, spelled as first added — one per account in any case (9-D1). */
      name: varchar('name', { length: CONTACT_TAG_MAX_LENGTH }).notNull(),
      color: varchar('color', { length: CONTACT_TAG_COLOR_MAX_LENGTH })
        .$type<ContactTagColor>()
        .notNull()
        .default(CONTACT_TAG_DEFAULT_COLOR),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      // The external id.
      uniqueIndex('idx_contact_tags_public_id').on(table.public_id),
      // One row per account and exact name. Superseded by the index below (9-D2); kept only because
      // the release before feat-launch-ui-api-gaps names it as its on-demand insert's ON CONFLICT
      // target — a later contract migration drops it (expand / contract).
      uniqueIndex('idx_contact_tags_account_name').on(
        table.organization_id,
        table.channel_account_id,
        table.name,
      ),
      // One row per account and name in ANY case (feat-launch-ui-api-gaps 9-D2): the create route's
      // 409, the on-demand insert's ON CONFLICT DO NOTHING and the rename's clash check.
      uniqueIndex('idx_contact_tags_account_name_lower').on(
        table.organization_id,
        table.channel_account_id,
        sql`lower(${table.name})`,
      ),
      foreignKey({
        name: 'contact_tags_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      check('chk_contact_tags_public_id', sql`${table.public_id} ~ '^ctag_[a-z0-9]{21}$'`),
      check(
        'chk_contact_tags_name',
        sql`char_length(${table.name}) BETWEEN 1 AND 50 AND ${table.name} = btrim(${table.name}) AND position(',' IN ${table.name}) = 0`,
      ),
      check(
        'chk_contact_tags_color',
        sql`${table.color} IN (${sqlLiteralList(CONTACT_TAG_COLORS)})`,
      ),
      pgPolicy('contact_tags_tenant_isolation', {
        as: 'permissive',
        for: 'all',
        to: 'public',
        using: sql`${table.organization_id} = (
            SELECT id FROM tenancy.organizations
            WHERE public_id = current_setting('app.current_organization_public_id', true)
          )`,
        withCheck: sql`${table.organization_id} = (
            SELECT id FROM tenancy.organizations
            WHERE public_id = current_setting('app.current_organization_public_id', true)
          )`,
      }),
    ],
  )
  .enableRLS();
