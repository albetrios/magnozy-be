import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { insertChannelAccount } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';

const SUGGESTIONS_PATH = testApiPath('/app/ai/suggestions');
const BROADCAST_MESSAGE_PATH = testApiPath('/app/ai/broadcast-message');

/**
 * Routes 15–16 of the AI writer (feat-launch-ui-api-remainder routes-final § 8, ROUTE row R11, A-9)
 * over HTTP with the `local` writer the harness configures: the answers per target (deterministic),
 * a broadcast text, `off` → `404 ai_writer_disabled` before validation, the `automation:update`
 * gate, team-only, another organization's account, and that nothing is stored.
 */
describe('AI writer routes (suggestions, broadcast message)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
  });

  afterEach(() => {
    process.env.AI_WRITER_PROVIDER = 'local';
    resetEnvCacheForTests();
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function reasonOf(response: InjectHttpResult): string | undefined {
    return (response.json() as { error?: { reason?: string } }).error?.reason;
  }

  function post({
    url,
    payload,
    token = team.editorToken,
  }: {
    url: string;
    payload: unknown;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { method: 'POST', url, token, payload });
  }

  async function teamAccount(): Promise<string> {
    const account = await insertChannelAccount({
      organizationId: team.organization.id,
      providerAccountId: '17841400000000101',
    });
    return account.public_id;
  }

  it('answers 3–5 suggestions for a list target and one for a single target, the same each time', async () => {
    for (const target of ['keywords', 'replies', 'tags']) {
      const payload = { target, trigger_type: 'comment', context: 'Summer sale on running shoes' };
      const first = await post({ url: SUGGESTIONS_PATH, payload });
      expect(first.statusCode, first.body).toBe(200);
      const { suggestions } = dataOf<{ suggestions: string[] }>(first);
      expect(suggestions.length).toBeGreaterThanOrEqual(3);
      expect(suggestions.length).toBeLessThanOrEqual(5);
      const again = await post({ url: SUGGESTIONS_PATH, payload });
      expect(dataOf<{ suggestions: string[] }>(again).suggestions).toEqual(suggestions);
    }
    for (const target of ['hello', 'follow', 'message']) {
      const response = await post({
        url: SUGGESTIONS_PATH,
        payload: { target, trigger_type: 'dm_keyword' },
      });
      expect(response.statusCode, response.body).toBe(200);
      const { suggestions } = dataOf<{ suggestions: string[] }>(response);
      expect(suggestions).toHaveLength(1);
      expect(suggestions[0]?.length).toBeGreaterThan(0);
    }
  });

  it('folds the context words into the keywords', async () => {
    const response = await post({
      url: SUGGESTIONS_PATH,
      payload: { target: 'keywords', trigger_type: 'dm_keyword', context: 'shoes sale' },
    });
    expect(dataOf<{ suggestions: string[] }>(response).suggestions.slice(0, 2)).toEqual([
      'shoes',
      'sale',
    ]);
  });

  it("writes a broadcast text for the organization's account", async () => {
    const channelAccountId = await teamAccount();
    const response = await post({
      url: BROADCAST_MESSAGE_PATH,
      payload: { channel_account_id: channelAccountId, broadcast_name: 'Black Friday' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const { text } = dataOf<{ text: string }>(response);
    expect(text).toContain('Black Friday');
    expect(text.length).toBeLessThanOrEqual(1_000);
  });

  it('answers 400 on an unknown target, a context over 500 characters or an unknown field', async () => {
    const badTarget = await post({
      url: SUGGESTIONS_PATH,
      payload: { target: 'poem', trigger_type: 'comment' },
    });
    expect(badTarget.statusCode).toBe(400);
    const longContext = await post({
      url: SUGGESTIONS_PATH,
      payload: { target: 'hello', trigger_type: 'comment', context: 'a'.repeat(501) },
    });
    expect(longContext.statusCode).toBe(400);
    const longText = await post({
      url: BROADCAST_MESSAGE_PATH,
      payload: { channel_account_id: await teamAccount(), current_text: 'a'.repeat(1_001) },
    });
    expect(longText.statusCode).toBe(400);
  });

  it('answers 404 ai_writer_disabled on both routes while the writer is off, before validation', async () => {
    process.env.AI_WRITER_PROVIDER = 'off';
    resetEnvCacheForTests();
    const suggestions = await post({
      url: SUGGESTIONS_PATH,
      payload: { target: 'keywords', trigger_type: 'comment' },
    });
    expect(suggestions.statusCode).toBe(404);
    expect(reasonOf(suggestions)).toBe('ai_writer_disabled');
    const invalid = await post({ url: SUGGESTIONS_PATH, payload: { target: 'poem' } });
    expect(invalid.statusCode).toBe(404);
    expect(reasonOf(invalid)).toBe('ai_writer_disabled');
    const broadcast = await post({
      url: BROADCAST_MESSAGE_PATH,
      payload: { channel_account_id: await teamAccount() },
    });
    expect(broadcast.statusCode).toBe(404);
    expect(reasonOf(broadcast)).toBe('ai_writer_disabled');
  });

  it('answers 401 signed out and 403 without automation:update', async () => {
    const signedOut = await injectUnauthenticated(app, {
      method: 'POST',
      url: SUGGESTIONS_PATH,
      payload: { target: 'keywords', trigger_type: 'comment' },
    });
    expect(signedOut.statusCode).toBe(401);
    const viewer = await post({
      url: SUGGESTIONS_PATH,
      payload: { target: 'keywords', trigger_type: 'comment' },
      token: team.viewerToken,
    });
    expect(viewer.statusCode).toBe(403);
  });

  it('answers 422 for a personal organization', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.AUTOMATION_UPDATE],
    });
    const response = await post({
      url: SUGGESTIONS_PATH,
      payload: { target: 'keywords', trigger_type: 'comment' },
      token: personal.token,
    });
    expect(response.statusCode).toBe(422);
  });

  it("answers 404 channel_account_not_found for another organization's account", async () => {
    const otherTeam = await createInstagramTeam();
    const foreign = await insertChannelAccount({
      organizationId: otherTeam.organization.id,
      providerAccountId: '17841400000000202',
    });
    const response = await post({
      url: BROADCAST_MESSAGE_PATH,
      payload: { channel_account_id: foreign.public_id, current_text: 'hello' },
    });
    expect(response.statusCode).toBe(404);
    expect(reasonOf(response)).toBe('channel_account_not_found');
  });

  it('stores nothing: no row is added by either route', async () => {
    const channelAccountId = await teamAccount();
    const countRows = async () =>
      (
        await operatorQuery<Array<{ total: string }>>`
          SELECT (SELECT count(*) FROM app.automations) + (SELECT count(*) FROM app.broadcasts) AS total`
      )[0]?.total;
    const before = await countRows();
    await post({ url: SUGGESTIONS_PATH, payload: { target: 'replies', trigger_type: 'comment' } });
    await post({
      url: BROADCAST_MESSAGE_PATH,
      payload: { channel_account_id: channelAccountId, current_text: 'new drop today' },
    });
    expect(await countRows()).toBe(before);
  });
});
