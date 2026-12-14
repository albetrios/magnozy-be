import type { FastifyReply, FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '@/shared/errors/index.js';
import { createContactPropertyController } from '@/domains/app/sub-domains/contact/contact-property/contact-property.controller.js';
import {
  type ContactPropertyService,
  contactPropertyNotFoundError,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.service.js';
import type { ContactPropertyOutput } from '@/domains/app/sub-domains/contact/contact-property/contact-property.types.js';
import { attachPrincipalScope } from '@/tests/helpers/principal-scope.helper.js';

/**
 * The contact property routes' handlers (feat-audience routes-final § 1.B, RC-1 … RC-5) with the
 * service faked: what each relays (the organization scope, the acting user, the path id, the parsed
 * query or body), the answer's shape — `{ data, meta: { request_id } }`, or a bare `204` for the
 * delete — and the refusals raised before the service is reached.
 */

const ORGANIZATION_PUBLIC_ID = generatePublicId('organization');
const USER_PUBLIC_ID = generatePublicId('user');
const API_KEY_PUBLIC_ID = generatePublicId('organizationApiKey');
const CHANNEL_ACCOUNT_PUBLIC_ID = generatePublicId('channelAccount');
const CONTACT_PROPERTY_PUBLIC_ID = generatePublicId('contactProperty');
const READ_AT = '2026-12-10T09:00:00.000Z';

const OPTIONS = [
  { value: 'gold', label: 'Gold' },
  { value: 'silver', label: 'Silver' },
];

const property: ContactPropertyOutput = {
  id: CONTACT_PROPERTY_PUBLIC_ID,
  channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
  key: 'tier',
  label: 'Tier',
  type: 'one_of',
  options: OPTIONS,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-10T09:00:00.000Z',
};

/** A request on one property — the `{contact_property_id}` path parameter. */
type ContactPropertyRequest = FastifyRequest<{ Params: { contact_property_id: string } }>;

function mockRequest(overrides: Partial<FastifyRequest> = {}): ContactPropertyRequest {
  return attachPrincipalScope({
    auth: {
      kind: 'user',
      userId: USER_PUBLIC_ID,
      role: 'user',
      organizationPublicId: ORGANIZATION_PUBLIC_ID,
    },
    params: { contact_property_id: CONTACT_PROPERTY_PUBLIC_ID },
    query: {},
    body: {},
    headers: {},
    id: 'request-id',
    ...overrides,
  } as unknown as FastifyRequest) as ContactPropertyRequest;
}

describe('createContactPropertyController', () => {
  const service = {
    listContactProperties: vi.fn(),
    getContactProperty: vi.fn(),
    createContactProperty: vi.fn(),
    updateContactProperty: vi.fn(),
    deleteContactProperty: vi.fn(),
  };
  const controller = createContactPropertyController(service as unknown as ContactPropertyService);
  const reply = { code: vi.fn(), send: vi.fn() };
  const fastifyReply = reply as unknown as FastifyReply;

  beforeEach(() => {
    vi.clearAllMocks();
    reply.code.mockReturnValue(reply);
    reply.send.mockReturnValue(reply);
    service.listContactProperties.mockResolvedValue([property]);
    service.getContactProperty.mockResolvedValue(property);
    service.createContactProperty.mockResolvedValue(property);
    service.updateContactProperty.mockResolvedValue({ ...property, label: 'Loyalty tier' });
    service.deleteContactProperty.mockResolvedValue(undefined);
  });

  it("lists the account's properties: relays the scope and the parsed account id, answers them in one data array", async () => {
    const response = await controller.listContactProperties(
      mockRequest({ query: { channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID } }),
      fastifyReply,
    );

    expect(service.listContactProperties).toHaveBeenCalledWith({
      scope: expect.objectContaining({
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        userPublicId: USER_PUBLIC_ID,
        source: 'request',
      }),
      channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
    });
    expect(response).toEqual({ data: [property], meta: { request_id: 'request-id' } });
  });

  it.each([
    ['no channel_account_id', {}],
    ['a channel_account_id of another entity', { channel_account_id: CONTACT_PROPERTY_PUBLIC_ID }],
    ['an unknown parameter', { channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID, cursor: 'next' }],
  ])('refuses a list query with %s before the service', async (_case, query) => {
    await expect(
      controller.listContactProperties(mockRequest({ query }), fastifyReply),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(service.listContactProperties).not.toHaveBeenCalled();
  });

  it('reads one property by its path id and answers it as the service shaped it', async () => {
    const response = await controller.getContactProperty(mockRequest(), fastifyReply);

    expect(service.getContactProperty).toHaveBeenCalledWith({
      scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
      contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
    });
    expect(response).toEqual({ data: property, meta: { request_id: 'request-id' } });
  });

  it('refuses a malformed path id before the service, on every route that names one', async () => {
    const request = mockRequest({ params: { contact_property_id: 'not a public id' } } as never);

    await expect(controller.getContactProperty(request, fastifyReply)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      controller.updateContactProperty(
        mockRequest({
          params: { contact_property_id: 'not a public id' },
          body: { label: 'Tier' },
        } as never),
        fastifyReply,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(controller.deleteContactProperty(request, fastifyReply)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(service.getContactProperty).not.toHaveBeenCalled();
    expect(service.updateContactProperty).not.toHaveBeenCalled();
    expect(service.deleteContactProperty).not.toHaveBeenCalled();
  });

  it('creates a property: relays the caller and the body as the service reads it (options null unless one_of)', async () => {
    const response = await controller.createContactProperty(
      mockRequest({
        body: {
          channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
          key: 'shoe_size',
          label: '  Shoe size  ',
          type: 'number',
        },
      }),
      fastifyReply,
    );

    expect(service.createContactProperty).toHaveBeenCalledWith({
      caller: {
        scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
        userPublicId: USER_PUBLIC_ID,
      },
      input: {
        channelAccountPublicId: CHANNEL_ACCOUNT_PUBLIC_ID,
        key: 'shoe_size',
        label: 'Shoe size',
        type: 'number',
        options: null,
      },
    });
    expect(response).toEqual({ data: property, meta: { request_id: 'request-id' } });
  });

  it('names no user when an API key creates the property', async () => {
    await controller.createContactProperty(
      mockRequest({
        auth: {
          kind: 'apiKey',
          apiKeyPublicId: API_KEY_PUBLIC_ID,
          apiKeyScopes: [],
          organizationPublicId: ORGANIZATION_PUBLIC_ID,
        },
        body: {
          channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID,
          key: 'tier',
          label: 'Tier',
          type: 'one_of',
          options: OPTIONS,
        },
      } as never),
      fastifyReply,
    );

    expect(service.createContactProperty).toHaveBeenCalledWith({
      caller: {
        scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
        userPublicId: '',
      },
      input: expect.objectContaining({ type: 'one_of', options: OPTIONS }),
    });
  });

  it.each([
    [
      'options on a type that is not one_of',
      { key: 'shoe_size', label: 'Shoe size', type: 'number', options: OPTIONS },
    ],
    ['a one_of without options', { key: 'tier', label: 'Tier', type: 'one_of' }],
    ['a reserved key', { key: 'email', label: 'Email', type: 'text' }],
    ['a key outside its pattern', { key: 'Shoe Size', label: 'Shoe size', type: 'number' }],
  ])('refuses a create body with %s before the service', async (_case, body) => {
    await expect(
      controller.createContactProperty(
        mockRequest({ body: { channel_account_id: CHANNEL_ACCOUNT_PUBLIC_ID, ...body } }),
        fastifyReply,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(service.createContactProperty).not.toHaveBeenCalled();
  });

  it('changes a property: relays the caller, the path id, the new label and options and the version read', async () => {
    const response = await controller.updateContactProperty(
      mockRequest({
        body: { label: 'Loyalty tier', options: OPTIONS, expected_updated_at: READ_AT },
      }),
      fastifyReply,
    );

    expect(service.updateContactProperty).toHaveBeenCalledWith({
      caller: {
        scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
        userPublicId: USER_PUBLIC_ID,
      },
      contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
      input: { label: 'Loyalty tier', options: OPTIONS, expectedUpdatedAt: READ_AT },
    });
    expect(response).toEqual({
      data: { ...property, label: 'Loyalty tier' },
      meta: { request_id: 'request-id' },
    });
  });

  it.each([
    ['nothing to change', {}],
    ['only a version', { expected_updated_at: READ_AT }],
    ['the fixed key', { label: 'Tier', key: 'level' }],
    ['the fixed type', { label: 'Tier', type: 'text' }],
  ])('refuses a change body with %s before the service', async (_case, body) => {
    await expect(
      controller.updateContactProperty(mockRequest({ body }), fastifyReply),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(service.updateContactProperty).not.toHaveBeenCalled();
  });

  it('deletes a property and answers 204 with no body', async () => {
    await controller.deleteContactProperty(mockRequest(), fastifyReply);

    expect(service.deleteContactProperty).toHaveBeenCalledWith({
      caller: {
        scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
        userPublicId: USER_PUBLIC_ID,
      },
      contactPropertyPublicId: CONTACT_PROPERTY_PUBLIC_ID,
    });
    expect(reply.code).toHaveBeenCalledWith(204);
    expect(reply.send).toHaveBeenCalledWith();
  });

  it("passes the service's refusal through unchanged", async () => {
    const notFound = contactPropertyNotFoundError();
    service.getContactProperty.mockRejectedValueOnce(notFound);
    const inUse = new ConflictError('errors:contactPropertyInUse').withReason(
      'contact_property_in_use',
    );
    service.deleteContactProperty.mockRejectedValueOnce(inUse);

    await expect(controller.getContactProperty(mockRequest(), fastifyReply)).rejects.toBe(notFound);
    await expect(controller.deleteContactProperty(mockRequest(), fastifyReply)).rejects.toBe(inUse);
    expect(reply.code).not.toHaveBeenCalled();
  });

  it('refuses a request without a principal, and a token without an organization', async () => {
    await expect(
      controller.getContactProperty(mockRequest({ auth: undefined as never }), fastifyReply),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(
      controller.deleteContactProperty(
        mockRequest({ auth: { kind: 'user', userId: USER_PUBLIC_ID, role: 'user' } as never }),
        fastifyReply,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(service.getContactProperty).not.toHaveBeenCalled();
    expect(service.deleteContactProperty).not.toHaveBeenCalled();
  });
});
