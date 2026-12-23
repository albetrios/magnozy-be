import { beforeEach, describe, expect, it } from 'vitest';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { UploadRepository } from '@/domains/upload/upload.repository.js';
import { UploadService } from '@/domains/upload/upload.service.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { PRESIGNED_URL_EXPIRY_SECONDS, UPLOAD_STATUS } from '@/domains/upload/upload.constants.js';

type TestOrganization = Awaited<ReturnType<typeof createTestOrganization>>;

/**
 * `UploadService.createInboundMessageFileReadUrls` — the viewing links of a conversation's files
 * (route 164): a contact's copied file and, since fix-inbox-truth-and-handover IF1 (bug #3), the
 * file the team itself sent; never another purpose's or another organization's.
 */
describe('UploadService.createInboundMessageFileReadUrls (database)', () => {
  const repository = new UploadRepository();
  const objectStorage = createObjectStoragePortMock();
  const organizationsByPublicId = new Map<string, TestOrganization>();
  const organizationService = {
    findOrganizationByPublicId: async (publicId: string) =>
      organizationsByPublicId.get(publicId) ?? null,
  } as unknown as OrganizationService;
  const service = new UploadService(
    repository,
    {} as UserService,
    organizationService,
    objectStorage,
  );

  let ownerId: number;
  let organization: TestOrganization;
  let otherOrganization: TestOrganization;

  beforeEach(async () => {
    await cleanupDatabase();
    organizationsByPublicId.clear();
    const owner = await createTestUser({ email: 'file-link-owner@example.com' });
    const otherOwner = await createTestUser({ email: 'file-link-other@example.com' });
    ownerId = owner.id;
    organization = await createTestOrganization({ ownerUserId: owner.id });
    otherOrganization = await createTestOrganization({ ownerUserId: otherOwner.id });
    organizationsByPublicId.set(organization.public_id, organization);
    organizationsByPublicId.set(otherOrganization.public_id, otherOrganization);
  });

  async function insertUpload(options: {
    owner: TestOrganization;
    keyPrefix: string;
    status: string;
  }) {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: options.owner.public_id }),
      callback: () =>
        repository.create({
          user_id: ownerId,
          organization_id: options.owner.id,
          file_name: 'photo.png',
          file_key: `${options.keyPrefix}/${options.owner.public_id}/photo.png`,
          mime_type: 'image/png',
          file_size: 2048,
          storage_provider: 's3',
          bucket: 'test-bucket',
          status: options.status,
        }),
    });
  }

  function links(uploadPublicIds: readonly string[]) {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
      callback: () =>
        service.createInboundMessageFileReadUrls({
          organizationId: organization.id,
          organizationPublicId: organization.public_id,
          uploadPublicIds,
        }),
    });
  }

  it.each(['instagram-inbound-media', 'message-media'])(
    'links a confirmed %s file',
    async (keyPrefix) => {
      const row = await insertUpload({
        owner: organization,
        keyPrefix,
        status: UPLOAD_STATUS.UPLOADED,
      });

      expect(await links([row.public_id])).toEqual(new Map([[row.public_id, expect.any(String)]]));
      expect(objectStorage.createPresignedDownloadUrl).toHaveBeenCalledWith({
        key: row.file_key,
        expiresInSeconds: PRESIGNED_URL_EXPIRY_SECONDS,
        fileName: 'photo.png',
      });
    },
  );

  it('gives no link to another purpose’s file, a file not confirmed, or a key outside the organization', async () => {
    const inOrganization = { owner: organization, status: UPLOAD_STATUS.UPLOADED };
    const rows = [
      await insertUpload({ ...inOrganization, keyPrefix: 'organization-files' }),
      await insertUpload({ ...inOrganization, keyPrefix: 'message-media-other' }),
      await insertUpload({
        ...inOrganization,
        keyPrefix: `message-media/${otherOrganization.public_id}`,
      }),
      await insertUpload({
        owner: organization,
        keyPrefix: 'message-media',
        status: UPLOAD_STATUS.PENDING,
      }),
    ];

    expect(await links(rows.map((row) => row.public_id))).toEqual(new Map());
  });

  it('gives no link to another organization’s message file', async () => {
    const row = await insertUpload({
      owner: otherOrganization,
      keyPrefix: 'message-media',
      status: UPLOAD_STATUS.UPLOADED,
    });

    expect(await links([row.public_id])).toEqual(new Map());
  });
});
