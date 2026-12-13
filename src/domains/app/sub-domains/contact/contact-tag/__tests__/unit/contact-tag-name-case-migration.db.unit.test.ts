import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase, getOperatorPool } from '@/tests/helpers/operator-database.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { contact_tag_counts } from '@/domains/app/sub-domains/contact/contact-tag-count.schema.js';
import { contact_tag_count_deltas } from '@/domains/app/sub-domains/contact/contact-tag-count-delta.schema.js';
import { ContactTagRepository } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.repository.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';

/** The migration that makes a tag name unique per account in any case (9-D2). */
const MIGRATION_PATH = 'migrations/20261213100900_app_contact_tags_name_unique_ignoring_case.sql';

/** The migration's clash check — its one `DO` block — as the runner sends it. */
function clashCheckStatement(): string {
  const statement = readFileSync(join(process.cwd(), MIGRATION_PATH), 'utf8')
    .split('--> statement-breakpoint')
    .map((each) => each.trim())
    .find((each) => each.startsWith('DO $$'));
  if (statement === undefined) throw new Error('the migration has no clash check');
  return statement;
}

/**
 * The tag-name migration's clash check against the database (feat-launch-ui-api-gaps
 * routes-final § 9, 9-D2, 9-C5): it stops loudly — naming the account and its names — when one
 * channel account holds two names equal ignoring case among its tag rows and the names its
 * contacts hold (counts plus pending deltas above 0), and passes otherwise. The check is run as
 * the runner runs it, through the operator connection.
 */
describe('the contact tag name migration (unique ignoring case)', () => {
  let organizationId: number;
  let channelAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    organizationId = (await createTestOrganization({ ownerUserId: (await createTestUser()).id }))
      .id;
    channelAccountId = (await insertInstagramAccount({ organizationId })).channel_account_id;
  });

  /** Names the account's contacts hold, as tag writes leave them. */
  async function holdNames({
    counts = [],
    deltas = [],
    onChannelAccountId = channelAccountId,
  }: {
    counts?: { tag: string; contact_count: number }[];
    deltas?: { tag: string; change: number }[];
    onChannelAccountId?: number;
  }): Promise<void> {
    const key = { organization_id: organizationId, channel_account_id: onChannelAccountId };
    if (counts.length > 0) {
      await getOperatorDatabase()
        .insert(contact_tag_counts)
        .values(counts.map((count) => ({ ...key, ...count })));
    }
    if (deltas.length > 0) {
      await getOperatorDatabase()
        .insert(contact_tag_count_deltas)
        .values(deltas.map((delta) => ({ ...key, ...delta })));
    }
  }

  /** Makes the account's tag rows, as the list does on demand. */
  async function makeRows(names: string[]): Promise<void> {
    await new ContactTagRepository(
      getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
    ).insertMissing({ organizationId, channelAccountId, names });
  }

  it('passes when no account holds two names equal ignoring case — also across two accounts', async () => {
    const otherAccountId = (await insertInstagramAccount({ organizationId })).channel_account_id;
    await makeRows(['VIP', 'lead']);
    await holdNames({ counts: [{ tag: 'VIP', contact_count: 2 }] });
    await holdNames({
      counts: [{ tag: 'vip', contact_count: 1 }],
      onChannelAccountId: otherAccountId,
    });

    await expect(getOperatorPool().query(clashCheckStatement())).resolves.toBeDefined();
  });

  it('stops on two names its contacts hold that differ only in case, naming the account and both names', async () => {
    await holdNames({
      counts: [
        { tag: 'VIP', contact_count: 2 },
        { tag: 'vip', contact_count: 1 },
      ],
    });

    const refusal = await getOperatorPool()
      .query(clashCheckStatement())
      .then(
        () => null,
        (error: unknown) => error as { code?: string; message?: string; hint?: string },
      );

    expect(refusal?.code).toBe('23505');
    expect(refusal?.message).toContain(`channel_account_id ${channelAccountId}`);
    expect(refusal?.message).toContain(`organization_id ${organizationId}`);
    expect(refusal?.message).toContain("'VIP', 'vip'");
    expect(refusal?.hint).toContain('/api/v1/app/contact-tags/merge');
  });

  it('stops on a tag row and a held name in another case, and on a name only a pending delta holds', async () => {
    await makeRows(['Gold']);
    await holdNames({ deltas: [{ tag: 'GOLD', change: 1 }] });

    await expect(getOperatorPool().query(clashCheckStatement())).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('ignores a name nobody holds any more (its pending deltas take it to 0)', async () => {
    await makeRows(['Gold']);
    await holdNames({
      counts: [{ tag: 'gold', contact_count: 1 }],
      deltas: [{ tag: 'gold', change: -1 }],
    });

    await expect(getOperatorPool().query(clashCheckStatement())).resolves.toBeDefined();
  });
});
