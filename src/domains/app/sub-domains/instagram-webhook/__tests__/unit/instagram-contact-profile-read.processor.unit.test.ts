import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/infrastructure/database/contexts/database-context.js', () => ({
  PRINCIPAL_SCOPE: {
    JOB: (identity: Record<string, string>) => ({ ...identity, source: 'job' }),
  },
  withAppDatabaseContext: ({ callback }: { callback: (databaseHandle: unknown) => unknown }) =>
    callback({}),
}));

vi.mock('@/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.js', () => ({
  enqueueInstagramTask: vi.fn(),
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { readMetaGraphErrorResponse } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { createInstagramContactProfileReadTaskHandler } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-contact-profile-read.processor.js';

/**
 * A new contact's name and photo lookup with Meta and the database stubbed: what a refused lookup
 * writes to the log. Against Postgres: contact's `__tests__/integration/contact.integration.test.ts`.
 */

const ORGANIZATION_PUBLIC_ID = 'org_acmeshop00000000000001';
const ACCOUNT_PUBLIC_ID = 'cha_acmeshop00000000000001';
const CONTACT_PUBLIC_ID = 'con_acmeshop00000000000001';
const PERSON_ID = '9988776655443322';

const recordContactProfile = vi.fn();
const readProfile = vi.fn();

function readRefusedProfile() {
  const handler = createInstagramContactProfileReadTaskHandler({
    services: {
      instagramAccountService: {
        findWebhookProcessingAccount: vi.fn().mockResolvedValue({
          encryptedAccessToken: 'v1:stored-token-ciphertext',
          instagramAccount: { organizationId: 7 },
        }),
      },
      contactService: {
        findLiveContactByPublicId: vi
          .fn()
          .mockResolvedValue({ id: 21, instagram_user_id: PERSON_ID }),
        recordContactProfile,
      },
    } as never,
    readProfile,
  });
  return handler.run({
    organizationPublicId: ORGANIZATION_PUBLIC_ID,
    taskInput: { channelAccountPublicId: ACCOUNT_PUBLIC_ID, contactPublicId: CONTACT_PUBLIC_ID },
    context: {
      jobId: 'contact-profile-1',
      runInDatabaseSlot: (callback) => callback(),
      returnTicket: () => Promise.reject(new Error('not returned')),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the contact profile read Meta refuses', () => {
  it("logs Meta's status and codes, never the person's id or Meta's text, and finishes", async () => {
    readProfile.mockRejectedValue(
      readMetaGraphErrorResponse({
        httpStatus: 403,
        body: JSON.stringify({
          error: { message: `User ${PERSON_ID} did not consent`, code: 230, error_subcode: 2018 },
        }),
        retryAfterHeader: null,
      }),
    );

    await readRefusedProfile();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      {
        jobId: 'contact-profile-1',
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        channelAccountPublicId: ACCOUNT_PUBLIC_ID,
        errorName: 'MetaGraphApiError',
        failure: 'auth (code 230, subcode 2018, HTTP 403)',
      },
      'app.instagram_webhook.contact_profile_read_failed',
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(PERSON_ID);
    expect(recordContactProfile).not.toHaveBeenCalled();
  });
});
