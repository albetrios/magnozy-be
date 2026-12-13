/**
 * OpenAPI completeness — no bare generic request bodies; catalog routes appear in spec.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROUTES_WITHOUT_JSON_BODY } from '@tooling/openapi/routes-without-json-body.js';
import { loadRouteRegistryFromCatalog } from '@/tests/helpers/route-catalog-registry.js';

const OPENAPI_PATH = join(process.cwd(), 'docs', 'openapi', 'openapi.json');

function isBareGenericObjectSchema(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') {
    return false;
  }
  const record = schema as Record<string, unknown>;
  const keys = Object.keys(record);
  return keys.length === 1 && record.type === 'object';
}

/**
 * The cookie-authenticated routes, each with its own OpenAPI security scheme and no bearer: refresh
 * (the session cookie + CSRF header) and the pending 2FA step's read (feat-launch-ui-api-gaps § 4).
 */
const COOKIE_SECURITY_SCHEMES = [
  { scheme: 'sessionCookie', pathSuffix: '/auth/refresh', routeName: 'refresh' },
  {
    scheme: 'mfaChallengeCookie',
    pathSuffix: '/auth/mfa/challenge',
    routeName: 'the challenge read',
  },
] as const;

/** Whether an operation's `security` list names `scheme`. */
function advertisesScheme(security: unknown[] | undefined, scheme: string): boolean {
  return (
    Array.isArray(security) &&
    security.some((entry) => entry !== null && typeof entry === 'object' && scheme in entry)
  );
}

/**
 * A cookie scheme must sit on its own route only, and that route must advertise it (never fall
 * back to bearerAuth). Answers the mismatches and whether the route is authenticated by its cookie.
 */
function cookieSchemeMismatches(options: {
  routeKey: string;
  path: string;
  security: unknown[] | undefined;
}): { mismatches: string[]; authenticatedByCookie: boolean } {
  const mismatches: string[] = [];
  let authenticatedByCookie = false;
  for (const { scheme, pathSuffix, routeName } of COOKIE_SECURITY_SCHEMES) {
    const hasScheme = advertisesScheme(options.security, scheme);
    const isSchemeRoute = options.path.endsWith(pathSuffix);
    if (hasScheme && !isSchemeRoute) {
      mismatches.push(`${options.routeKey} advertises ${scheme} but is not ${routeName}`);
    }
    if (isSchemeRoute && !hasScheme) {
      mismatches.push(`${options.routeKey} must advertise the ${scheme} scheme`);
    }
    if (isSchemeRoute && hasScheme) authenticatedByCookie = true;
  }
  return { mismatches, authenticatedByCookie };
}

function normalizeOpenApiPath(path: string): string {
  if (path.length > 1 && path.endsWith('/')) {
    return path.slice(0, -1);
  }
  return path;
}

function collectOpenApiRouteKeys(spec: {
  paths: Record<string, Record<string, { requestBody?: unknown }>>;
}): Set<string> {
  const keys = new Set<string>();
  for (const [path, pathItem] of Object.entries(spec.paths)) {
    const normalizedPath = normalizeOpenApiPath(path);
    for (const [method] of Object.entries(pathItem)) {
      keys.add(`${method.toUpperCase()} ${normalizedPath}`);
    }
  }
  return keys;
}

describe('OpenAPI completeness', () => {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, 'utf-8')) as {
    paths: Record<string, Record<string, { requestBody?: unknown }>>;
  };

  it('has no bare generic JSON request body schemas', () => {
    const violations: string[] = [];

    for (const [path, pathItem] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(pathItem)) {
        const routeKey = `${method.toUpperCase()} ${path}`;
        if (ROUTES_WITHOUT_JSON_BODY.has(routeKey)) {
          continue;
        }

        const requestBody = operation.requestBody as
          | { content?: { 'application/json'?: { schema?: unknown } } }
          | undefined;
        const schema = requestBody?.content?.['application/json']?.schema;
        if (schema && isBareGenericObjectSchema(schema)) {
          violations.push(routeKey);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('advertises the bearerAuth security scheme on protected routes and omits it on public routes', () => {
    // Drift guard for `getRouteSecurity` / `PUBLIC_ROUTE_KEYS`: the active organization rides the token claim,
    // so every authenticated route must require bearerAuth and every PUBLIC route (auth forms,
    // Stripe-signed webhooks, health, plans) must NOT advertise a JWT requirement. If a NEW public
    // route is added but not exempted, this fails — preventing the OpenAPI from over-stating auth.
    const registry = loadRouteRegistryFromCatalog();
    const securityByKey = spec.paths as unknown as Record<
      string,
      Record<string, { security?: unknown[] }>
    >;
    const mismatches: string[] = [];
    for (const route of registry) {
      if (route.path.startsWith('/mcp')) continue; // MCP transport documented separately
      const openApiPath = normalizeOpenApiPath(route.path.replace(/:([^/]+)/g, '{$1}'));
      const operation = securityByKey[openApiPath]?.[route.method.toLowerCase()];
      if (!operation) continue; // existence is covered by the completeness test above
      const hasBearer = advertisesScheme(operation.security, 'bearerAuth');
      const isPublic = route.access === 'public';
      if (isPublic && hasBearer) {
        mismatches.push(`${route.method} ${openApiPath} is PUBLIC but advertises bearerAuth`);
      }
      // Refresh and the 2FA challenge read authenticate by their own cookie scheme; neither scheme
      // may creep onto any other route, and neither route may fall back to bearerAuth.
      const cookieCheck = cookieSchemeMismatches({
        routeKey: `${route.method} ${openApiPath}`,
        path: route.path,
        security: operation.security,
      });
      mismatches.push(...cookieCheck.mismatches);
      if (!(isPublic || hasBearer || cookieCheck.authenticatedByCookie)) {
        mismatches.push(`${route.method} ${openApiPath} is ${route.access} but has no bearerAuth`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  const isOpenApiCatalogRoute = (route: { access: string; path: string }) =>
    route.access !== 'bearer-token' && !route.path.startsWith('/mcp');

  it('includes every OpenAPI-documentable route from docs/routes.txt', () => {
    const registry = loadRouteRegistryFromCatalog();
    const openApiKeys = collectOpenApiRouteKeys(spec);

    const allowlistedMissing = new Set<string>([
      // Registered outside domain *.routes.ts scan (health is added explicitly in generator)
    ]);

    const missing: string[] = [];
    for (const route of registry.filter(isOpenApiCatalogRoute)) {
      const openApiPath = normalizeOpenApiPath(route.path.replace(/:([^/]+)/g, '{$1}'));
      const key = `${route.method} ${openApiPath}`;
      if (!(openApiKeys.has(key) || allowlistedMissing.has(key))) {
        missing.push(key);
      }
    }

    expect(
      missing,
      `OpenAPI missing ${missing.length} catalog route(s). Run pnpm docs:generate. First: ${missing.slice(0, 5).join(', ')}`,
    ).toEqual([]);
  });

  it('documents at least as many operations as the route catalog', () => {
    const openApiCatalogRouteCount =
      loadRouteRegistryFromCatalog().filter(isOpenApiCatalogRoute).length;
    expect(collectOpenApiRouteKeys(spec).size).toBeGreaterThanOrEqual(openApiCatalogRouteCount);
  });
});
