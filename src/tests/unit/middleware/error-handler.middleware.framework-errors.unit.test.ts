import type { IncomingMessage } from 'node:http';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import fp from 'fastify-plugin';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import errorHandlerMiddleware, {
  replyWithFrameworkError,
} from '@/shared/middlewares/core/error-handler.middleware.js';
import i18nMiddleware from '@/shared/middlewares/core/i18n.middleware.js';
import { MAX_PATH_PARAMETER_LENGTH } from '@/shared/constants/limits.constants.js';
import {
  applyRequestIdentifierHeaders,
  buildFastifyServerOptions,
} from '@/shared/utils/http/fastify-server.util.js';
import { captureException } from '@/infrastructure/observability/sentry/sentry.js';
import { env } from '@/shared/config/env.config.js';
import {
  applyCorsHeadersToHooklessReply,
  CORS_EXPOSED_HEADERS,
} from '@/shared/middlewares/security/cors.middleware.js';
import { parseAllowedOriginsList } from '@/shared/utils/security/allowed-origins.util.js';

vi.mock('@/infrastructure/observability/sentry/sentry.js', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

// The real CORS step, wrapped so one test can make it throw once (the fallback 500).
vi.mock('@/shared/middlewares/security/cors.middleware.js', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/shared/middlewares/security/cors.middleware.js')>();
  return {
    ...original,
    applyCorsHeadersToHooklessReply: vi.fn(original.applyCorsHeadersToHooklessReply),
  };
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The header that makes {@link failingAsyncConstraint} fail — the router's third framework error. */
const FAILING_CONSTRAINT_HEADER = 'x-failing-constraint';

/** The router's constraint strategies, as the server options type them. */
type RouterConstraints = NonNullable<
  NonNullable<FastifyServerOptions['routerOptions']>['constraints']
>;

/**
 * An async route constraint (a three-argument `deriveConstraint`, which find-my-way's types do not
 * describe) whose derivation fails when the request carries {@link FAILING_CONSTRAINT_HEADER}.
 */
const failingAsyncConstraint = {
  name: 'failingConstraint',
  storage: () => {
    const handlers = new Map<string, unknown>();
    return {
      get: (value: string) => handlers.get(value) ?? null,
      set: (value: string, handler: unknown) => {
        handlers.set(value, handler);
      },
    };
  },
  deriveConstraint: (
    request: IncomingMessage,
    _context: unknown,
    done: (error: Error | null, value: string | undefined) => void,
  ) => {
    if (request.headers[FAILING_CONSTRAINT_HEADER] === undefined) {
      done(null, undefined);
      return;
    }
    done(new Error('constraint store unavailable'), undefined);
  },
  validate: () => true,
  mustMatchWhenDerived: false,
};

/**
 * fix-lane-three-and-five-edge-cases FE1–FE2 (#22): an error the router raises before any route or
 * hook runs answers the standard error body with the request id, through the error handler's own
 * builders — a path parameter longer than the router's limit answers 404 `not_found` (never
 * Fastify's raw `FST_ERR_MAX_PARAM_LENGTH` 414), a URL that does not decode answers 400.
 *
 * The app mirrors `src/app.ts`: the server's `genReqId` and `maxParamLength`, the error handler as
 * `frameworkErrors`, the real i18n middleware and locale files, and the request-context middleware's
 * header step for the routed requests compared against.
 */
describe('error handler — router (framework) errors', () => {
  let application: FastifyInstance;

  beforeAll(async () => {
    const serverOptions = buildFastifyServerOptions();
    application = Fastify({
      logger: false,
      ...(serverOptions.genReqId === undefined ? {} : { genReqId: serverOptions.genReqId }),
      frameworkErrors: (error, request, reply) =>
        replyWithFrameworkError({ error, request, reply }),
      routerOptions: {
        ...serverOptions.routerOptions,
        constraints: { failingConstraint: failingAsyncConstraint } as unknown as RouterConstraints,
      },
    });
    await application.register(fp(i18nMiddleware, { name: 'i18n-middleware-framework-test' }));
    application.addHook('onRequest', async (request, reply) => {
      applyRequestIdentifierHeaders({ request, reply });
    });
    await application.register(errorHandlerMiddleware);
    application.get('/things/:thing_id', async (request) => ({
      thing_id: (request.params as { thing_id: string }).thing_id,
    }));
    // A route that uses the async constraint, so the router derives it on every request.
    application.get('/constrained', { constraints: { failingConstraint: 'match' } }, async () => ({
      constrained: true,
    }));
    await application.ready();
  });

  afterAll(async () => {
    await application.close();
  });

  it('answers a path parameter one past the limit with 404 not_found and its request id', async () => {
    const response = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    const body = response.json();
    expect(body).toEqual({
      error: {
        type: 'request_error',
        code: 'not_found',
        detail: 'Route not found',
        documentation_url: expect.stringMatching(/\/not_found$/),
      },
      meta: { request_id: expect.stringMatching(UUID_PATTERN) },
    });
    expect(response.headers['x-request-id']).toBe(body.meta.request_id);
    expect(response.headers['content-language']).toBe('en');
    expect(response.body).not.toContain('FST_ERR');
  });

  it('answers a 5,000-character path parameter the same way', async () => {
    const response = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(5_000)}`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({
      type: 'request_error',
      code: 'not_found',
      detail: 'Route not found',
    });
    expect(response.body).not.toContain('FST_ERR');
  });

  it('still runs the route for a path parameter at the limit', async () => {
    const parameter = 'a'.repeat(MAX_PATH_PARAMETER_LENGTH);
    const response = await application.inject({ method: 'GET', url: `/things/${parameter}` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ thing_id: parameter });
  });

  it('answers what an unknown route answers, but for the request id', async () => {
    const tooLong = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
    });
    const unknownRoute = await application.inject({ method: 'GET', url: '/no-such-route' });

    expect(unknownRoute.statusCode).toBe(404);
    expect(tooLong.json().error).toEqual(unknownRoute.json().error);
    expect(tooLong.json().meta.request_id).not.toBe(unknownRoute.json().meta.request_id);
  });

  it('translates the 404 detail into the language the request asks for', async () => {
    const response = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
      headers: { 'accept-language': 'es-ES,es;q=0.9' },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.detail).toBe('Ruta no encontrada');
    expect(response.headers['content-language']).toBe('es');
  });

  it('keeps the server-minted request id and echoes a safe client one apart', async () => {
    const response = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
      headers: { 'x-request-id': 'client-trace-abc' },
    });

    const requestId = response.json().meta.request_id;
    expect(requestId).toMatch(UUID_PATTERN);
    expect(response.headers['x-request-id']).toBe(requestId);
    expect(response.headers['x-client-request-id']).toBe('client-trace-abc');
  });

  it('answers malformed percent-encoding with 400 invalid_request and its request id', async () => {
    const response = await application.inject({ method: 'GET', url: '/things/%E0%A4%A' });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body).toEqual({
      error: {
        type: 'request_error',
        code: 'invalid_request',
        detail: 'Invalid input',
        documentation_url: expect.stringMatching(/\/invalid_request$/),
      },
      meta: { request_id: expect.stringMatching(UUID_PATTERN) },
    });
    expect(response.headers['x-request-id']).toBe(body.meta.request_id);
    expect(response.body).not.toContain('FST_ERR');
  });

  it('translates the 400 detail into the language the request asks for', async () => {
    const response = await application.inject({
      method: 'GET',
      url: '/things/%E0%A4%A',
      headers: { 'accept-language': 'es' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.detail).toBe('Entrada no válida');
    expect(response.headers['content-language']).toBe('es');
  });

  it('answers a failed async route constraint with the masked 500 and its request id', async () => {
    vi.mocked(captureException).mockClear();
    const response = await application.inject({
      method: 'GET',
      url: '/things/thing',
      headers: { [FAILING_CONSTRAINT_HEADER]: 'yes' },
    });

    expect(response.statusCode).toBe(500);
    const body = response.json();
    expect(body.error).toMatchObject({ type: 'request_error', code: 'internal_error' });
    expect(response.body).not.toContain('FST_ERR');
    expect(response.headers['x-request-id']).toBe(body.meta.request_id);
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('sends the CORS headers to an allowed Origin, so a browser on the website can read the 404', async () => {
    const [allowedOrigin] = parseAllowedOriginsList(env.ALLOWED_ORIGINS);
    expect(allowedOrigin).toBeDefined();
    const response = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
      headers: { origin: allowedOrigin as string },
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-expose-headers']).toBe(CORS_EXPOSED_HEADERS.join(', '));
    expect(response.headers.vary).toMatch(/Origin/);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('sends no allow header to an Origin outside the list, as the CORS plugin does', async () => {
    const response = await application.inject({
      method: 'GET',
      url: '/things/%E0%A4%A',
      headers: { origin: 'https://not-allowed.example' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    expect(response.headers.vary).toMatch(/Origin/);
  });

  it('answers a fixed 500 internal_error with its request id when building the answer throws', async () => {
    vi.mocked(applyCorsHeadersToHooklessReply).mockImplementationOnce(() => {
      throw new Error('header step broke');
    });
    const response = await application.inject({
      method: 'GET',
      url: `/things/${'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1)}`,
    });

    expect(response.statusCode).toBe(500);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    const body = response.json();
    expect(body.error).toMatchObject({ type: 'request_error', code: 'internal_error' });
    expect(body.meta.request_id).toMatch(UUID_PATTERN);
    expect(response.body).not.toContain('header step broke');
    expect(response.body).not.toContain('FST_ERR');

    // The server keeps answering afterwards.
    const next = await application.inject({ method: 'GET', url: '/things/thing' });
    expect(next.statusCode).toBe(200);
  });
});
