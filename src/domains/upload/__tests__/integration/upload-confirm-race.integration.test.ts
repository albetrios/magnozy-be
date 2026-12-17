import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import {
  getOperatorDatabase,
  waitForLockWait,
  withOperatorTransaction,
} from '@/tests/helpers/operator-database.js';
import { getDefaultS3ObjectStorageAdapter } from '@/infrastructure/storage/s3-adapter.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { ExternalServiceError } from '@/infrastructure/outbound/index.js';
import { uploads } from '@/domains/upload/upload.schema.js';
import { stripPendingObjectKeyPrefix } from '@/domains/upload/upload.constants.js';

/** The declared size of every upload here; the stored bytes match it. */
const FILE_SIZE = 1024;

/** A PNG body of {@link FILE_SIZE} bytes — its signature first, so the magic-byte check accepts it. */
const PNG_BODY = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(FILE_SIZE - 8),
]);

/** A promise with its resolver — the gates that hold one request at a chosen point. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** One stored object of the in-memory bucket. */
interface StoredObject {
  body: Buffer;
  contentType: string;
  eTag: string;
}

/**
 * The confirm and delete races of edge-case run #11 and #29, over HTTP on the real database: two
 * requests run together, and the storage double holds one of them at the exact point the run
 * caught it, so the interleaving is the reported one every time.
 *
 * The double is {@link createObjectStoragePortMock} backed by a key → object map, spied onto the
 * default S3 adapter the upload container is built on (as `upload.integration.test.ts` does) — so a
 * test can read what is left in the bucket. Presigning stays real (it signs locally).
 */
describe('Upload confirm and delete races — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** An in-memory bucket behind the storage calls confirm and delete make. */
  function useInMemoryBucket() {
    const objects = new Map<string, StoredObject>();
    let eTagSequence = 0;
    const storage = createObjectStoragePortMock({
      verifyUploadedObject: vi.fn<ObjectStoragePort['verifyUploadedObject']>(
        async ({ key, expected }) => {
          const object = objects.get(key);
          if (!object) return { kind: 'rejected', reason: 'not_found' };
          if (object.body.length !== expected.contentLength) {
            return { kind: 'rejected', reason: 'content_length_mismatch' };
          }
          return {
            kind: 'verified',
            metadata: { contentType: object.contentType, contentLength: object.body.length },
          };
        },
      ),
      getObjectFirstBytes: vi.fn<ObjectStoragePort['getObjectFirstBytes']>(
        async ({ key, byteCount }) => {
          const object = objects.get(key);
          if (!object) return null;
          return {
            body: object.body.subarray(0, byteCount),
            contentType: object.contentType,
            eTag: object.eTag,
          };
        },
      ),
      copyObject: vi.fn<ObjectStoragePort['copyObject']>(
        async ({ sourceKey, destinationKey, contentType, sourceETag }) => {
          const source = objects.get(sourceKey);
          // S3 answers NoSuchKey; the adapter throws it as a storage failure.
          if (!source) {
            throw new ExternalServiceError({
              integration: 's3',
              category: 'http_4xx',
              status: 404,
            });
          }
          if (sourceETag !== undefined && sourceETag !== source.eTag) {
            return { kind: 'source_changed' };
          }
          objects.set(destinationKey, { ...source, contentType });
          return { kind: 'copied' };
        },
      ),
      deleteObject: vi.fn<ObjectStoragePort['deleteObject']>(async (key) => {
        objects.delete(key);
        return { kind: 'deleted' };
      }),
    });
    const adapter = getDefaultS3ObjectStorageAdapter();
    vi.spyOn(adapter, 'verifyUploadedObject').mockImplementation(storage.verifyUploadedObject);
    vi.spyOn(adapter, 'getObjectFirstBytes').mockImplementation(storage.getObjectFirstBytes);
    vi.spyOn(adapter, 'copyObject').mockImplementation(storage.copyObject);
    vi.spyOn(adapter, 'deleteObject').mockImplementation(storage.deleteObject);
    const putObject = (key: string): void => {
      eTagSequence += 1;
      objects.set(key, {
        body: PNG_BODY,
        contentType: 'image/png',
        eTag: `"etag-${eTagSequence}"`,
      });
    };
    return { objects, storage, putObject };
  }

  /** Creates an avatar upload over HTTP and stores its bytes at the pending key, as a client does. */
  async function createUploadedAvatar(options: {
    token: string;
    putObject: (key: string) => void;
  }): Promise<{ uploadPublicId: string; pendingKey: string; finalKey: string }> {
    const create = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/uploads'),
      token: options.token,
      payload: {
        purpose: 'avatar',
        for: 'user',
        content_type: 'image/png',
        file_name: 'avatar.png',
        file_size: FILE_SIZE,
      },
    });
    expect(create.statusCode, create.body).toBe(200);
    const uploadPublicId = (create.json() as { data: { id: string } }).data.id;
    const [row] = await getOperatorDatabase()
      .select({ file_key: uploads.file_key })
      .from(uploads)
      .where(eq(uploads.public_id, uploadPublicId));
    const pendingKey = row!.file_key;
    options.putObject(pendingKey);
    return { uploadPublicId, pendingKey, finalKey: stripPendingObjectKeyPrefix(pendingKey) };
  }

  async function readUploadRow(uploadPublicId: string) {
    const [row] = await getOperatorDatabase()
      .select({
        status: uploads.status,
        file_key: uploads.file_key,
        deleted_at: uploads.deleted_at,
      })
      .from(uploads)
      .where(eq(uploads.public_id, uploadPublicId));
    return row;
  }

  // #11: the app sent confirm twice, 30-55 ms apart. The second found the pending object the first
  // had already published and deleted, answered "could not be verified" and saved the upload as
  // FAILED for good.
  it('two confirms sent at once both answer OK with the same body, and the upload ends confirmed', async () => {
    const { objects, storage, putObject } = useInMemoryBucket();
    const user = await createTestUser();
    const token = await generateTestToken({ userId: user.public_id });
    const { uploadPublicId, pendingKey, finalKey } = await createUploadedAvatar({
      token,
      putObject,
    });

    // The first confirm to check the object waits until the second has loaded the PENDING row
    // and reached its own check; the second checks only once the first has deleted the pending
    // object — the interleaving the run caught.
    const secondCheckReached = deferred();
    const pendingObjectDeleted = deferred();
    const checkObject = storage.verifyUploadedObject.getMockImplementation()!;
    let checks = 0;
    storage.verifyUploadedObject.mockImplementation(async (options) => {
      checks += 1;
      if (checks === 1) {
        await secondCheckReached.promise;
      } else {
        secondCheckReached.resolve();
        await pendingObjectDeleted.promise;
      }
      return checkObject(options);
    });
    const deleteObject = storage.deleteObject.getMockImplementation()!;
    storage.deleteObject.mockImplementation(async (key) => {
      const result = await deleteObject(key);
      if (key === pendingKey) pendingObjectDeleted.resolve();
      return result;
    });

    const confirm = () =>
      injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/uploads/${uploadPublicId}/confirm`),
        token,
        payload: {},
      });
    const [first, second] = await Promise.all([confirm(), confirm()]);

    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    expect((first.json() as { data: unknown }).data).toMatchObject({
      id: uploadPublicId,
      status: 'UPLOADED',
    });
    expect((second.json() as { data: unknown }).data).toEqual(
      (first.json() as { data: unknown }).data,
    );
    expect(checks).toBe(2);
    const row = await readUploadRow(uploadPublicId);
    expect(row).toMatchObject({ status: 'UPLOADED', file_key: finalKey, deleted_at: null });
    expect([...objects.keys()]).toEqual([finalKey]);
  });

  // #29: a delete ran while a confirm published the upload. The delete answered 204, but the
  // confirmed copy at the final key stayed in storage for good — delete removed the pending key
  // only. Both interleavings: the delete lands after the copy, or the copy lands after the
  // delete removed the keys.
  it.each([
    { copyLands: 'before the delete' as const },
    { copyLands: 'after the delete' as const },
  ])(
    'a delete racing a confirm answers 204 and leaves no object behind (the copy lands $copyLands)',
    async ({ copyLands }) => {
      const { objects, storage, putObject } = useInMemoryBucket();
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const { uploadPublicId } = await createUploadedAvatar({ token, putObject });

      // The confirm's copy waits for the delete to answer — its bytes written before the wait or
      // after it.
      const copyReached = deferred();
      const deleteAnswered = deferred();
      const copy = storage.copyObject.getMockImplementation()!;
      storage.copyObject.mockImplementation(async (options) => {
        copyReached.resolve();
        if (copyLands === 'before the delete') {
          const result = await copy(options);
          await deleteAnswered.promise;
          return result;
        }
        // In flight: the source is read now, the destination written once the delete is done.
        const source = objects.get(options.sourceKey);
        await deleteAnswered.promise;
        if (!source) return copy(options);
        objects.set(options.destinationKey, { ...source, contentType: options.contentType });
        return { kind: 'copied' };
      });

      const confirming = injectAuthenticated(app, {
        method: 'POST',
        url: testApiPath(`/uploads/${uploadPublicId}/confirm`),
        token,
        payload: {},
      });
      const deleting = (async () => {
        // Bounded by the confirm itself, so a confirm that never copies cannot hang the test.
        await Promise.race([copyReached.promise, confirming]);
        const response = await injectAuthenticated(app, {
          method: 'DELETE',
          url: testApiPath(`/uploads/${uploadPublicId}`),
          token,
        });
        deleteAnswered.resolve();
        return response;
      })();
      const [confirmResponse, deleteResponse] = await Promise.all([confirming, deleting]);

      expect(deleteResponse.statusCode, deleteResponse.body).toBe(204);
      // The upload was deleted while the confirm ran: not found, never a confirmed upload.
      expect(confirmResponse.statusCode, confirmResponse.body).toBe(404);
      const row = await readUploadRow(uploadPublicId);
      expect(row?.deleted_at).not.toBeNull();
      expect([...objects.keys()]).toEqual([]);
    },
  );

  it('a delete after a confirm removes the final copy', async () => {
    const { objects, putObject } = useInMemoryBucket();
    const user = await createTestUser();
    const token = await generateTestToken({ userId: user.public_id });
    const { uploadPublicId, finalKey } = await createUploadedAvatar({ token, putObject });

    const confirm = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath(`/uploads/${uploadPublicId}/confirm`),
      token,
      payload: {},
    });
    expect(confirm.statusCode, confirm.body).toBe(200);
    expect([...objects.keys()]).toEqual([finalKey]);

    const remove = await injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath(`/uploads/${uploadPublicId}`),
      token,
    });

    expect(remove.statusCode, remove.body).toBe(204);
    expect([...objects.keys()]).toEqual([]);
  });

  // D10's row lock itself: a delete queues behind whoever holds the upload row (a confirm settling
  // it), so it never tombstones a row mid-settle. Without `.for('update')` in
  // `UploadRepository.findByIdForUpdate` the delete would not wait, and this test fails.
  it('a delete waits on the upload row lock and settles only once the holder commits', async () => {
    const { objects, putObject } = useInMemoryBucket();
    const user = await createTestUser();
    const token = await generateTestToken({ userId: user.public_id });
    const { uploadPublicId } = await createUploadedAvatar({ token, putObject });

    const holderLocked = deferred();
    const holderMayCommit = deferred();
    const holder = withOperatorTransaction(async (transaction) => {
      await transaction`SELECT id FROM upload.uploads WHERE public_id = ${uploadPublicId} FOR UPDATE`;
      holderLocked.resolve();
      await holderMayCommit.promise;
    });
    await Promise.race([holderLocked.promise, holder]);

    let removeSettled = false;
    const remove = injectAuthenticated(app, {
      method: 'DELETE',
      url: testApiPath(`/uploads/${uploadPublicId}`),
      token,
    }).finally(() => {
      removeSettled = true;
    });
    try {
      await waitForLockWait({
        tableName: 'uploads',
        statementPatterns: ['%for update%'],
        failureMessage: 'the delete never waited on the upload row lock',
      });
      expect(removeSettled).toBe(false);
      expect((await readUploadRow(uploadPublicId))?.deleted_at).toBeNull();
    } finally {
      // Released on every path, so a failed wait never leaves the row locked for the clean-up.
      holderMayCommit.resolve();
    }
    await holder;

    const response = await remove;
    expect(response.statusCode, response.body).toBe(204);
    expect((await readUploadRow(uploadPublicId))?.deleted_at).not.toBeNull();
    expect([...objects.keys()]).toEqual([]);
  });
});
