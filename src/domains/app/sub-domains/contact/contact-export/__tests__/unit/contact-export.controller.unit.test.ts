import type { FastifyReply, FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '@/shared/errors/index.js';
import { createContactExportController } from '@/domains/app/sub-domains/contact/contact-export/contact-export.controller.js';
import type { ContactExportService } from '@/domains/app/sub-domains/contact/contact-export/contact-export.service.js';
import type { ContactExportOutput } from '@/domains/app/sub-domains/contact/contact-export/contact-export.types.js';
import { attachPrincipalScope } from '@/tests/helpers/principal-scope.helper.js';

/**
 * The contact export handlers (feat-audience routes-final § 1.D, RC-7 and RC-8, CEC6) with the
 * service faked: the caller they relay (the organization scope and the signed-in user — an API key
 * is refused), the strict body and the path id checked before the service, the answer's shape, and
 * the two audit entries — `app.contact_export.create` only when the export was created, and
 * `app.contact_export.url_minted` only when a download link was minted.
 */

const ORGANIZATION_PUBLIC_ID = generatePublicId('organization');
const USER_PUBLIC_ID = generatePublicId('user');
const API_KEY_PUBLIC_ID = generatePublicId('organizationApiKey');
const ACCOUNT_PUBLIC_ID = generatePublicId('channelAccount');
const CONTACT_PUBLIC_ID = generatePublicId('contact');
const EXPORT_PUBLIC_ID = generatePublicId('contactExport');

const reply = {} as FastifyReply;

/** The Contact export object as the service answers it. */
function exportOutput(overrides: Partial<ContactExportOutput> = {}): ContactExportOutput {
  return {
    id: EXPORT_PUBLIC_ID,
    channel_account_id: ACCOUNT_PUBLIC_ID,
    status: 'pending',
    row_count: null,
    is_truncated: false,
    file_name: null,
    byte_size: null,
    download_url: null,
    download_url_expires_at: null,
    expires_at: '2026-12-15T10:00:00.000Z',
    error_code: null,
    created_at: '2026-12-14T10:00:00.000Z',
    completed_at: null,
    failed_at: null,
    ...overrides,
  };
}

/** RC-8's request — the `{contact_export_id}` path parameter. */
type ExportReadRequest = FastifyRequest<{ Params: { contact_export_id: string } }>;

describe('createContactExportController', () => {
  const service = { requestExport: vi.fn(), getExport: vi.fn() };
  const recordAudit = vi.fn();
  const controller = createContactExportController(service as unknown as ContactExportService);

  function mockRequest(overrides: Partial<FastifyRequest> = {}): ExportReadRequest {
    return attachPrincipalScope({
      auth: {
        kind: 'user',
        userId: USER_PUBLIC_ID,
        role: 'user',
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
      },
      params: { contact_export_id: EXPORT_PUBLIC_ID },
      query: {},
      body: { channel_account_id: ACCOUNT_PUBLIC_ID },
      headers: { 'user-agent': 'vitest' },
      ip: '203.0.113.7',
      id: 'request-id',
      server: { auditDomain: { auditService: { record: recordAudit } } },
      log: { warn: vi.fn(), error: vi.fn() },
      ...overrides,
    } as unknown as FastifyRequest) as ExportReadRequest;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    recordAudit.mockResolvedValue(undefined);
    service.requestExport.mockResolvedValue({ contactExport: exportOutput(), isCreated: true });
    service.getExport.mockResolvedValue({
      contactExport: exportOutput(),
      isDownloadUrlMinted: false,
    });
  });

  describe('createContactExport (RC-7)', () => {
    it('relays the organization scope, the signed-in user and the parsed body, and answers the export', async () => {
      const response = await controller.createContactExport(mockRequest(), reply);

      expect(service.requestExport).toHaveBeenCalledWith({
        caller: {
          scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
          userPublicId: USER_PUBLIC_ID,
        },
        input: {
          channelAccountPublicId: ACCOUNT_PUBLIC_ID,
          contactPublicIds: null,
          filter: null,
        },
      });
      expect(response).toEqual({ data: exportOutput(), meta: { request_id: 'request-id' } });
    });

    it.each([
      ['account', {}],
      ['ids', { contact_ids: [CONTACT_PUBLIC_ID] }],
      ['filter', { filter: { tags: 'vip' } }],
    ])(
      'records one INFO create entry after the work, naming the export, its account and the %s selection',
      async (selection, narrowing) => {
        await controller.createContactExport(
          mockRequest({ body: { channel_account_id: ACCOUNT_PUBLIC_ID, ...narrowing } }),
          reply,
        );

        expect(recordAudit).toHaveBeenCalledExactlyOnceWith({
          actorUserPublicId: USER_PUBLIC_ID,
          action: 'app.contact_export.create',
          resource_type: 'contact_export',
          organization_public_id: ORGANIZATION_PUBLIC_ID,
          severity: 'INFO',
          metadata: {
            contact_export_public_id: EXPORT_PUBLIC_ID,
            channel_account_public_id: ACCOUNT_PUBLIC_ID,
            selection,
          },
          ip_address: '203.0.113.7',
          user_agent: 'vitest',
        });
        expect(service.requestExport.mock.invocationCallOrder[0]).toBeLessThan(
          recordAudit.mock.invocationCallOrder[0] as number,
        );
      },
    );

    it("answers the requester's running export without a create entry (CE3)", async () => {
      const running = exportOutput({ status: 'processing' });
      service.requestExport.mockResolvedValue({ contactExport: running, isCreated: false });

      const response = await controller.createContactExport(mockRequest(), reply);

      expect(response.data).toEqual(running);
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it.each([
      [
        'both contact_ids and filter',
        { contact_ids: [CONTACT_PUBLIC_ID], filter: { tags: 'vip' } },
      ],
      ['a repeated contact id', { contact_ids: [CONTACT_PUBLIC_ID, CONTACT_PUBLIC_ID] }],
      ['an empty contact_ids', { contact_ids: [] }],
      ['an unknown field', { format: 'xlsx' }],
      ['a malformed channel_account_id', { channel_account_id: 'iga_nope' }],
    ])('refuses a body with %s before the service and records nothing', async (_case, change) => {
      await expect(
        controller.createContactExport(
          mockRequest({ body: { channel_account_id: ACCOUNT_PUBLIC_ID, ...change } }),
          reply,
        ),
      ).rejects.toBeInstanceOf(ValidationError);

      expect(service.requestExport).not.toHaveBeenCalled();
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('refuses an organization API key with 401 — an export needs a user (CE2)', async () => {
      await expect(
        controller.createContactExport(
          mockRequest({
            auth: {
              kind: 'apiKey',
              apiKeyPublicId: API_KEY_PUBLIC_ID,
              apiKeyScopes: [],
              organizationPublicId: ORGANIZATION_PUBLIC_ID,
            },
          } as never),
          reply,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      expect(service.requestExport).not.toHaveBeenCalled();
    });

    it("passes the service's refusal through and records nothing", async () => {
      const refusal = new NotFoundError('Channel account').withReason('channel_account_not_found');
      service.requestExport.mockRejectedValue(refusal);

      await expect(controller.createContactExport(mockRequest(), reply)).rejects.toBe(refusal);
      expect(recordAudit).not.toHaveBeenCalled();
    });
  });

  describe('getContactExport (RC-8)', () => {
    it('relays the caller and the path id, and answers the export without an entry when no link was minted', async () => {
      const response = await controller.getContactExport(mockRequest(), reply);

      expect(service.getExport).toHaveBeenCalledWith({
        caller: {
          scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
          userPublicId: USER_PUBLIC_ID,
        },
        contactExportPublicId: EXPORT_PUBLIC_ID,
      });
      expect(response).toEqual({ data: exportOutput(), meta: { request_id: 'request-id' } });
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('records one url_minted entry naming the export when the read minted a download link (CE6)', async () => {
      const completed = exportOutput({
        status: 'completed',
        download_url: 'https://presigned.example/download',
        download_url_expires_at: '2026-12-14T10:15:00.000Z',
      });
      service.getExport.mockResolvedValue({ contactExport: completed, isDownloadUrlMinted: true });

      const response = await controller.getContactExport(mockRequest(), reply);

      expect(response.data).toEqual(completed);
      expect(recordAudit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          actorUserPublicId: USER_PUBLIC_ID,
          action: 'app.contact_export.url_minted',
          resource_type: 'contact_export',
          organization_public_id: ORGANIZATION_PUBLIC_ID,
          severity: 'INFO',
          metadata: { contact_export_public_id: EXPORT_PUBLIC_ID },
        }),
      );
    });

    it('refuses a malformed export id, an API key and a token without an organization before the service', async () => {
      await expect(
        controller.getContactExport(
          mockRequest({ params: { contact_export_id: 'not-an-id' } } as never),
          reply,
        ),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        controller.getContactExport(
          mockRequest({
            auth: {
              kind: 'apiKey',
              apiKeyPublicId: API_KEY_PUBLIC_ID,
              apiKeyScopes: [],
              organizationPublicId: ORGANIZATION_PUBLIC_ID,
            },
          } as never),
          reply,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(
        controller.getContactExport(
          mockRequest({ auth: { kind: 'user', userId: USER_PUBLIC_ID, role: 'user' } as never }),
          reply,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(service.getExport).not.toHaveBeenCalled();
    });
  });
});
