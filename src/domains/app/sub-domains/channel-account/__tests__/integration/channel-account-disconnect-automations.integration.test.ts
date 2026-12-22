import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
  mockInstagramUnsubscribe,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  type TestAssignedAccount,
  channelConnectionPath,
  connectInstagramAccountsThroughRoutes,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import {
  channelAccountPath,
  readChannelAccountRows,
} from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import {
  type AutomationFixtureOverrides,
  type AutomationFixtureRow,
  insertAutomation,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';

let accountSequence = 0;

/** A fresh assigned Instagram account (unique per call). */
function nextAccount(): TestAssignedAccount {
  accountSequence += 1;
  const suffix = `${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0');
  return { id: `17842${suffix}`, username: `pause.${suffix}` };
}

/**
 * A disconnect pauses the account's live automations (fix-account-disconnect-readd routes-final
 * § 1, CAC4 — bug 10): route 8 and the business disconnect both pause only the revoked accounts'
 * `live` automations (draft, already paused and another account's live untouched), keep the last
 * editor, start the 10-second lock, and a re-add leaves them paused — the run engine offers none.
 * Meta is mocked with nock; the database, Redis, auth and permissions are real.
 */
describe('Channel account disconnect pauses live automations (bug 10)', () => {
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

  /** Connects `accounts` through one connection and answers their `cha_` and internal ids, in order. */
  async function connect(accounts: TestAssignedAccount[]): Promise<{
    publicIds: string[];
    internalIds: number[];
    channelConnectionPublicId: string;
  }> {
    const { pick, channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts,
    });
    const results = pick.results as Array<{ channel_account: { id: string } | null }>;
    const publicIds = results.map((result) => result.channel_account?.id ?? '');
    const rows = await readChannelAccountRows(team.organization.id);
    const internalIds = publicIds.map((publicId) =>
      Number(rows.find((row) => row.public_id === publicId)?.id),
    );
    return { publicIds, internalIds, channelConnectionPublicId };
  }

  /** One automation of the account in the given status. */
  function insertOn({
    channelAccountId,
    status,
    ...overrides
  }: AutomationFixtureOverrides & {
    channelAccountId: number;
    status: 'draft' | 'live' | 'paused';
  }): Promise<AutomationFixtureRow> {
    return insertAutomation({
      organizationId: team.organization.id,
      channelAccountId,
      status,
      name: `${status} automation`,
      updated_by_user_id: team.owner.id,
      ...overrides,
    });
  }

  /** The stored status of each automation, in order. */
  async function statusesOf(rows: readonly AutomationFixtureRow[]): Promise<string[]> {
    const statuses: string[] = [];
    for (const row of rows) statuses.push((await readAutomationRow(row.public_id))?.status ?? '');
    return statuses;
  }

  it('route 8 pauses only that account’s live automations — draft, paused and another account’s live untouched', async () => {
    const first = nextAccount();
    const second = nextAccount();
    const { publicIds, internalIds } = await connect([first, second]);
    const [firstId, secondId] = internalIds as [number, number];
    const live = await insertOn({
      channelAccountId: firstId,
      status: 'live',
      health_status: 'degraded',
      health_reason: 'token_expired',
      health_since: new Date('2026-12-01T00:00:00.000Z'),
    });
    const draft = await insertOn({ channelAccountId: firstId, status: 'draft' });
    const paused = await insertOn({ channelAccountId: firstId, status: 'paused' });
    const otherLive = await insertOn({ channelAccountId: secondId, status: 'live' });
    const pausedBefore = await readAutomationRow(paused.public_id);

    mockInstagramUnsubscribe({ instagramUserId: first.id });
    const response = await injectAuthenticated(app, {
      method: 'DELETE',
      url: channelAccountPath(publicIds[0] ?? ''),
      token: team.ownerToken,
    });
    expect(response.statusCode, response.body).toBe(204);

    expect(await statusesOf([live, draft, paused, otherLive])).toEqual([
      'paused',
      'draft',
      'paused',
      'live',
    ]);
    const pausedLive = await readAutomationRow(live.public_id);
    expect(pausedLive).toMatchObject({
      health_status: null,
      health_reason: null,
      health_since: null,
      updated_by_user_id: team.owner.id,
      cancelled_before_at: null,
    });
    expect(pausedLive?.state_changed_at).not.toBeNull();
    expect(pausedLive?.updated_at.getTime()).toBeGreaterThan(live.updated_at.getTime());
    // The already paused one is left exactly as it was.
    expect(await readAutomationRow(paused.public_id)).toEqual(pausedBefore);
  });

  it('a re-add (pick) leaves the paused automation paused — the run engine offers none of it', async () => {
    const account = nextAccount();
    const { publicIds, internalIds } = await connect([account]);
    const channelAccountId = internalIds[0] ?? 0;
    const live = await insertOn({ channelAccountId, status: 'live' });

    mockInstagramUnsubscribe({ instagramUserId: account.id });
    const response = await injectAuthenticated(app, {
      method: 'DELETE',
      url: channelAccountPath(publicIds[0] ?? ''),
      token: team.ownerToken,
    });
    expect(response.statusCode, response.body).toBe(204);

    const { publicIds: again } = await connect([account]);
    expect(again[0]).toBe(publicIds[0]);
    expect((await readAutomationRow(live.public_id))?.status).toBe('paused');
    const candidates = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: team.organization.public_id }),
      callback: () =>
        new AutomationRepository().listRunCandidates({
          organizationId: team.organization.id,
          channelAccountId,
          at: new Date(),
        }),
    });
    expect(candidates).toEqual([]);
  });

  it('the business disconnect pauses every revoked account’s live automations', async () => {
    const first = nextAccount();
    const second = nextAccount();
    const { internalIds, channelConnectionPublicId } = await connect([first, second]);
    const [firstId, secondId] = internalIds as [number, number];
    const firstLive = await insertOn({ channelAccountId: firstId, status: 'live' });
    const secondLive = await insertOn({ channelAccountId: secondId, status: 'live' });
    const draft = await insertOn({ channelAccountId: secondId, status: 'draft' });

    nock('https://graph.facebook.com')
      .delete(/subscribed_apps/)
      .query(true)
      .times(2)
      .reply(200, {
        success: true,
      });
    const response = await injectAuthenticated(app, {
      method: 'DELETE',
      url: channelConnectionPath(channelConnectionPublicId),
      token: team.ownerToken,
    });
    expect(response.statusCode, response.body).toBe(204);

    expect(await statusesOf([firstLive, secondLive, draft])).toEqual(['paused', 'paused', 'draft']);
  });
});
