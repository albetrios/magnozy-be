import { afterEach, beforeEach, describe, expect, it, type Mocked, vi } from 'vitest';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { NotFoundError, ValidationError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { CONTACT_EXPORT_FIXED_COLUMNS } from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import type {
  ContactExportChannelAccount,
  ContactExportRepository,
  ContactExportRow,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.repository.js';
import {
  ContactExportService,
  type ContactExportServiceDependencies,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.service.js';
import type {
  ContactExportCreateInput,
  ContactExportQueuePort,
} from '@/domains/app/sub-domains/contact/contact-export/contact-export.types.js';
import type { ContactExportPage } from '@/domains/app/sub-domains/contact/contact.types.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

/**
 * The contact CSV export (feat-audience routes-final § 1.D, CE1–CE9, WC-5) with the repository,
 * the organization, contact and property services, storage and the queue mocked — the branches the
 * database suite (`contact-export.service.db.unit.test.ts`) cannot reach: a requester whose user is
 * gone, the filter check's place, a lost race on the one-running index, a failed export read as it
 * is, a re-queue whose queue add fails, an account gone under the build, the CSV's property cells,
 * the download name, and the build's failing final unit and lost claim.
 */

const ORGANIZATION_ID = 7;
const CHANNEL_ACCOUNT_ID = 11;
const REQUESTER_ID = 41;
const ORGANIZATION_PUBLIC_ID = generatePublicId('organization');
const USER_PUBLIC_ID = generatePublicId('user');
const ACCOUNT_PUBLIC_ID = generatePublicId('channelAccount');
const EXPORT_PUBLIC_ID = generatePublicId('contactExport');
const S3_KEY = `contact-export/${ORGANIZATION_PUBLIC_ID}/${EXPORT_PUBLIC_ID}.csv`;

/** One `app.contact_exports` row as the repository answers it: a `pending` first attempt. */
function exportRow(overrides: Partial<ContactExportRow> = {}): ContactExportRow {
  return {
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
    s3_key: S3_KEY,
    file_name: null,
    byte_size: null,
    error_code: null,
    expires_at: new Date('2026-12-15T10:00:00.000Z'),
    completed_at: null,
    failed_at: null,
    created_at: new Date('2026-12-14T10:00:00.000Z'),
    updated_at: new Date('2026-12-14T10:00:00.000Z'),
    ...overrides,
  };
}

/** One contact of a build page, with her counts. */
function pageContact(
  overrides: Partial<ContactExportPage['contacts'][number]> = {},
): ContactExportPage['contacts'][number] {
  return {
    id: 1,
    username: 'alice',
    full_name: null,
    email: null,
    phone: null,
    followers_count: null,
    is_following_account: null,
    is_followed_by_account: null,
    tags: [],
    came_in_via: null,
    first_seen_at: new Date('2026-03-01T10:00:00.000Z'),
    last_message_received_at: new Date('2026-03-05T12:00:00.000Z'),
    comment_count: 0,
    messagesSent: 0,
    automationsTriggered: 0,
    ...overrides,
  };
}

/** A unique violation as node-postgres raises it (SQLSTATE 23505). */
function uniqueViolation(): Error {
  return Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
  });
}

/** Reads RFC 4180 text back into rows of cells, as a spreadsheet does. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let isQuoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? '';
    if (isQuoted) {
      if (character !== '"') cell += character;
      else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else isQuoted = false;
    } else if (character === '"') isQuoted = true;
    else if (character === ',' || character === '\n') {
      rows.at(-1)?.push(cell);
      cell = '';
      if (character === '\n') rows.push([]);
    } else if (character !== '\r') cell += character;
  }
  return rows.slice(0, -1);
}

describe('ContactExportService', () => {
  const account: ContactExportChannelAccount = {
    id: CHANNEL_ACCOUNT_ID,
    public_id: ACCOUNT_PUBLIC_ID,
    display_name: '@shop.owner',
  };
  const caller = {
    scope: { organizationPublicId: ORGANIZATION_PUBLIC_ID } as OrganizationPrincipalDatabaseScope,
    userPublicId: USER_PUBLIC_ID,
  };
  const wholeAccount: ContactExportCreateInput = {
    channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    contactPublicIds: null,
    filter: null,
  };

  let repository: {
    findChannelAccount: ReturnType<typeof vi.fn>;
    findChannelAccountById: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    findRunning: ReturnType<typeof vi.fn>;
    findForRequester: ReturnType<typeof vi.fn>;
    failStale: ReturnType<typeof vi.fn>;
    requeueStale: ReturnType<typeof vi.fn>;
    claimForBuild: ReturnType<typeof vi.fn>;
    complete: ReturnType<typeof vi.fn>;
    fail: ReturnType<typeof vi.fn>;
  };
  let organizationService: {
    requireOrganizationByPublicId: ReturnType<typeof vi.fn>;
    resolveUserInternalIdByPublicId: ReturnType<typeof vi.fn>;
    resolveUserPublicIdByInternalId: ReturnType<typeof vi.fn>;
  };
  let contactService: {
    checkExportFilter: ReturnType<typeof vi.fn>;
    readExportPage: ReturnType<typeof vi.fn>;
  };
  let contactPropertyService: {
    listPropertyColumns: ReturnType<typeof vi.fn>;
    listValuesForContacts: ReturnType<typeof vi.fn>;
  };
  let storage: Mocked<ObjectStoragePort>;
  let exportQueue: { enqueueContactExport: ReturnType<typeof vi.fn> };
  let service: ContactExportService;

  beforeEach(() => {
    vi.clearAllMocks();
    repository = {
      findChannelAccount: vi.fn(async () => account),
      findChannelAccountById: vi.fn(async () => account),
      insert: vi.fn(async () => exportRow()),
      findRunning: vi.fn(async () => null),
      findForRequester: vi.fn(async () => null),
      failStale: vi.fn(async () => null),
      requeueStale: vi.fn(async () => null),
      claimForBuild: vi.fn(async () => exportRow({ status: 'processing' })),
      complete: vi.fn(async () => true),
      fail: vi.fn(async () => true),
    };
    organizationService = {
      requireOrganizationByPublicId: vi.fn(async () => ({ id: ORGANIZATION_ID, type: 'TEAM' })),
      resolveUserInternalIdByPublicId: vi.fn(async () => REQUESTER_ID),
      resolveUserPublicIdByInternalId: vi.fn(async () => USER_PUBLIC_ID),
    };
    contactService = {
      checkExportFilter: vi.fn(async () => undefined),
      readExportPage: vi.fn(async () => ({ contacts: [], lastContactId: null })),
    };
    contactPropertyService = {
      listPropertyColumns: vi.fn(async () => []),
      listValuesForContacts: vi.fn(async () => new Map()),
    };
    storage = createObjectStoragePortMock();
    exportQueue = { enqueueContactExport: vi.fn(async () => undefined) };
    service = new ContactExportService({
      contactExportRepository: repository as unknown as ContactExportRepository,
      organizationService:
        organizationService as unknown as ContactExportServiceDependencies['organizationService'],
      contactService:
        contactService as unknown as ContactExportServiceDependencies['contactService'],
      contactPropertyService:
        contactPropertyService as unknown as ContactExportServiceDependencies['contactPropertyService'],
      objectStorage: storage,
      exportQueue: exportQueue as unknown as ContactExportQueuePort,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** The text of the one stored file. */
  function storedCsv(): string {
    const stored = storage.putObject.mock.calls[0]?.[0];
    if (stored === undefined) throw new Error('no file was stored');
    return stored.body.toString('utf8');
  }

  describe('requestExport (RC-7)', () => {
    it('refuses a requester whose user is gone with 404, reading no account and storing nothing', async () => {
      organizationService.resolveUserInternalIdByPublicId.mockResolvedValueOnce(null);

      await expect(service.requestExport({ caller, input: wholeAccount })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      expect(repository.findChannelAccount).not.toHaveBeenCalled();
      expect(repository.insert).not.toHaveBeenCalled();
      expect(exportQueue.enqueueContactExport).not.toHaveBeenCalled();
    });

    it("checks a filter against the account's internal id and the caller before anything is stored; a refused filter stores nothing, named ids check none", async () => {
      const filter = { tags: 'vip' } as ContactExportCreateInput['filter'];
      const refusal = new ValidationError('errors:invalidInput');
      contactService.checkExportFilter.mockRejectedValueOnce(refusal);

      await expect(
        service.requestExport({ caller, input: { ...wholeAccount, filter } }),
      ).rejects.toBe(refusal);

      expect(contactService.checkExportFilter).toHaveBeenCalledExactlyOnceWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        filter,
        userPublicId: USER_PUBLIC_ID,
      });
      expect(repository.findRunning).not.toHaveBeenCalled();
      expect(repository.insert).not.toHaveBeenCalled();

      const named = await service.requestExport({
        caller,
        input: { ...wholeAccount, contactPublicIds: [generatePublicId('contact')] },
      });

      expect(named.isCreated).toBe(true);
      expect(contactService.checkExportFilter).toHaveBeenCalledTimes(1);
    });

    it('answers the winner of a lost race on the one-running index (23505), re-read in a fresh unit, and queues nothing (CE3)', async () => {
      const winner = exportRow({
        public_id: generatePublicId('contactExport'),
        status: 'processing',
      });
      repository.insert.mockRejectedValueOnce(uniqueViolation());
      repository.findRunning.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);

      const result = await service.requestExport({ caller, input: wholeAccount });

      expect(result.isCreated).toBe(false);
      expect(result.contactExport).toMatchObject({
        id: winner.public_id,
        channel_account_id: ACCOUNT_PUBLIC_ID,
        status: 'processing',
      });
      expect(vi.mocked(withAppDatabaseContext)).toHaveBeenCalledTimes(2);
      expect(repository.findRunning).toHaveBeenLastCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
        requestedByUserId: REQUESTER_ID,
      });
      expect(exportQueue.enqueueContactExport).not.toHaveBeenCalled();
    });

    it('rethrows the unique violation when nothing is running after the race, and any other insert error without a second read', async () => {
      const violation = uniqueViolation();
      repository.insert.mockRejectedValueOnce(violation);

      await expect(service.requestExport({ caller, input: wholeAccount })).rejects.toBe(violation);
      expect(repository.findRunning).toHaveBeenCalledTimes(2);

      repository.findRunning.mockClear();
      const outage = new Error('connection terminated');
      repository.insert.mockRejectedValueOnce(outage);

      await expect(service.requestExport({ caller, input: wholeAccount })).rejects.toBe(outage);
      expect(repository.findRunning).toHaveBeenCalledTimes(1);
      expect(exportQueue.enqueueContactExport).not.toHaveBeenCalled();
    });
  });

  describe('getExport (RC-8)', () => {
    it('answers 404 contact_export_not_found for a requester whose user is gone, reading no export', async () => {
      organizationService.resolveUserInternalIdByPublicId.mockResolvedValueOnce(null);

      await expect(
        service.getExport({ caller, contactExportPublicId: EXPORT_PUBLIC_ID }),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'contact_export_not_found' });
      expect(repository.findForRequester).not.toHaveBeenCalled();
    });

    it('answers a failed export as it is: no stale check, no link, nothing queued', async () => {
      repository.findForRequester.mockResolvedValueOnce({
        ...exportRow({
          status: 'failed',
          error_code: 'storage_failed',
          failed_at: new Date('2026-12-14T10:05:00.000Z'),
        }),
        channel_account_public_id: ACCOUNT_PUBLIC_ID,
      });

      const read = await service.getExport({ caller, contactExportPublicId: EXPORT_PUBLIC_ID });

      expect(read).toEqual({
        isDownloadUrlMinted: false,
        contactExport: expect.objectContaining({
          id: EXPORT_PUBLIC_ID,
          status: 'failed',
          error_code: 'storage_failed',
          failed_at: '2026-12-14T10:05:00.000Z',
          download_url: null,
        }),
      });
      expect(repository.findForRequester).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactExportPublicId: EXPORT_PUBLIC_ID,
        requestedByUserId: REQUESTER_ID,
      });
      expect(repository.failStale).not.toHaveBeenCalled();
      expect(repository.requeueStale).not.toHaveBeenCalled();
      expect(storage.createPresignedDownloadUrl).not.toHaveBeenCalled();
      expect(exportQueue.enqueueContactExport).not.toHaveBeenCalled();
    });

    it('answers a stale export given up as export_stuck without trying a re-queue or queuing a build (CE9)', async () => {
      repository.findForRequester.mockResolvedValueOnce({
        ...exportRow({ attempt_count: 3 }),
        channel_account_public_id: ACCOUNT_PUBLIC_ID,
      });
      repository.failStale.mockResolvedValueOnce(
        exportRow({
          attempt_count: 3,
          status: 'failed',
          error_code: 'export_stuck',
          failed_at: new Date('2026-12-14T10:10:00.000Z'),
        }),
      );

      const read = await service.getExport({ caller, contactExportPublicId: EXPORT_PUBLIC_ID });

      expect(read.contactExport).toMatchObject({ status: 'failed', error_code: 'export_stuck' });
      expect(repository.failStale).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactExportId: 51,
      });
      expect(repository.requeueStale).not.toHaveBeenCalled();
      expect(exportQueue.enqueueContactExport).not.toHaveBeenCalled();
    });

    it('queues a re-queued export under its new attempt, naming the caller, and still answers when the queue add fails (logged, never thrown)', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
      repository.findForRequester.mockResolvedValueOnce({
        ...exportRow({ status: 'processing', processing_started_at: new Date() }),
        channel_account_public_id: ACCOUNT_PUBLIC_ID,
      });
      repository.requeueStale.mockResolvedValueOnce(exportRow({ attempt_count: 2 }));
      exportQueue.enqueueContactExport.mockRejectedValueOnce(new Error('redis down'));

      const read = await service.getExport({ caller, contactExportPublicId: EXPORT_PUBLIC_ID });

      expect(read).toMatchObject({
        isDownloadUrlMinted: false,
        contactExport: { status: 'pending' },
      });
      expect(exportQueue.enqueueContactExport).toHaveBeenCalledExactlyOnceWith({
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        contactExportPublicId: EXPORT_PUBLIC_ID,
        requesterUserPublicId: USER_PUBLIC_ID,
        attemptNumber: 2,
      });
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ contactExportPublicId: EXPORT_PUBLIC_ID, error_name: 'Error' }),
        'app.contact_export.enqueue_failed',
      );
    });
  });

  describe('buildExport (WC-5)', () => {
    const buildExport = () =>
      service.buildExport({ scope: caller.scope, contactExportPublicId: EXPORT_PUBLIC_ID });

    it("skips the build when the export's account is gone after the claim: no columns, no page, no file", async () => {
      repository.findChannelAccountById.mockResolvedValueOnce(null);

      await expect(buildExport()).resolves.toEqual({ kind: 'skipped' });

      expect(repository.findChannelAccountById).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        channelAccountId: CHANNEL_ACCOUNT_ID,
      });
      expect(contactPropertyService.listPropertyColumns).not.toHaveBeenCalled();
      expect(contactService.readExportPage).not.toHaveBeenCalled();
      expect(storage.putObject).not.toHaveBeenCalled();
    });

    it("writes a one_of value as its option's label, an unknown option as stored and a missing value as an empty cell — and reads for nobody once the requester is deleted", async () => {
      repository.claimForBuild.mockResolvedValueOnce(
        exportRow({ status: 'processing', requested_by_user_id: null }),
      );
      contactPropertyService.listPropertyColumns.mockResolvedValueOnce([
        {
          key: 'tier',
          label: 'Tier',
          type: 'one_of',
          options: [{ value: 'gold', label: 'Gold' }],
        },
        { key: 'city', label: 'City', type: 'text', options: null },
      ]);
      contactService.readExportPage.mockResolvedValueOnce({
        contacts: [
          pageContact({ id: 1, username: 'alice' }),
          pageContact({ id: 2, username: 'bob' }),
        ],
        lastContactId: 2,
      });
      contactPropertyService.listValuesForContacts.mockResolvedValueOnce(
        new Map([
          [1, { tier: 'gold', city: 'Oslo' }],
          [2, { tier: 'retired' }],
        ]),
      );

      const outcome = await buildExport();

      expect(organizationService.resolveUserPublicIdByInternalId).not.toHaveBeenCalled();
      expect(contactService.readExportPage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          requesterUserPublicId: '',
          afterContactId: 0,
          requestedAt: expect.any(Date),
        }),
      );
      expect(contactPropertyService.listValuesForContacts).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactIds: [1, 2],
      });
      const times = '2026-03-01T10:00:00.000Z,2026-03-05T12:00:00.000Z';
      expect(storedCsv()).toBe(
        [
          `﻿${[...CONTACT_EXPORT_FIXED_COLUMNS, 'Tier', 'City'].join(',')}`,
          `alice,,,,,,,,,${times},0,0,0,Gold,Oslo`,
          `bob,,,,,,,,,${times},0,0,0,retired,`,
          '',
        ].join('\r\n'),
      );
      expect(outcome).toMatchObject({ kind: 'completed', rowCount: 2, isTruncated: false });
    });

    /** Builds one contact's file from `[label, value]` columns keyed `property`, `property_2`, … */
    async function buildWithLabels(labelled: ReadonlyArray<readonly [string, string]>) {
      const keyOf = (index: number) => (index === 0 ? 'property' : `property_${index + 1}`);
      contactPropertyService.listPropertyColumns.mockResolvedValueOnce(
        labelled.map(([label], index) => ({
          key: keyOf(index),
          label,
          type: 'text',
          options: null,
        })),
      );
      contactService.readExportPage.mockResolvedValueOnce({
        contacts: [pageContact({ id: 1, username: 'alice' })],
        lastContactId: 1,
      });
      contactPropertyService.listValuesForContacts.mockResolvedValueOnce(
        new Map([
          [1, Object.fromEntries(labelled.map(([, value], index) => [keyOf(index), value]))],
        ]),
      );
      await buildExport();
      const [headers = [], alice = []] = parseCsv(storedCsv().replace(/^\uFEFF/, ''));
      return {
        headers: headers.slice(CONTACT_EXPORT_FIXED_COLUMNS.length),
        values: alice.slice(CONTACT_EXPORT_FIXED_COLUMNS.length),
        fixedHeaders: headers.slice(0, CONTACT_EXPORT_FIXED_COLUMNS.length),
      };
    }

    it("heads each property's column with its name as the app shows it — Gujarati, Hindi, emoji and English — over its own values, after one byte-order mark (bug 51)", async () => {
      const file = await buildWithLabels([
        ['શહેર', 'સુરત'],
        ['जन्मदिन', '15 जनवरी'],
        ['Mood 🎉', '😀'],
        ['City', 'Oslo'],
      ]);

      expect(file.fixedHeaders).toEqual([...CONTACT_EXPORT_FIXED_COLUMNS]);
      expect(file.headers).toEqual(['શહેર', 'जन्मदिन', 'Mood 🎉', 'City']);
      expect(file.values).toEqual(['સુરત', '15 जनवरी', '😀', 'Oslo']);
      const body = storage.putObject.mock.calls[0]?.[0].body as Buffer;
      expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(body.indexOf(Buffer.from([0xef, 0xbb, 0xbf]), 3)).toBe(-1);
    });

    it("numbers a repeated name, a fixed column's included, and never mixes the values (bug 51)", async () => {
      const file = await buildWithLabels([
        ['City', 'first'],
        ['city', 'second'],
        ['City (2)', 'third'],
        ['Email', 'fourth'],
      ]);

      expect(file.headers).toEqual(['City', 'city (3)', 'City (2)', 'Email (2)']);
      expect(file.values).toEqual(['first', 'second', 'third', 'fourth']);
    });

    it('quotes a name with a comma, a quote or a line break and defuses one that starts like a formula, as it does a cell (bug 51)', async () => {
      const file = await buildWithLabels([
        ['Size, "EU"', 'first'],
        ['Two\nlines', 'second'],
        ['=SUM(A1)', 'third'],
        ['+Plus', 'fourth'],
        ['-Minus', 'fifth'],
        ['@At', 'sixth'],
      ]);

      expect(storedCsv()).toContain(',"Size, ""EU""","Two\nlines",\'=SUM(A1),\'+Plus,');
      expect(file.headers).toEqual([
        'Size, "EU"',
        'Two\nlines',
        "'=SUM(A1)",
        "'+Plus",
        "'-Minus",
        "'@At",
      ]);
      expect(file.values).toEqual(['first', 'second', 'third', 'fourth', 'fifth', 'sixth']);
    });

    it('keeps a property keyed like an inherited object member empty for a contact without it', async () => {
      contactPropertyService.listPropertyColumns.mockResolvedValueOnce([
        { key: 'constructor', label: 'Builder', type: 'text', options: null },
      ]);
      contactService.readExportPage.mockResolvedValueOnce({
        contacts: [pageContact({ id: 1, username: 'alice' })],
        lastContactId: 1,
      });

      await buildExport();

      const [headers = [], alice = []] = parseCsv(storedCsv());
      expect(headers.at(-1)).toBe('Builder');
      expect(alice.at(-1)).toBe('');
    });

    it.each([
      ['@shop.owner', 'contacts-shop.owner-2026-12-14.csv'],
      ['@Café & Co!', 'contacts-CafCo-2026-12-14.csv'],
      ['@ ✨ ', `contacts-${ACCOUNT_PUBLIC_ID}-2026-12-14.csv`],
    ])(
      'names the file of account %s as %s — letters, digits, . and _ only, else its cha_ id',
      async (displayName, fileName) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-14T23:30:00.000Z'));
        repository.findChannelAccountById.mockResolvedValueOnce({
          ...account,
          display_name: displayName,
        });

        await buildExport();

        expect(repository.complete).toHaveBeenCalledWith(
          expect.objectContaining({ fileName, attemptCount: 1, rowCount: 0 }),
        );
      },
    );

    it('deletes the stored file and rethrows when the completing unit fails, logging a delete that did not happen', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const commitFailure = new Error('commit failed');
      repository.complete.mockRejectedValueOnce(commitFailure);
      storage.deleteObject.mockResolvedValueOnce({ kind: 'failed', circuitOpen: false });

      await expect(buildExport()).rejects.toBe(commitFailure);

      expect(storage.putObject).toHaveBeenCalledOnce();
      expect(storage.deleteObject).toHaveBeenCalledExactlyOnceWith(S3_KEY);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ contactExportPublicId: EXPORT_PUBLIC_ID }),
        'app.contact_export.complete_object_delete_failed',
      );
    });

    it('ends superseded, storing no file, when the claim was lost before an unreadable selection could fail it', async () => {
      contactService.readExportPage.mockResolvedValueOnce('unreadable');
      repository.fail.mockResolvedValueOnce(false);

      await expect(buildExport()).resolves.toEqual({ kind: 'superseded' });

      expect(repository.fail).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        contactExportId: 51,
        attemptCount: 1,
        errorCode: 'selection_invalid',
      });
      expect(storage.putObject).not.toHaveBeenCalled();
    });
  });
});
