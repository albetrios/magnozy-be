import { getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type RequestScopedPostgresDatabase,
  WorkerDatabaseContextError,
  runWithWorkerDatabaseContext,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  ContactExportRepository,
  createRetentionContactExportRepository,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.repository.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';

/**
 * The statements the contact export repository builds (feat-audience routes-final § 1.D, CEC4),
 * read off a recording Drizzle handle — no Postgres: every single-row statement names the
 * organization, the requester's reads name her, the stale ages and the 24-hour keep are on the
 * database clock, the build's writes are guarded by its claim, and the clean-up reads a keyset page
 * across organizations. What they do to a row is in `contact-export.repository.db.unit.test.ts`.
 */

const ORGANIZATION_ID = 7;
const CHANNEL_ACCOUNT_ID = 11;
const REQUESTER_ID = 41;
const ACCOUNT_PUBLIC_ID = 'cha_a1b2c3d4e5f6g7h8i9j0k';
const EXPORT_PUBLIC_ID = 'cexp_a1b2c3d4e5f6g7h8i9j0k';

/** One statement as it reached the driver. */
interface RecordedStatement {
  text: string;
  parameters: unknown[];
}

/** A Drizzle handle that records each statement and answers the rows queued for it. */
function recordingDatabase() {
  const statements: RecordedStatement[] = [];
  const answers: unknown[][][] = [];
  const handle = drizzle(async (text, parameters) => {
    statements.push({ text, parameters });
    return { rows: answers.shift() ?? [] };
  });
  return {
    handle: handle as unknown as RequestScopedPostgresDatabase,
    statements,
    /** Queues the next statement's answer: its rows, each the selected columns in order. */
    answer(rows: unknown[][]) {
      answers.push(rows);
    },
    /** Queues one export row (then `extraColumns`) as the next statement's answer. */
    answerExportRow(overrides: Record<string, unknown> = {}, extraColumns: unknown[] = []) {
      const row: Record<string, unknown> = {
        id: 51,
        public_id: EXPORT_PUBLIC_ID,
        organization_id: ORGANIZATION_ID,
        channel_account_id: CHANNEL_ACCOUNT_ID,
        requested_by_user_id: REQUESTER_ID,
        selection: { contactPublicIds: null, filter: null },
        status: 'pending',
        attempt_count: 1,
        processing_started_at: null,
        row_count: null,
        is_truncated: false,
        s3_key: 'contact-export/org_a1b2c3d4e5f6g7h8i9j0k/cexp_a1b2c3d4e5f6g7h8i9j0k.csv',
        file_name: null,
        byte_size: null,
        error_code: null,
        expires_at: '2026-12-15 10:00:00+00',
        completed_at: null,
        failed_at: null,
        created_at: '2026-12-14 10:00:00+00',
        updated_at: '2026-12-14 10:00:00+00',
        ...overrides,
      };
      const columnNames = Object.keys(getTableColumns(contact_exports));
      answers.push([[...columnNames.map((columnName) => row[columnName]), ...extraColumns]]);
    },
  };
}

/** `"app"."contact_exports"."<column>"`. */
const exportColumn = (column: string): string => `"app"."contact_exports"."${column}"`;

describe('ContactExportRepository', () => {
  let recording: ReturnType<typeof recordingDatabase>;
  let repository: ContactExportRepository;

  beforeEach(() => {
    recording = recordingDatabase();
    repository = new ContactExportRepository(recording.handle);
  });

  /** The one statement the call under test made. */
  function onlyStatement(): RecordedStatement {
    expect(recording.statements).toHaveLength(1);
    return recording.statements[0] as RecordedStatement;
  }

  it('reads an account by the organization and its public id, or its internal id — never by an id alone', async () => {
    recording.answer([[CHANNEL_ACCOUNT_ID, ACCOUNT_PUBLIC_ID, '@shop.owner']]);

    const byPublicId = await repository.findChannelAccount({
      organizationId: ORGANIZATION_ID,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    });
    const byId = await repository.findChannelAccountById({
      organizationId: ORGANIZATION_ID,
      channelAccountId: CHANNEL_ACCOUNT_ID,
    });

    expect(byPublicId).toEqual({
      id: CHANNEL_ACCOUNT_ID,
      public_id: ACCOUNT_PUBLIC_ID,
      display_name: '@shop.owner',
    });
    expect(byId).toBeNull();
    const [publicIdRead, idRead] = recording.statements;
    expect(publicIdRead?.text).toContain(
      'where ("app"."channel_accounts"."organization_id" = $1 and "app"."channel_accounts"."public_id" = $2) limit $3',
    );
    expect(publicIdRead?.parameters).toEqual([ORGANIZATION_ID, ACCOUNT_PUBLIC_ID, 1]);
    expect(idRead?.text).toContain(
      'where ("app"."channel_accounts"."organization_id" = $1 and "app"."channel_accounts"."id" = $2) limit $3',
    );
    expect(idRead?.parameters).toEqual([ORGANIZATION_ID, CHANNEL_ACCOUNT_ID, 1]);
  });

  it('inserts a pending first attempt with its object key, kept until now() + 24 h on the database clock', async () => {
    recording.answerExportRow();

    const row = await repository.insert({
      organizationId: ORGANIZATION_ID,
      channelAccountId: CHANNEL_ACCOUNT_ID,
      publicId: EXPORT_PUBLIC_ID,
      requestedByUserId: REQUESTER_ID,
      selection: { contactPublicIds: ['con_a1b2c3d4e5f6g7h8i9j0k'], filter: null },
      s3Key: 'contact-export/key.csv',
    });

    expect(row).toMatchObject({
      id: 51,
      status: 'pending',
      attempt_count: 1,
      selection: { contactPublicIds: null, filter: null },
      expires_at: new Date('2026-12-15T10:00:00.000Z'),
    });
    const { text, parameters } = onlyStatement();
    expect(text).toMatch(/^insert into "app"\."contact_exports"/);
    expect(text).toContain('now() + make_interval(hours => $9)');
    expect(parameters).toEqual([
      EXPORT_PUBLIC_ID,
      ORGANIZATION_ID,
      CHANNEL_ACCOUNT_ID,
      REQUESTER_ID,
      '{"contactPublicIds":["con_a1b2c3d4e5f6g7h8i9j0k"],"filter":null}',
      'pending',
      1,
      'contact-export/key.csv',
      24,
    ]);
  });

  it('throws when the insert returns no row', async () => {
    await expect(
      repository.insert({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        publicId: EXPORT_PUBLIC_ID,
        requestedByUserId: REQUESTER_ID,
        selection: { contactPublicIds: null, filter: null },
        s3Key: 'contact-export/key.csv',
      }),
    ).rejects.toThrow('contact export insert returned no row');
  });

  it("reads the requester's running export of one account (pending or processing), and her export by public id with its account's public id joined inside the organization", async () => {
    recording.answerExportRow();

    const running = await repository.findRunning({
      organizationId: ORGANIZATION_ID,
      channelAccountId: CHANNEL_ACCOUNT_ID,
      requestedByUserId: REQUESTER_ID,
    });
    recording.answerExportRow({ status: 'completed' }, [ACCOUNT_PUBLIC_ID]);
    const own = await repository.findForRequester({
      organizationId: ORGANIZATION_ID,
      contactExportPublicId: EXPORT_PUBLIC_ID,
      requestedByUserId: REQUESTER_ID,
    });

    expect(running?.status).toBe('pending');
    expect(own).toMatchObject({
      status: 'completed',
      public_id: EXPORT_PUBLIC_ID,
      channel_account_public_id: ACCOUNT_PUBLIC_ID,
    });
    const [runningRead, ownRead] = recording.statements;
    expect(runningRead?.text).toContain(`${exportColumn('status')} in ($4, $5)) limit $6`);
    expect(runningRead?.parameters).toEqual([
      ORGANIZATION_ID,
      CHANNEL_ACCOUNT_ID,
      REQUESTER_ID,
      'pending',
      'processing',
      1,
    ]);
    expect(ownRead?.text).toContain(
      `inner join "app"."channel_accounts" on ("app"."channel_accounts"."organization_id" = ${exportColumn('organization_id')} and "app"."channel_accounts"."id" = ${exportColumn('channel_account_id')})`,
    );
    expect(ownRead?.text).toContain(
      `where (${exportColumn('organization_id')} = $1 and ${exportColumn('public_id')} = $2 and ${exportColumn('requested_by_user_id')} = $3) limit $4`,
    );
    expect(ownRead?.parameters).toEqual([ORGANIZATION_ID, EXPORT_PUBLIC_ID, REQUESTER_ID, 1]);
  });

  it('re-queues a stale export with an attempt left one attempt up, and gives up on one without — the 2- and 15-minute ages on the database clock (CE9)', async () => {
    recording.answerExportRow({ attempt_count: 2 });
    const key = { organizationId: ORGANIZATION_ID, contactExportId: 51 };

    const requeued = await repository.requeueStale(key);
    const givenUp = await repository.failStale(key);

    expect(requeued?.attempt_count).toBe(2);
    expect(givenUp).toBeNull();
    const [requeue, giveUp] = recording.statements;
    expect(requeue?.text).toContain(
      `set "status" = $1, "attempt_count" = ${exportColumn('attempt_count')} + 1, "processing_started_at" = $2, "updated_at" = now() where`,
    );
    expect(requeue?.text).toContain(`${exportColumn('attempt_count')} < $5`);
    expect(requeue?.parameters).toEqual(['pending', null, ORGANIZATION_ID, 51, 3, 120, 900]);
    expect(giveUp?.text).toContain(
      'set "status" = $1, "error_code" = $2, "failed_at" = now(), "updated_at" = now() where',
    );
    expect(giveUp?.text).toContain(`${exportColumn('attempt_count')} >= $5`);
    expect(giveUp?.parameters).toEqual([
      'failed',
      'export_stuck',
      ORGANIZATION_ID,
      51,
      3,
      120,
      900,
    ]);
    for (const statement of [requeue, giveUp]) {
      expect(statement?.text).toContain(
        `${exportColumn('updated_at')} < now() - make_interval(secs => $6)`,
      );
      expect(statement?.text).toContain(
        `${exportColumn('processing_started_at')} < now() - make_interval(secs => $7)`,
      );
    }
  });

  it('claims a pending export only, stamping its build start on the database clock', async () => {
    recording.answerExportRow({ status: 'processing' });

    const claimed = await repository.claimForBuild({
      organizationId: ORGANIZATION_ID,
      contactExportPublicId: EXPORT_PUBLIC_ID,
    });

    expect(claimed?.status).toBe('processing');
    const { text, parameters } = onlyStatement();
    expect(text).toContain(
      'set "status" = $1, "processing_started_at" = now(), "updated_at" = now()',
    );
    expect(text).toContain(`${exportColumn('status')} = $4) returning`);
    expect(parameters).toEqual(['processing', ORGANIZATION_ID, EXPORT_PUBLIC_ID, 'pending']);
  });

  it('completes or fails only the build still holding its claim (processing, the attempt it read), answering false once the claim is lost', async () => {
    const claim = { organizationId: ORGANIZATION_ID, contactExportId: 51, attemptCount: 2 };
    recording.answer([[51]]);

    const isCompleted = await repository.complete({
      ...claim,
      rowCount: 3,
      isTruncated: true,
      fileName: 'contacts-shop.owner-2026-12-14.csv',
      byteSize: 99,
    });
    const isFailed = await repository.fail({ ...claim, errorCode: 'storage_failed' });

    expect(isCompleted).toBe(true);
    expect(isFailed).toBe(false);
    const [completion, failure] = recording.statements;
    expect(completion?.text).toContain(
      '"expires_at" = now() + make_interval(hours => $6), "completed_at" = now(), "updated_at" = now()',
    );
    expect(completion?.parameters).toEqual([
      'completed',
      3,
      true,
      'contacts-shop.owner-2026-12-14.csv',
      99,
      24,
      ORGANIZATION_ID,
      51,
      'processing',
      2,
    ]);
    expect(failure?.parameters).toEqual([
      'failed',
      'storage_failed',
      ORGANIZATION_ID,
      51,
      'processing',
      2,
    ]);
    for (const statement of [completion, failure]) {
      expect(statement?.text).toMatch(
        /"status" = \$\d+ and "app"\."contact_exports"\."attempt_count" = \$\d+\) returning "id"$/,
      );
    }
  });

  it('reads a keyset page past expires_at across organizations, deletes by id (nothing for none), and gauges the oldest overdue (CE7)', async () => {
    const cutoff = new Date('2026-12-14T10:00:00.000Z');
    recording.answer([[52, EXPORT_PUBLIC_ID, 'contact-export/key.csv']]);

    const expired = await repository.listExpired({ cutoff, afterId: 5, limit: 100 });
    await repository.deleteByIds([]);
    await repository.deleteByIds([52, 53]);
    recording.answer([[3600.7]]);
    const overdueSeconds = await repository.readExpiredOverdueSeconds(cutoff);

    expect(expired).toEqual([
      { id: 52, public_id: EXPORT_PUBLIC_ID, s3_key: 'contact-export/key.csv' },
    ]);
    expect(overdueSeconds).toBe(3600);
    const [page, deletion, gauge] = recording.statements;
    expect(recording.statements).toHaveLength(3);
    expect(page?.text).toContain(
      `where (${exportColumn('expires_at')} <= $1::timestamptz and ${exportColumn('id')} > $2) order by ${exportColumn('id')} asc limit $3`,
    );
    expect(page?.text).not.toContain('organization_id');
    expect(page?.parameters).toEqual([cutoff.toISOString(), 5, 100]);
    expect(deletion?.text).toBe(
      `delete from "app"."contact_exports" where ${exportColumn('id')} in ($1, $2)`,
    );
    expect(deletion?.parameters).toEqual([52, 53]);
    expect(gauge?.text).toContain(`MIN("expires_at")`);
    expect(gauge?.parameters).toEqual([cutoff.toISOString(), cutoff.toISOString()]);
  });
});

describe('createRetentionContactExportRepository', () => {
  beforeEach(() => {
    vi.stubEnv('MAGNOZY_BE_RUNTIME', 'worker');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads on the clean-up's own handle inside the retention context", async () => {
    const recording = recordingDatabase();

    await runWithWorkerDatabaseContext({
      context: { kind: 'global_retention_cleanup' },
      callback: () =>
        createRetentionContactExportRepository(
          recording.handle as WorkerDatabaseHandle,
        ).listExpired({ cutoff: new Date(), afterId: 0, limit: 10 }),
    });

    expect(recording.statements).toHaveLength(1);
  });

  it('refuses a worker without a context, and one in an organization context', async () => {
    const { handle } = recordingDatabase();

    expect(() => createRetentionContactExportRepository(handle as WorkerDatabaseHandle)).toThrow(
      WorkerDatabaseContextError,
    );
    await expect(
      runWithWorkerDatabaseContext({
        context: { kind: 'organization', organizationPublicId: 'org_a1b2c3d4e5f6g7h8i9j0k' },
        callback: async () =>
          createRetentionContactExportRepository(handle as WorkerDatabaseHandle),
      }),
    ).rejects.toBeInstanceOf(WorkerDatabaseContextError);
  });
});
