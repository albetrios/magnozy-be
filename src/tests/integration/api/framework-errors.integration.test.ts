import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_PATH_PARAMETER_LENGTH } from '@/shared/constants/limits.constants.js';
import { env } from '@/shared/config/env.config.js';
import { parseAllowedOriginsList } from '@/shared/utils/security/allowed-origins.util.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { type InjectHttpResult, injectRoute } from '@/tests/helpers/test-http-inject.helper.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `GET /app/contacts/:contact_id` — any route with a path parameter; the router answers first. */
const CONTACTS_PATH = testApiPath('/app/contacts');

/** The error envelope these tests read. */
interface ErrorBody {
  error: { type: string; code: string; detail: string };
  meta: { request_id: string };
}

/** Asserts the standard error envelope, its request id echoed as `x-request-id`, and no raw Fastify body. */
function expectStandardError({
  response,
  statusCode,
  code,
}: {
  response: InjectHttpResult;
  statusCode: number;
  code: string;
}): ErrorBody {
  expect(response.statusCode, response.body).toBe(statusCode);
  const body = response.json() as ErrorBody;
  expect(body.error).toMatchObject({ type: 'request_error', code });
  expect(typeof body.error.detail).toBe('string');
  expect(body.error.detail.length).toBeGreaterThan(0);
  expect(body.meta.request_id).toMatch(UUID_PATTERN);
  expect(response.headers['x-request-id']).toBe(body.meta.request_id);
  expect(response.body).not.toContain('FST_ERR');
  expect(response.body).not.toContain('statusCode');
  return body;
}

/**
 * fix-lane-three-and-five-edge-cases FE1–FE2 (#22, AC1) through the real app (`buildApp`, which
 * wires the error handler as Fastify's `frameworkErrors`): a path id longer than the router allows
 * answers 404 `not_found` in the standard body with the request id — not Fastify's raw
 * `FST_ERR_MAX_PARAM_LENGTH` 414 — and a URL whose percent-encoding does not decode answers 400.
 */
describe('Integration: router (framework) errors answer the standard error body', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers a path id one past the router limit with 404 not_found and its request id', async () => {
    const response = await injectRoute(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
    });

    const body = expectStandardError({ response, statusCode: 404, code: 'not_found' });
    expect(body.error.detail).toBe('Route not found');
  });

  it('answers a 5,000-character path id the same way', async () => {
    const response = await injectRoute(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}/${'a'.repeat(5_000)}`,
    });

    expectStandardError({ response, statusCode: 404, code: 'not_found' });
  });

  it('answers in the language the request asks for', async () => {
    const response = await injectRoute(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
      headers: { 'accept-language': 'es' },
    });

    const body = expectStandardError({ response, statusCode: 404, code: 'not_found' });
    expect(body.error.detail).toBe('Ruta no encontrada');
    expect(response.headers['content-language']).toBe('es');
  });

  it('leaves a path id at the limit to the route, which still answers for itself', async () => {
    const response = await injectRoute(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH)}`,
    });

    // Signed out: the route's own authentication answers, not the router.
    expectStandardError({ response, statusCode: 401, code: 'unauthorized' });
  });

  it('answers malformed percent-encoding with 400 invalid_request and its request id', async () => {
    const response = await injectRoute(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}/%E0%A4%A`,
    });

    const body = expectStandardError({ response, statusCode: 400, code: 'invalid_request' });
    expect(body.error.detail).toBe('Invalid input');
  });

  it('lets a browser on an allowed origin read the router 404 (CORS headers, request id exposed)', async () => {
    const [allowedOrigin] = parseAllowedOriginsList(env.ALLOWED_ORIGINS);
    const response = await injectRoute(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
      headers: { origin: allowedOrigin as string },
    });

    expectStandardError({ response, statusCode: 404, code: 'not_found' });
    expect(response.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(String(response.headers['access-control-expose-headers'])).toContain('X-Request-Id');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});
