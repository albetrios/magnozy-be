import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { channelAccountPath } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import {
  type TestAssignedAccount,
  channelConnectCallbackPath,
  channelConnectStartPath,
  connectInstagramAccountsThroughRoutes,
  mockMetaLogin,
  readChannelConnectionRows,
  readStateFromLoginUrl,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
  mockInstagramUnsubscribe,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';

let accountSequence = 0;

/** A fresh assigned Instagram account (unique per call). */
function nextAccount(): TestAssignedAccount {
  accountSequence += 1;
  const suffix = `${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0');
  return { id: `17841${suffix}`, username: `readd.${suffix}` };
}

/** The callback answer's fields this suite reads. */
interface CallbackAnswer {
  outcome: string;
  is_reconnect: boolean;
  channel_connection: { id: string; status: string };
  accounts: Array<{ provider_account_id: string; state: string }>;
  reconnected_account_ids: string[];
}

/**
 * fix-account-disconnect-readd CCC3 (bug 7, QA CON-1): a login for a business whose connection was
 * revoked when its last account was disconnected is a new connect — `outcome: connected`,
 * `is_reconnect: false`, the account `free` to pick — while a login for a business with a live
 * connection stays `reconnected`. Meta is mocked with nock; the database, Redis, auth and
 * idempotency are real.
 */
describe('Channel connection callback after a disconnect (bug 7)', () => {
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

  afterEach(async () => {
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** Routes 1 and 2 for `clientBusinessId` assigning `accounts`; the callback's answer. */
  async function login({
    clientBusinessId,
    accounts,
  }: {
    clientBusinessId: string;
    accounts: TestAssignedAccount[];
  }): Promise<InjectHttpResult> {
    const start = await injectAuthenticated(app, {
      method: 'POST',
      url: channelConnectStartPath(),
      token: team.ownerToken,
    });
    expect(start.statusCode, start.body).toBe(200);
    const state = readStateFromLoginUrl(
      (start.json() as { data: { login_url: string } }).data.login_url,
    );
    mockMetaLogin({ clientBusinessId, assignedAccounts: accounts });
    return injectAuthenticated(app, {
      method: 'POST',
      url: channelConnectCallbackPath(),
      token: team.ownerToken,
      payload: { code: `AQB-${randomUUID()}#_`, state },
      headers: { 'x-idempotency-key': `channel-connect:${state}` },
    });
  }

  it('answers connected, not a reconnect, for a business whose only account was disconnected; the account is free', async () => {
    const account = nextAccount();
    const { pick, clientBusinessId, channelConnectionPublicId } =
      await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
      });
    const [picked] = pick.results as Array<{ channel_account: { id: string } }>;
    nock(META_GRAPH_BASE_URL)
      .delete(`/${META_GRAPH_VERSION}/${account.id}/messenger_profile`)
      .query(true)
      .reply(200, { result: 'success' });
    mockInstagramUnsubscribe({ instagramUserId: account.id });
    const disconnected = await injectAuthenticated(app, {
      method: 'DELETE',
      url: channelAccountPath(picked?.channel_account.id ?? ''),
      token: team.ownerToken,
    });
    expect(disconnected.statusCode, disconnected.body).toBe(204);
    expect((await readChannelConnectionRows(team.organization.id))[0]?.status).toBe('revoked');

    const again = await login({ clientBusinessId, accounts: [account] });
    expect(again.statusCode, again.body).toBe(200);
    const data = (again.json() as { data: CallbackAnswer }).data;
    expect(data.outcome).toBe('connected');
    expect(data.is_reconnect).toBe(false);
    expect(data.reconnected_account_ids).toEqual([]);
    expect(data.accounts).toEqual([
      expect.objectContaining({ provider_account_id: account.id, state: 'free' }),
    ]);
    // The revoked row and its public id are reused, connected again.
    expect(data.channel_connection).toMatchObject({
      id: channelConnectionPublicId,
      status: 'connected',
    });
    expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(1);
  });

  it('still answers reconnected for a business whose connection is live', async () => {
    const account = nextAccount();
    const { clientBusinessId } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [account],
    });

    const again = await login({ clientBusinessId, accounts: [account] });
    expect(again.statusCode, again.body).toBe(200);
    const data = (again.json() as { data: CallbackAnswer }).data;
    expect(data.outcome).toBe('reconnected');
    expect(data.is_reconnect).toBe(true);
    expect(data.accounts).toEqual([
      expect.objectContaining({ provider_account_id: account.id, state: 'connected_here' }),
    ]);
  });
});
