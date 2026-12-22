import { describe, expect, it } from 'vitest';
import { routeResponseMap } from '@tooling/openapi/response-map/index.js';
import {
  wrapPaginated,
  wrapSuccess,
  wrapUncountedPaginated,
} from '@tooling/openapi/response-map/building-blocks.js';
import {
  automationListRowExample,
  automationListRowSchema,
  instagramConversationSchema,
} from '@tooling/openapi/response-map/schemas/app.js';
import { apiKeyExample, apiKeySchema } from '@tooling/openapi/response-map/schemas/tenancy.js';
import type { ContactChatWindowKind } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import { serializeOrganizationApiKey } from '@/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.serializer.js';

/** The `meta.pagination` a paginated response documents — its schema and its example. */
type PaginatedShape = {
  properties: {
    data: { items: { properties: Record<string, { properties?: Record<string, unknown> }> } };
    meta: { properties: { pagination: { properties: Record<string, unknown> } } };
  };
  example: { meta: { pagination: Record<string, unknown> } };
};

/** The documented 200 of a route, read as a paginated shape. */
function paginatedResponse(routeKey: string): PaginatedShape {
  return routeResponseMap[routeKey]?.schema as PaginatedShape;
}

describe('response-map', () => {
  it('routeResponseMap includes health and auth login responses', () => {
    expect(routeResponseMap['GET /readyz']?.statusCode).toBe(200);
    expect(routeResponseMap['POST /api/v1/auth/email/login']?.statusCode).toBe(200);
  });

  it('wrapSuccess nests data under meta envelope', () => {
    const wrapped = wrapSuccess({ type: 'object' }, { id: '1' }) as {
      example: { data: unknown; meta: { request_id: string } };
    };
    expect(wrapped.example.meta.request_id).toBe('018f2c7a-3b4d-4e5f-9a6b-7c8d9e0f1a2b');
    expect(wrapped.example.data).toEqual({ id: '1' });
  });

  it('wrapUncountedPaginated documents a page without estimated_total, schema and example', () => {
    const counted = wrapPaginated({ type: 'object' }, [{ id: '1' }]) as PaginatedShape;
    const uncounted = wrapUncountedPaginated({ type: 'object' }, [{ id: '1' }]) as PaginatedShape;
    expect(Object.keys(counted.properties.meta.properties.pagination.properties)).toContain(
      'estimated_total',
    );
    expect(Object.keys(uncounted.properties.meta.properties.pagination.properties)).toEqual([
      'per_page',
      'next',
      'has_more',
    ]);
    expect(uncounted.example.meta.pagination).not.toHaveProperty('estimated_total');
    expect(counted.example.meta.pagination).toHaveProperty('estimated_total', 1);
  });

  it('maps the lists that never count without estimated_total (SHELL-M2)', () => {
    for (const routeKey of [
      'GET /api/v1/users/me/organizations',
      'GET /api/v1/tenancy/organization/roles',
      'GET /api/v1/tenancy/organization/api-keys',
    ]) {
      const pagination = paginatedResponse(routeKey).properties.meta.properties.pagination;
      expect(pagination.properties, routeKey).not.toHaveProperty('estimated_total');
    }
    const memberships = paginatedResponse('GET /api/v1/tenancy/organization/memberships').properties
      .meta.properties.pagination;
    expect(memberships.properties).toHaveProperty('estimated_total');
  });

  // fix-lane-seven-edge-cases TIM-1 (#21): the documented window kinds are every kind the API answers.
  it('documents both conversation window kinds, standard and ad', () => {
    const answered: Record<ContactChatWindowKind, true> = { standard: true, ad: true };
    const kind = (
      instagramConversationSchema as unknown as {
        properties: { window: { properties: { kind: { enum: string[] } } } };
      }
    ).properties.window.properties.kind;
    expect([...kind.enum].sort()).toEqual(Object.keys(answered).sort());
  });

  // Lead finding MINOR D (#29, C2): the schema left out `can_manage`, so a client generated from
  // the spec had no field for it. Every key the serializer answers is documented, and the example
  // carries each of them — list, get, update, and create / rotate (which nest the same schema).
  it('documents every API key field the serializer answers, can_manage included', () => {
    const answered = serializeOrganizationApiKey({
      row: {
        id: 1,
        public_id: 'key_x9k3m7n2p5q8w1r4a1b2c',
        organization_id: 1,
        name: 'Production API Key',
        key_hash: 'hash',
        key_prefix: 'ak_redacted',
        scopes: ['api-key:read'],
        last_used_at: null,
        expires_at: null,
        status: 'ACTIVE',
        deleted_at: null,
        created_at: new Date('2026-01-15T10:30:00.000Z'),
        updated_at: new Date('2026-02-10T14:20:00.000Z'),
        created_by_user_id: 1,
        updated_by_user_id: null,
      },
      organization_public_id: 'org_k7x9m2pqr4w8n1v3a1b2c',
      can_manage: true,
    });
    const answeredKeys = Object.keys(answered).sort();
    expect(Object.keys(apiKeySchema.properties).sort()).toEqual(answeredKeys);
    expect(Object.keys(apiKeyExample).sort()).toEqual(answeredKeys);
    expect(apiKeySchema.properties.can_manage.type).toBe('boolean');
  });

  it('documents which posts an automation list row answers, schema and example (fix-partly-fixed-bugs AL1, bug 20)', () => {
    const scopeFields = ['target_scope', 'target_starts_at', 'target_ends_at'];
    expect(Object.keys(automationListRowSchema.properties)).toEqual(
      expect.arrayContaining(scopeFields),
    );
    expect(Object.keys(automationListRowExample).sort()).toEqual(
      Object.keys(automationListRowSchema.properties).sort(),
    );
  });
});
