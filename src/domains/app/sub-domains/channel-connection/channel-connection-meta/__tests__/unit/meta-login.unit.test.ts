import nock from 'nock';
import { afterEach, describe, expect, it } from 'vitest';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
  buildMetaLoginRedirectUri,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  buildMetaLoginUrl,
  exchangeMetaLoginCode,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-login.js';
import { getEnv, resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { DEFAULT_FRONTEND_URL } from '@/shared/constants/index.js';
import { decryptFieldSecret } from '@/shared/utils/security/field-secret-encryption.util.js';

afterEach(() => {
  expect(nock.pendingMocks()).toEqual([]);
  nock.cleanAll();
});

/** Runs `check` with `FRONTEND_URL` set to `value` (unset for `undefined`), then puts it back. */
async function withFrontendUrl(
  value: string | undefined,
  check: () => void | Promise<void>,
): Promise<void> {
  const saved = process.env.FRONTEND_URL;
  if (value === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = value;
  resetEnvCacheForTests();
  try {
    await check();
  } finally {
    if (saved === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = saved;
    resetEnvCacheForTests();
  }
}

describe('the Meta return page from FRONTEND_URL (feat-launch-ui-api-gaps 6-D1, A-1)', () => {
  it('is <FRONTEND_URL>/callback/meta, a trailing slash dropped', async () => {
    await withFrontendUrl('https://app.example.test', () => {
      expect(buildMetaLoginRedirectUri()).toBe('https://app.example.test/callback/meta');
    });
    await withFrontendUrl('https://app.example.test/', () => {
      expect(buildMetaLoginRedirectUri()).toBe('https://app.example.test/callback/meta');
    });
  });

  it('falls back to the local frontend while FRONTEND_URL is unset', async () => {
    await withFrontendUrl(undefined, () => {
      expect(buildMetaLoginRedirectUri()).toBe(`${DEFAULT_FRONTEND_URL}/callback/meta`);
    });
  });

  it('sends the same derived page from the login address and the code exchange', async () => {
    await withFrontendUrl('https://app.example.test', async () => {
      const loginUrl = new URL(buildMetaLoginUrl({ state: 'state-three', configId: 'any' }));
      expect(loginUrl.searchParams.get('redirect_uri')).toBe(
        'https://app.example.test/callback/meta',
      );
      nock(META_GRAPH_BASE_URL)
        .get(`/${META_GRAPH_VERSION}/oauth/access_token`)
        .query(
          (query) =>
            query.redirect_uri === 'https://app.example.test/callback/meta' &&
            query.code === 'the-derived-code',
        )
        .reply(200, { access_token: 'derived-token', token_type: 'bearer' });
      await expect(exchangeMetaLoginCode({ code: 'the-derived-code' })).resolves.toMatchObject({
        expiresAt: null,
      });
    });
  });
});

describe('buildMetaLoginUrl (MC4)', () => {
  it('answers the Unified Login address with the state, never the secret', () => {
    const environment = getEnv();
    const url = new URL(
      buildMetaLoginUrl({ state: 'state-one', configId: environment.META_CONFIG_ID ?? '' }),
    );
    expect(`${url.origin}${url.pathname}`).toBe('https://www.facebook.com/dialog/oauth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: environment.META_APP_ID,
      config_id: environment.META_CONFIG_ID,
      redirect_uri: buildMetaLoginRedirectUri(),
      response_type: 'code',
      state: 'state-one',
      prompt: 'login',
    });
    expect(url.toString()).not.toContain(environment.META_APP_SECRET ?? '');
  });

  it('answers 503 instagram_not_configured without the login configuration', () => {
    const saved = process.env.META_CONFIG_ID;
    delete process.env.META_CONFIG_ID;
    resetEnvCacheForTests();
    try {
      expect(() => buildMetaLoginUrl({ state: 's', configId: 'any' })).toThrow(
        expect.objectContaining({ statusCode: 503, reason: 'instagram_not_configured' }),
      );
    } finally {
      process.env.META_CONFIG_ID = saved;
      resetEnvCacheForTests();
    }
  });
});

describe('buildMetaLoginUrl with the Page configuration (P358)', () => {
  it("carries the configuration it is given — the state's, not META_CONFIG_ID", () => {
    const url = new URL(buildMetaLoginUrl({ state: 'state-two', configId: 'page-config-id' }));
    expect(url.searchParams.get('config_id')).toBe('page-config-id');
  });
});

describe('exchangeMetaLoginCode (MC5 step 2)', () => {
  it('exchanges the code on graph.facebook.com and returns the token encrypted', async () => {
    const environment = getEnv();
    nock(META_GRAPH_BASE_URL)
      .get(`/${META_GRAPH_VERSION}/oauth/access_token`)
      .query({
        client_id: environment.META_APP_ID ?? '',
        client_secret: environment.META_APP_SECRET ?? '',
        redirect_uri: buildMetaLoginRedirectUri(),
        code: 'the-code',
      })
      .reply(200, { access_token: 'system-user-token', token_type: 'bearer' });

    const token = await exchangeMetaLoginCode({ code: 'the-code' });
    expect(token.encryptedAccessToken).not.toContain('system-user-token');
    expect(decryptFieldSecret(token.encryptedAccessToken)).toBe('system-user-token');
  });

  it("keeps the token's end from Meta's expires_in, and no end when Meta names none (P355)", async () => {
    nock(META_GRAPH_BASE_URL)
      .get(`/${META_GRAPH_VERSION}/oauth/access_token`)
      .query(true)
      .reply(200, { access_token: 'dated-token', token_type: 'bearer', expires_in: 5_184_000 })
      .get(`/${META_GRAPH_VERSION}/oauth/access_token`)
      .query(true)
      .reply(200, { access_token: 'lasting-token', token_type: 'bearer', expires_in: 0 });

    const before = Date.now();
    const dated = await exchangeMetaLoginCode({ code: 'dated-code' });
    expect(dated.expiresAt?.getTime()).toBeGreaterThanOrEqual(before + 5_184_000_000);
    expect(dated.expiresAt?.getTime()).toBeLessThanOrEqual(Date.now() + 5_184_000_000);
    await expect(exchangeMetaLoginCode({ code: 'lasting-code' })).resolves.toMatchObject({
      expiresAt: null,
    });
  });

  it('a refused code is a refusal; an answer without a token is an outage', async () => {
    nock(META_GRAPH_BASE_URL)
      .get(`/${META_GRAPH_VERSION}/oauth/access_token`)
      .query(true)
      .reply(400, { error: { type: 'OAuthException', code: 100, fbtrace_id: 't' } });
    await expect(exchangeMetaLoginCode({ code: 'used' })).rejects.toMatchObject({
      errorClass: 'refused',
    });

    nock(META_GRAPH_BASE_URL)
      .get(`/${META_GRAPH_VERSION}/oauth/access_token`)
      .query(true)
      .reply(200, {});
    await expect(exchangeMetaLoginCode({ code: 'x' })).rejects.toMatchObject({
      errorClass: 'outage',
    });
  });
});
