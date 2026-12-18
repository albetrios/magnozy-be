import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_PATH_PARAMETER_LENGTH } from '@/shared/constants/limits.constants.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertTrackedLink,
  readTrackedLinkClickRows,
  readTrackedLinkRow,
  type TrackedLinkFixtureRow,
} from '@/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.js';

/** The redirect's catalog path (the route registry's literal). */
const TRACKED_LINK_ROUTE = '/l/:tracked_link_code';

const TARGET_URL = 'https://shop.example.com/offer?ref=dm';
const BROWSER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 350.0';

/** A well-formed code no link holds — the unknown code every impossible one must read like. */
const UNKNOWN_CODE = 'zzzzzzzzzzzz';

/** The error envelope these tests read. */
interface ErrorBody {
  error: { type: string; code: string; detail: string; reason?: string };
  meta: { request_id: string };
}

/**
 * The public tracked-link redirect `GET /l/{tracked_link_code}` (feat-notifications-links-tags-and-
 * inbox routes-final § 1, ROUTE row R2, acceptance A-2): 302 to the stored URL with no cache, no
 * referrer and no index; a person's first open counted, later ones, `HEAD` and link-preview crawlers
 * stored but not counted; a malformed or unknown code 404 `tracked_link_not_found`; no sign-in; the
 * organization found by the SECURITY DEFINER resolver (TL1). fix-lane-three-and-five-edge-cases
 * routes-final § 7 (TL1, #28, AC11): an impossible code of any length or characters answers the
 * unknown code's 404 — never a 400 — and past the router's limit the router's own 404 (FE2).
 */
describe('Tracked link redirect (GET /l/{tracked_link_code})', () => {
  let app: FastifyInstance;
  let link: TrackedLinkFixtureRow;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    link = await insertTrackedLink({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
      code: 'k3x9m2p7q4w8',
      targetUrl: TARGET_URL,
    });
  });

  function open({
    code = link.code,
    method = 'GET',
    userAgent = BROWSER_AGENT,
  }: {
    code?: string;
    method?: 'GET' | 'HEAD';
    userAgent?: string;
  } = {}) {
    return app.inject({
      method,
      url: TRACKED_LINK_ROUTE.replace(':tracked_link_code', encodeURIComponent(code)),
      headers: { 'user-agent': userAgent },
    });
  }

  it('answers 302 to the stored URL with no-store, no-referrer and noindex, and counts the first open once', async () => {
    const first = await open();
    expect(first.statusCode).toBe(302);
    expect(first.headers.location).toBe(TARGET_URL);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.headers['referrer-policy']).toBe('no-referrer');
    expect(first.headers['x-robots-tag']).toBe('noindex');
    expect(first.body).toBe('');

    const second = await open();
    expect(second.statusCode).toBe(302);

    const row = await readTrackedLinkRow(link.id);
    expect(row?.counted_click_count).toBe(1);
    expect(row?.first_clicked_at).not.toBeNull();
    const clicks = await readTrackedLinkClickRows(link.id);
    expect(clicks.map((click) => [click.client, click.is_counted])).toEqual([
      ['person', true],
      ['person', false],
    ]);
  });

  it('stores a link-preview crawler and a HEAD request as crawler, never counted (TL6)', async () => {
    expect((await open({ userAgent: 'facebookexternalhit/1.1' })).statusCode).toBe(302);
    expect((await open({ method: 'HEAD' })).statusCode).toBe(302);

    const row = await readTrackedLinkRow(link.id);
    expect(row?.counted_click_count).toBe(0);
    expect(row?.first_clicked_at).toBeNull();
    const clicks = await readTrackedLinkClickRows(link.id);
    expect(clicks.map((click) => [click.client, click.is_counted])).toEqual([
      ['crawler', false],
      ['crawler', false],
    ]);
  });

  it('answers 404 tracked_link_not_found for a malformed or an unknown code, storing nothing', async () => {
    for (const code of ['K3X9M2P7Q4W8', 'short', 'k3x9m2p7q4w8x', 'zzzzzzzzzzzz']) {
      const response = await open({ code });
      expect(response.statusCode, code).toBe(404);
      expect((response.json() as { error?: { reason?: string } }).error?.reason, code).toBe(
        'tracked_link_not_found',
      );
      expect(response.headers.location).toBeUndefined();
    }
    expect(await readTrackedLinkClickRows(link.id)).toEqual([]);
  });

  it('answers a 65-letter code exactly as an unknown code — 404 tracked_link_not_found, never a 400 (#28)', async () => {
    const unknown = await open({ code: UNKNOWN_CODE });
    expect(unknown.statusCode).toBe(404);
    const unknownError = (unknown.json() as ErrorBody).error;
    expect(unknownError.reason).toBe('tracked_link_not_found');

    const response = await open({ code: 'a'.repeat(65) });
    expect(response.statusCode, response.body).toBe(404);
    expect((response.json() as ErrorBody).error).toEqual(unknownError);
    expect(response.headers.location).toBeUndefined();
    expect(await readTrackedLinkClickRows(link.id)).toEqual([]);
  });

  it('answers every other impossible code — wrong characters or length, up to the router limit — the same way (TL1, #28)', async () => {
    const unknownError = ((await open({ code: UNKNOWN_CODE })).json() as ErrorBody).error;
    for (const code of [
      'k3x9m2p7q4w',
      'k3x9m2p7q4w8x',
      'a'.repeat(64),
      'a'.repeat(MAX_PATH_PARAMETER_LENGTH),
      'K3X9M2P7Q4W8',
      'k3x9m2p7q4w!',
      'k3x9-m2p7q4w',
      'k3x9m2p7 q4w',
      'k3x9m2p7q4wñ',
    ]) {
      const response = await open({ code });
      expect(response.statusCode, code).toBe(404);
      expect((response.json() as ErrorBody).error, code).toEqual(unknownError);
      expect(response.headers.location, code).toBeUndefined();
    }
    expect(await readTrackedLinkClickRows(link.id)).toEqual([]);
  });

  it('answers a code past the router limit, and a 5,000-letter one, with the router’s 404 not_found (FE2, #28)', async () => {
    for (const code of ['a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1), 'a'.repeat(5_000)]) {
      const response = await open({ code });
      expect(response.statusCode, `${code.length} letters`).toBe(404);
      expect((response.json() as ErrorBody).error, `${code.length} letters`).toMatchObject({
        type: 'request_error',
        code: 'not_found',
      });
      expect(response.headers.location).toBeUndefined();
    }
    expect(await readTrackedLinkClickRows(link.id)).toEqual([]);
  });

  it('answers HEAD the same: 404 for an impossible code at any length, 302 for the real one (#28)', async () => {
    for (const code of [
      'a'.repeat(65),
      'K3X9M2P7Q4W8',
      'a'.repeat(MAX_PATH_PARAMETER_LENGTH + 1),
      'a'.repeat(5_000),
    ]) {
      const response = await open({ code, method: 'HEAD' });
      expect(response.statusCode, `${code.slice(0, 12)}… (${code.length})`).toBe(404);
      expect(response.headers.location).toBeUndefined();
    }
    expect(await readTrackedLinkClickRows(link.id)).toEqual([]);

    const real = await open({ method: 'HEAD' });
    expect(real.statusCode).toBe(302);
    expect(real.headers.location).toBe(TARGET_URL);
  });

  it('still answers 302 for the real code after the impossible ones (#28)', async () => {
    expect((await open({ code: 'a'.repeat(65) })).statusCode).toBe(404);
    const response = await open();
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(TARGET_URL);
  });

  // Bug #27: the 404 reads as a sentence in every language, never "resources.Tracked link …".
  it('names the missing link in words: "Tracked link not found", and in Spanish', async () => {
    for (const [language, detail] of [
      ['en', 'Tracked link not found'],
      ['es', 'No se encontró el enlace rastreado'],
    ] as const) {
      const response = await app.inject({
        method: 'GET',
        url: '/l/zzzzzzzzzzzz',
        headers: { 'user-agent': BROWSER_AGENT, 'accept-language': language },
      });
      expect(response.statusCode).toBe(404);
      expect((response.json() as { error: { detail: string } }).error.detail).toBe(detail);
    }
  });

  it('finds the organization through the definer resolver and nothing else (TL1)', async () => {
    const [resolved] = await operatorQuery<{ organization_public_id: string | null }[]>`
      SELECT app.resolve_organization_public_id_for_tracked_link(${link.code}) AS organization_public_id
    `;
    const [owner] = await operatorQuery<{ public_id: string }[]>`
      SELECT public_id FROM tenancy.organizations WHERE id = ${link.organization_id}
    `;
    expect(resolved?.organization_public_id).toBe(owner?.public_id);
    const [unknown] = await operatorQuery<{ organization_public_id: string | null }[]>`
      SELECT app.resolve_organization_public_id_for_tracked_link('zzzzzzzzzzzz') AS organization_public_id
    `;
    expect(unknown?.organization_public_id).toBeNull();
  });
});
