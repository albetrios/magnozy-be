import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { isPostgresUniqueViolation } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { CONTACT_EXPORT_KEEP_HOURS } from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import {
  ContactExportRepository,
  type ContactExportRow,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.repository.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';
import type { ContactSelection } from '@/domains/app/sub-domains/contact/contact.types.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * `app.contact_exports` through its repository against the database (feat-audience routes-final
 * § 1.D, CE2, CE3, CE7, CE9, WC-5, WC-7): the insert's first attempt kept 24 hours, the accounts
 * read inside one organization, one running export per requester and account (the partial unique
 * index), the requester-only read, the stale re-queue and give-up on the database clock, the build's
 * one claim and its claim-guarded completion and failure, and the clean-up's page, delete and gauge
 * across organizations.
 */

const HOUR_IN_MILLISECONDS = 60 * 60 * 1000;

describe('ContactExportRepository (database)', () => {
  const repository = new ContactExportRepository(
    drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
  );
  let organization: { id: number; public_id: string };
  let owner: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeEach(async () => {
    await cleanupDatabase();
    owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
  });

  /** RC-7's insert of an export (the Owner's of the account unless named). */
  function insertExport({
    organizationId = organization.id,
    channelAccountId = account.channel_account_id,
    requestedByUserId = owner.id,
    selection = { contactPublicIds: null, filter: null },
  }: {
    organizationId?: number;
    channelAccountId?: number;
    requestedByUserId?: number;
    selection?: ContactSelection;
  } = {}): Promise<ContactExportRow> {
    const publicId = generatePublicId('contactExport');
    return repository.insert({
      organizationId,
      channelAccountId,
      publicId,
      requestedByUserId,
      selection,
      s3Key: `contact-export/${organization.public_id}/${publicId}.csv`,
    });
  }

  /** One export row read back as the operator. */
  async function readExportRow(contactExportId: number): Promise<ContactExportRow | undefined> {
    const [row] = await getOperatorDatabase()
      .select()
      .from(contact_exports)
      .where(eq(contact_exports.id, contactExportId));
    return row;
  }

  /** Moves an export's row as the operator: its status, attempts or times. */
  async function updateExportRow({
    contactExportId,
    values,
  }: {
    contactExportId: number;
    values: PgUpdateSetSource<typeof contact_exports>;
  }): Promise<void> {
    await getOperatorDatabase()
      .update(contact_exports)
      .set(values)
      .where(eq(contact_exports.id, contactExportId));
  }

  /** `now() - <minutes>` on the database clock — the stale check's clock. */
  const minutesAgoOnDatabaseClock = (minutes: number) =>
    sql`now() - make_interval(mins => ${minutes})`;

  /** Another organization with its own Owner and account. */
  async function otherTenant() {
    const otherOwner = await createTestUser();
    const otherOrganization = await createTestOrganization({ ownerUserId: otherOwner.id });
    const otherAccount = await insertInstagramAccount({ organizationId: otherOrganization.id });
    return { otherOwner, otherOrganization, otherAccount };
  }

  it('inserts a pending first attempt with its object key and the selection as sent, kept 24 hours from its creation (CE7)', async () => {
    const contactPublicId = generatePublicId('contact');

    const row = await insertExport({
      selection: { contactPublicIds: [contactPublicId], filter: null },
    });

    expect(row).toMatchObject({
      public_id: expect.stringMatching(/^cexp_[a-z0-9]{21}$/),
      organization_id: organization.id,
      channel_account_id: account.channel_account_id,
      requested_by_user_id: owner.id,
      selection: { contactPublicIds: [contactPublicId], filter: null },
      status: 'pending',
      attempt_count: 1,
      processing_started_at: null,
      row_count: null,
      is_truncated: false,
      s3_key: `contact-export/${organization.public_id}/${row.public_id}.csv`,
      file_name: null,
      error_code: null,
      completed_at: null,
      failed_at: null,
    });
    expect(row.expires_at.getTime() - row.created_at.getTime()).toBe(
      CONTACT_EXPORT_KEEP_HOURS * HOUR_IN_MILLISECONDS,
    );
  });

  it("reads an account only inside its organization, by public id or by internal id — another organization's reads null", async () => {
    const { otherOrganization } = await otherTenant();

    const byPublicId = await repository.findChannelAccount({
      organizationId: organization.id,
      channelAccountPublicId: account.public_id,
    });
    const byId = await repository.findChannelAccountById({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });

    expect(byPublicId).toEqual({
      id: account.channel_account_id,
      public_id: account.public_id,
      display_name: expect.any(String),
    });
    expect(byId).toEqual(byPublicId);
    expect(
      await repository.findChannelAccount({
        organizationId: otherOrganization.id,
        channelAccountPublicId: account.public_id,
      }),
    ).toBeNull();
    expect(
      await repository.findChannelAccountById({
        organizationId: otherOrganization.id,
        channelAccountId: account.channel_account_id,
      }),
    ).toBeNull();
  });

  it("holds one running export per requester and account (CE3): a second breaks the partial unique index, while another member's, another account's or one after the last ended is its own", async () => {
    const first = await insertExport();
    const member = await createTestUser();
    const otherAccount = await insertInstagramAccount({ organizationId: organization.id });

    let caught: unknown;
    try {
      await insertExport();
    } catch (error) {
      caught = error;
    }
    expect(isPostgresUniqueViolation(caught)).toBe(true);

    const ofMember = await insertExport({ requestedByUserId: member.id });
    const ofOtherAccount = await insertExport({
      channelAccountId: otherAccount.channel_account_id,
    });
    const running = await repository.findRunning({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      requestedByUserId: owner.id,
    });
    expect(running?.id).toBe(first.id);
    expect([ofMember.id, ofOtherAccount.id]).not.toContain(first.id);

    await updateExportRow({
      contactExportId: first.id,
      values: { status: 'failed', error_code: 'build_failed', failed_at: new Date() },
    });
    expect(
      await repository.findRunning({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        requestedByUserId: owner.id,
      }),
    ).toBeNull();
    const afterTheLast = await insertExport();
    expect(afterTheLast.id).not.toBe(first.id);
  });

  it("reads an export for its requester only, with its account's public id — another member, another organization or an unknown id reads null (CE2)", async () => {
    const row = await insertExport();
    const member = await createTestUser();
    const { otherOrganization } = await otherTenant();

    const own = await repository.findForRequester({
      organizationId: organization.id,
      contactExportPublicId: row.public_id,
      requestedByUserId: owner.id,
    });

    expect(own).toMatchObject({ id: row.id, channel_account_public_id: account.public_id });
    for (const read of [
      { organizationId: organization.id, requestedByUserId: member.id },
      { organizationId: otherOrganization.id, requestedByUserId: owner.id },
    ]) {
      expect(
        await repository.findForRequester({ ...read, contactExportPublicId: row.public_id }),
      ).toBeNull();
    }
    expect(
      await repository.findForRequester({
        organizationId: organization.id,
        contactExportPublicId: generatePublicId('contactExport'),
        requestedByUserId: owner.id,
      }),
    ).toBeNull();
  });

  it('re-queues a running export only past its stale age while it has attempts left, and gives up on one at the last attempt with export_stuck (CE9)', async () => {
    const row = await insertExport();
    const key = { organizationId: organization.id, contactExportId: row.id };
    await updateExportRow({
      contactExportId: row.id,
      values: { updated_at: minutesAgoOnDatabaseClock(1) },
    });

    expect(await repository.requeueStale(key)).toBeNull();
    expect(await repository.failStale(key)).toBeNull();

    await updateExportRow({
      contactExportId: row.id,
      values: { status: 'processing', processing_started_at: minutesAgoOnDatabaseClock(16) },
    });
    expect(await repository.failStale(key)).toBeNull();
    const requeued = await repository.requeueStale(key);
    expect(requeued).toMatchObject({
      status: 'pending',
      attempt_count: 2,
      processing_started_at: null,
    });
    // The re-queue restarted the clock: it is not stale any more.
    expect(await repository.requeueStale(key)).toBeNull();

    await updateExportRow({
      contactExportId: row.id,
      values: { attempt_count: 3, updated_at: minutesAgoOnDatabaseClock(3) },
    });
    expect(await repository.requeueStale(key)).toBeNull();
    const stuck = await repository.failStale(key);
    expect(stuck).toMatchObject({
      status: 'failed',
      error_code: 'export_stuck',
      attempt_count: 3,
      failed_at: expect.any(Date),
    });
    expect(await repository.failStale(key)).toBeNull();
  });

  it("claims a pending export once, stamping its build's start; a second claim, another organization's or an unknown id claims nothing", async () => {
    const row = await insertExport();
    const { otherOrganization } = await otherTenant();

    expect(
      await repository.claimForBuild({
        organizationId: otherOrganization.id,
        contactExportPublicId: row.public_id,
      }),
    ).toBeNull();
    const claimed = await repository.claimForBuild({
      organizationId: organization.id,
      contactExportPublicId: row.public_id,
    });

    expect(claimed).toMatchObject({ id: row.id, status: 'processing', attempt_count: 1 });
    expect(claimed?.processing_started_at).toBeInstanceOf(Date);
    expect(
      await repository.claimForBuild({
        organizationId: organization.id,
        contactExportPublicId: row.public_id,
      }),
    ).toBeNull();
    expect(
      await repository.claimForBuild({
        organizationId: organization.id,
        contactExportPublicId: generatePublicId('contactExport'),
      }),
    ).toBeNull();
  });

  it('completes, or fails, only the build still holding its claim under the attempt it read; a lost claim changes nothing (WC-5)', async () => {
    const completedRow = await insertExport();
    await repository.claimForBuild({
      organizationId: organization.id,
      contactExportPublicId: completedRow.public_id,
    });
    const completion = {
      organizationId: organization.id,
      contactExportId: completedRow.id,
      rowCount: 3,
      isTruncated: true,
      fileName: 'contacts-shop-2026-12-14.csv',
      byteSize: 512,
    };

    expect(await repository.complete({ ...completion, attemptCount: 2 })).toBe(false);
    expect((await readExportRow(completedRow.id))?.status).toBe('processing');
    expect(await repository.complete({ ...completion, attemptCount: 1 })).toBe(true);
    const completed = await readExportRow(completedRow.id);
    expect(completed).toMatchObject({
      status: 'completed',
      row_count: 3,
      is_truncated: true,
      file_name: 'contacts-shop-2026-12-14.csv',
      byte_size: 512,
      error_code: null,
    });
    expect((completed?.expires_at.getTime() ?? 0) - (completed?.completed_at?.getTime() ?? 0)).toBe(
      CONTACT_EXPORT_KEEP_HOURS * HOUR_IN_MILLISECONDS,
    );
    expect(await repository.complete({ ...completion, attemptCount: 1 })).toBe(false);

    const failedRow = await insertExport();
    const failure = {
      organizationId: organization.id,
      contactExportId: failedRow.id,
      errorCode: 'storage_failed' as const,
    };
    expect(await repository.fail({ ...failure, attemptCount: 1 })).toBe(false);
    await repository.claimForBuild({
      organizationId: organization.id,
      contactExportPublicId: failedRow.public_id,
    });
    expect(await repository.fail({ ...failure, attemptCount: 1 })).toBe(true);
    expect(await readExportRow(failedRow.id)).toMatchObject({
      status: 'failed',
      error_code: 'storage_failed',
      failed_at: expect.any(Date),
      completed_at: null,
    });
  });

  it('pages the exports past expires_at across organizations in id order after the cursor, deletes the named ids, and gauges the oldest overdue (CE7, WC-7)', async () => {
    const cutoff = new Date();
    const { otherOwner, otherOrganization, otherAccount } = await otherTenant();
    const oldest = await insertExport();
    const foreign = await insertExport({
      organizationId: otherOrganization.id,
      channelAccountId: otherAccount.channel_account_id,
      requestedByUserId: otherOwner.id,
    });
    const member = await createTestUser();
    const unexpired = await insertExport({ requestedByUserId: member.id });
    await updateExportRow({
      contactExportId: oldest.id,
      values: { expires_at: new Date(cutoff.getTime() - 2 * HOUR_IN_MILLISECONDS) },
    });
    await updateExportRow({
      contactExportId: foreign.id,
      values: { expires_at: new Date(cutoff.getTime() - HOUR_IN_MILLISECONDS) },
    });

    const page = await repository.listExpired({ cutoff, afterId: 0, limit: 10 });

    expect(page).toEqual([
      { id: oldest.id, public_id: oldest.public_id, s3_key: oldest.s3_key },
      { id: foreign.id, public_id: foreign.public_id, s3_key: foreign.s3_key }, // gitleaks:allow
    ]);
    expect(
      (await repository.listExpired({ cutoff, afterId: oldest.id, limit: 10 })).map(
        (row) => row.id,
      ),
    ).toEqual([foreign.id]);
    expect(
      (await repository.listExpired({ cutoff, afterId: 0, limit: 1 })).map((row) => row.id),
    ).toEqual([oldest.id]);
    expect(await repository.readExpiredOverdueSeconds(cutoff)).toBe(2 * 60 * 60);

    await repository.deleteByIds([]);
    await repository.deleteByIds([oldest.id]);

    expect(await readExportRow(oldest.id)).toBeUndefined();
    expect(await readExportRow(foreign.id)).toBeDefined();
    expect(await readExportRow(unexpired.id)).toBeDefined();
    expect(await repository.readExpiredOverdueSeconds(cutoff)).toBe(60 * 60);
  });
});
