import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { env, getEnv } from '@/shared/config/env.config.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  META_INSIGHTS_PERMISSION,
  META_REQUIRED_PERMISSIONS,
} from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import {
  type TestAssignedAccount,
  channelConnectCallbackPath,
  channelReconnectPath,
  connectInstagramAccountsThroughRoutes,
  mockMetaLogin,
  readStateFromLoginUrl,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import { processChannelConnectionTokenCheckJob } from '@/domains/app/sub-domains/channel-connection/workers/channel-connection-token-check.processor.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
  readInstagramAccountRows,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { InstagramAccountExtensionService } from '@/domains/app/sub-domains/instagram-account/instagram-account-extension.service.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import {
  runInstagramInsightSnapshotSweepJob,
  takeInstagramInsightSnapshot,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.js';
import {
  INSTAGRAM_RECONNECT_NOTICE_QUEUE_NAME,
  type InstagramReconnectNoticeJobData,
  closeInstagramReconnectNoticeQueue,
} from '@/domains/app/sub-domains/instagram-account/queues/instagram-reconnect-notice.queue.js';
import {
  processInstagramWebhookSubscriptionCheckTask,
  runInstagramWebhookSubscriptionCheckSweep,
} from '@/domains/app/sub-domains/instagram-account/workers/instagram-account-tasks.processor.js';
import { processInstagramReconnectNoticeJob } from '@/domains/app/sub-domains/instagram-account/workers/instagram-reconnect-notice.processor.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { createInstagramContactProfileReadTaskHandler } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-contact-profile-read.processor.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const GRAPH_PATH = `/${META_GRAPH_VERSION}`;

/** Meta's "the object does not exist, or no permission" answer — HTTP 400, code 100, subcode 33. */
const ACCOUNT_REFUSED = {
  status: 400,
  body: {
    error: {
      message: 'Unsupported get request. Object does not exist or cannot be loaded.',
      type: 'GraphMethodException',
      code: 100,
      error_subcode: 33,
    },
  },
};

/** What Meta answers on one path in these tests, or the network failing on the way. */
type MetaAnswer = { status: number; body: unknown } | 'timeout';

/** Runs right before each database step of a job; `null` — nothing does. */
let beforeDatabaseSlot: (() => Promise<void>) | null = null;

const CONTEXT = {
  jobId: 'job-account-refused-stop',
  runInDatabaseSlot: async <T>(callback: () => Promise<T>): Promise<T> => {
    await beforeDatabaseSlot?.();
    return callback();
  },
  returnTicket: async (delayMilliseconds: number): Promise<never> => {
    throw new Error(`unexpected ticket return after ${delayMilliseconds} ms`);
  },
};

let accountSequence = 0;

/** A fresh assigned Instagram account (unique per call). */
function nextAccount(): TestAssignedAccount {
  accountSequence += 1;
  const suffix = `${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0');
  return { id: `17841${suffix}`, username: `refused.${suffix}` };
}

/**
 * Meta refusing the account itself (code 100, subcode 33) three times in a row stops it, end to end
 * with the real database, Redis and queues and Meta mocked with nock: one count shared by the
 * subscription check, the insights snapshot and the daily profile check; the third refusal moves the
 * account to `error`, stops its lanes and tells its managers once, with Meta's code; the sweeps then
 * make no Meta call for it; a good answer or a reconnect starts the count again; an outage, a
 * throttle, a timeout, or a post, story or person Meta does not know never counts.
 */
describe('Meta refusing one account three times in a row stops it', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let assigned: TestAssignedAccount;
  let channelConnectionPublicId: string;
  let clientBusinessId: string;
  let publicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;
  /** Meta's answer per path (without the version); a path not listed fails the call. */
  let metaAnswers: Map<string, MetaAnswer>;
  /** Every call that reached Meta, by path (without the version). */
  let metaCalls: string[];

  const noticeQueue = new Queue<InstagramReconnectNoticeJobData>(
    INSTAGRAM_RECONNECT_NOTICE_QUEUE_NAME,
    { connection: getBullMQConnectionOptions(), prefix: getBullMQKeyPrefix() },
  );

  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
    await closeInstagramReconnectNoticeQueue();
    await noticeQueue.close();
  });

  beforeEach(async () => {
    beforeDatabaseSlot = null;
    await noticeQueue.obliterate({ force: true });
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({
      organizationId: team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
    assigned = nextAccount();
    ({ channelConnectionPublicId, clientBusinessId } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [assigned],
      grantedPermissions: [...META_REQUIRED_PERMISSIONS, META_INSIGHTS_PERMISSION],
    }));
    const [row] = await readInstagramAccountRows(team.organization.id);
    if (row === undefined) throw new Error('the account was not connected');
    publicId = row.public_id;
    channelAccountId = Number(row.channel_account_id);
    instagramAccountId = Number(row.id);
    await insertLanes({ organizationId: team.organization.id, channelAccountId });
    // Subscribed an hour ago (the set-up task's stamp).
    await operatorQuery`
      UPDATE app.instagram_accounts SET webhook_subscribed_at = now() - interval '1 hour'
      WHERE organization_id = ${team.organization.id}`;
    mockMeta();
  });

  afterEach(async () => {
    nock.cleanAll();
    await metaGraphCircuit.reset();
    await noticeQueue.obliterate({ force: true });
  });

  /** Meta answering every GET from {@link metaAnswers}, each call noted in {@link metaCalls}. */
  function mockMeta(): void {
    nock.cleanAll();
    metaCalls = [];
    metaAnswers = new Map<string, MetaAnswer>([
      ['me/assigned_instagram_accounts', { status: 200, body: { data: [assigned] } }],
      [assigned.id, { status: 200, body: { ...assigned, followers_count: 10 } }],
      [`${assigned.id}/subscribed_apps`, { status: 200, body: allFieldsOn() }],
      [`${assigned.id}/insights`, { status: 200, body: accountInsights() }],
      [`${assigned.id}/media`, { status: 200, body: { data: [] } }],
    ]);
    const pathOf = (pathname: string): string =>
      decodeURIComponent(pathname.slice(GRAPH_PATH.length + 1));
    const isTimeout = (pathname: string): boolean =>
      metaAnswers.get(pathOf(pathname)) === 'timeout';
    nock(META_GRAPH_BASE_URL)
      .persist()
      .get((pathname) => isTimeout(pathname))
      .query(true)
      .replyWithError(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }));
    nock(META_GRAPH_BASE_URL)
      .persist()
      .get((pathname) => !isTimeout(pathname))
      .query(true)
      .reply((request: Request) => {
        const path = pathOf(new URL(request.url).pathname);
        metaCalls.push(path);
        const answer = metaAnswers.get(path);
        if (answer === undefined || answer === 'timeout') {
          return [400, { error: { message: 'Not mocked.', code: 100 } }];
        }
        return [answer.status, answer.body as nock.Body];
      });
  }

  function allFieldsOn() {
    return {
      data: [
        {
          id: getEnv().META_APP_ID,
          subscribed_fields: [
            'comments',
            'live_comments',
            'messages',
            'messaging_postbacks',
            'messaging_referral',
            'message_reactions',
            'messaging_seen',
            'mentions',
            'message_edit',
            'story_insights',
          ],
        },
      ],
    };
  }

  function accountInsights() {
    return { data: [{ name: 'reach', total_value: { value: 12 } }] };
  }

  /** One webhook subscription check (`GET /{ig_id}/subscribed_apps`), Meta answering `answer`. */
  function subscriptionCheck(answer: MetaAnswer = { status: 200, body: allFieldsOn() }) {
    metaAnswers.set(`${assigned.id}/subscribed_apps`, answer);
    return processInstagramWebhookSubscriptionCheckTask({
      organizationPublicId: team.organization.public_id,
      channelAccountPublicId: publicId,
      context: CONTEXT,
      services: {
        channelAccountService: app.appDomain.channelAccountService,
        extensionService: new InstagramAccountExtensionService(new InstagramAccountRepository()),
        starterQuestionSource: { listLiveStarterQuestions: async () => [] },
        readMissedCommentPort: () => null,
        readNoticeServices: () => null,
      },
    });
  }

  /** One hourly insights snapshot (`GET /{ig_id}/insights` first), Meta answering `answer`. */
  function insightSnapshot(answer: MetaAnswer = { status: 200, body: accountInsights() }) {
    metaAnswers.set(`${assigned.id}/insights`, answer);
    return takeInstagramInsightSnapshot({
      organizationPublicId: team.organization.public_id,
      channelAccountPublicId: publicId,
      requestId: CONTEXT.jobId,
      runInDatabaseSlot: CONTEXT.runInDatabaseSlot,
      services: {
        instagramSendAccessService: app.appDomain.instagramSendAccessService,
        channelAccountService: app.appDomain.channelAccountService,
        instagramInsightService: app.appDomain.instagramInsightService,
        instagramMediaService: app.appDomain.instagramMediaService,
        automationService: app.appDomain.automationService,
      },
    });
  }

  /** One daily check of the connection, Meta answering the account's profile with `answer`. */
  function dailyCheck(answer: MetaAnswer) {
    metaAnswers.set(assigned.id, answer);
    return processChannelConnectionTokenCheckJob({
      jobData: { organizationPublicId: team.organization.public_id, channelConnectionPublicId },
      services: {
        connectionService: app.appDomain.channelConnectionService,
        accountPort: app.appDomain.channelAccountService,
        usageService: app.appDomain.channelConnectionUsageService,
      },
      requestId: CONTEXT.jobId,
    });
  }

  async function accountStatus(): Promise<string | undefined> {
    const rows = await readInstagramAccountRows(team.organization.id);
    return rows.find((row) => row.public_id === publicId)?.connection_status;
  }

  /** The refusals in a row Redis holds for the account (0 when the key is gone). */
  async function refusalsInARow(): Promise<number> {
    return Number(
      (await redisConnection.get(`${CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX}:${publicId}`)) ?? 0,
    );
  }

  async function noticeJobs() {
    return noticeQueue.getJobs(['waiting', 'delayed', 'prioritized', 'active', 'completed']);
  }

  /** Runs every queued reconnect notice; answers the inbox rows written, one per manager. */
  async function runNotices() {
    for (const job of await noticeJobs()) {
      await processInstagramReconnectNoticeJob({
        jobData: job.data,
        services: {
          membershipService: app.tenancyDomain.membershipService,
          organizationSettingsService: app.tenancyDomain.organizationSettingsService,
          notificationService: app.notifyDomain.notificationService,
        },
      });
    }
    return operatorQuery<
      Array<{ user_id: number; title: string; message: string; channels: string[] }>
    >`
      SELECT user_id::int AS user_id, title, message, data -> 'channels' AS channels
      FROM notify.notifications WHERE organization_id = ${team.organization.id} ORDER BY user_id`;
  }

  /** The two sweeps as the scheduler runs them; answers the accounts each one listed. */
  async function runSweeps(): Promise<{ subscription: number; insights: number }> {
    const isSendingEnabled = env.SENDING_ENABLED;
    try {
      env.SENDING_ENABLED = true;
      const subscription = await runInstagramWebhookSubscriptionCheckSweep();
      const insights = await runInstagramInsightSnapshotSweepJob({
        enqueue: vi.fn().mockResolvedValue(undefined),
      });
      return {
        subscription: 'listedCount' in subscription ? subscription.listedCount : -1,
        insights: 'listedCount' in insights ? insights.listedCount : -1,
      };
    } finally {
      env.SENDING_ENABLED = isSendingEnabled;
    }
  }

  /** Routes 40 and 2: the owner connects the account again. */
  async function reconnect(): Promise<void> {
    const start = await injectAuthenticated(app, {
      method: 'POST',
      url: channelReconnectPath(channelConnectionPublicId),
      token: team.ownerToken,
    });
    expect(start.statusCode, start.body).toBe(200);
    const state = readStateFromLoginUrl(
      (start.json() as { data: { login_url: string } }).data.login_url,
    );
    nock.cleanAll();
    mockMetaLogin({
      clientBusinessId,
      assignedAccounts: [assigned],
      grantedPermissions: [...META_REQUIRED_PERMISSIONS, META_INSIGHTS_PERMISSION],
    });
    const callback = await injectAuthenticated(app, {
      method: 'POST',
      url: channelConnectCallbackPath(),
      token: team.ownerToken,
      payload: { code: 'AQB-refused-reconnect#_', state },
      headers: { 'x-idempotency-key': `channel-connect:${state}` },
    });
    expect(callback.statusCode, callback.body).toBe(200);
    mockMeta();
  }

  it('the third refusal in a row stops the account, tells each manager once with the code, and ends every call to Meta for it', async () => {
    expect(await runSweeps()).toEqual({ subscription: 1, insights: 1 });
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);
    expect(await accountStatus()).toBe('connected');
    expect(await noticeJobs()).toHaveLength(0);

    await expect(subscriptionCheck(ACCOUNT_REFUSED)).resolves.toEqual({ outcome: 'broken' });

    expect(await accountStatus()).toBe('error');
    const lanes = await readLaneRows(channelAccountId);
    expect(lanes).toHaveLength(4);
    for (const lane of lanes) {
      expect(lane).toMatchObject({ state: 'stopped', stop_reason: 'login_expired' });
    }
    // One notice job; the Owner and the Admin each get one inbox row that also goes by email.
    expect(await noticeJobs()).toHaveLength(1);
    const notices = await runNotices();
    expect(notices).toHaveLength(2);
    for (const notice of notices) {
      expect(notice.channels).toEqual(['in_app', 'email']);
      expect(notice.message).toContain(`@${assigned.username}`);
      expect(notice.message).toContain('HTTP 400');
      expect(notice.message).toContain('100/33');
    }

    // The next sweeps list no account, and a check already queued makes no call.
    metaCalls = [];
    expect(await runSweeps()).toEqual({ subscription: 0, insights: 0 });
    await expect(subscriptionCheck(ACCOUNT_REFUSED)).resolves.toEqual({
      outcome: 'skipped',
      reason: 'not_connected',
    });
    await expect(insightSnapshot(ACCOUNT_REFUSED)).resolves.toMatchObject({ outcome: 'skipped' });
    expect(metaCalls).toEqual([]);
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('three hours of refused jobs (18 ten-minute checks, 3 hourly snapshots) make three calls to Meta', async () => {
    for (let window = 0; window < 18; window += 1) {
      await subscriptionCheck(ACCOUNT_REFUSED);
      if (window % 6 === 5) await insightSnapshot(ACCOUNT_REFUSED);
    }
    expect(metaCalls).toHaveLength(3);
  });

  it('a good answer after two refusals sets the count back to 0', async () => {
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);
    expect(await refusalsInARow()).toBe(2);

    await expect(subscriptionCheck()).resolves.toMatchObject({ outcome: 'subscribed' });
    expect(await refusalsInARow()).toBe(0);
    expect(await accountStatus()).toBe('connected');

    // Two more are two, not four.
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);
    expect(await refusalsInARow()).toBe(2);
    expect(await accountStatus()).toBe('connected');
    expect(await noticeJobs()).toHaveLength(0);
  });

  it('refusals of the subscription check, the insights and the daily profile check add up to three', async () => {
    await subscriptionCheck(ACCOUNT_REFUSED);
    await expect(insightSnapshot(ACCOUNT_REFUSED)).resolves.toEqual({ outcome: 'refused' });
    expect(await refusalsInARow()).toBe(2);
    expect(await accountStatus()).toBe('connected');

    await expect(dailyCheck(ACCOUNT_REFUSED)).resolves.toMatchObject({ outcome: 'checked' });

    expect(await accountStatus()).toBe('error');
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('two subscription refusals and one insights refusal stop the account at the insights read', async () => {
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);
    await expect(insightSnapshot(ACCOUNT_REFUSED)).resolves.toEqual({ outcome: 'broken' });
    expect(await accountStatus()).toBe('error');
    expect(await noticeJobs()).toHaveLength(1);
  });

  it.each<{ name: string; answer: MetaAnswer }>([
    {
      name: 'an outage (HTTP 500)',
      answer: { status: 500, body: { error: { message: 'Unknown error.', code: 2 } } },
    },
    {
      name: 'a throttle (HTTP 429)',
      answer: { status: 429, body: { error: { message: 'Too many calls.', code: 4 } } },
    },
    { name: 'a timeout', answer: 'timeout' },
  ])('$name never counts and never stops the account', async ({ answer }) => {
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await metaGraphCircuit.reset();
      await expect(subscriptionCheck(answer)).resolves.toEqual({ outcome: 'unavailable' });
      await metaGraphCircuit.reset();
      await expect(insightSnapshot(answer)).resolves.toEqual({ outcome: 'unavailable' });
    }
    await metaGraphCircuit.reset();
    // Neither counted nor taken for a good answer: the two real refusals still stand.
    expect(await refusalsInARow()).toBe(2);
    expect(await accountStatus()).toBe('connected');
    expect(await noticeJobs()).toHaveLength(0);
  });

  it('a person, a post or a story Meta does not know (the same 100/33) never counts', async () => {
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId,
    });
    metaAnswers.set(contact.instagram_user_id ?? '', ACCOUNT_REFUSED);
    const readContactProfile = createInstagramContactProfileReadTaskHandler({
      services: {
        instagramAccountService: app.appDomain.instagramAccountService,
        contactService: app.appDomain.contactService,
      },
    });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await readContactProfile.run({
        organizationPublicId: team.organization.public_id,
        taskInput: { channelAccountPublicId: publicId, contactPublicId: contact.public_id },
        context: CONTEXT,
      });
    }
    expect(metaCalls.filter((path) => path === contact.instagram_user_id)).toHaveLength(4);
    expect(await refusalsInARow()).toBe(0);

    // Four posts and a story of the account, each answered "does not exist".
    const mediaIds = ['901', '902', '903', '904', '905'].map((end) => `17900000000000${end}`);
    metaAnswers.set(`${assigned.id}/media`, {
      status: 200,
      body: {
        data: mediaIds.map((id, index) => ({
          id,
          media_type: 'IMAGE',
          media_product_type: index === 4 ? 'STORY' : 'FEED',
          timestamp: new Date().toISOString(),
        })),
      },
    });
    for (const id of mediaIds) metaAnswers.set(`${id}/insights`, ACCOUNT_REFUSED);
    await expect(insightSnapshot()).resolves.toMatchObject({ outcome: 'taken' });
    expect(metaCalls.filter((path) => /^179\d+\/insights$/.test(path))).toHaveLength(5);

    expect(await refusalsInARow()).toBe(0);
    expect(await accountStatus()).toBe('connected');
    expect(await noticeJobs()).toHaveLength(0);
  });

  it('a reconnect starts the count again: the account works, and one new refusal does not stop it', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) await subscriptionCheck(ACCOUNT_REFUSED);
    expect(await accountStatus()).toBe('error');

    await reconnect();
    expect(await accountStatus()).toBe('connected');
    expect(await refusalsInARow()).toBe(0);
    for (const lane of await readLaneRows(channelAccountId)) {
      expect(lane.stop_reason).toBeNull();
    }
    expect(await runSweeps()).toEqual({ subscription: 1, insights: 1 });
    await expect(subscriptionCheck()).resolves.toMatchObject({ outcome: 'subscribed' });

    await expect(subscriptionCheck(ACCOUNT_REFUSED)).resolves.toEqual({ outcome: 'unavailable' });
    expect(await accountStatus()).toBe('connected');
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a reconnect also clears the refusals of an account that was not stopped yet', async () => {
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);
    await reconnect();
    await expect(subscriptionCheck(ACCOUNT_REFUSED)).resolves.toEqual({ outcome: 'unavailable' });
    expect(await refusalsInARow()).toBe(1);
    expect(await accountStatus()).toBe('connected');
  });

  it.each([
    {
      job: 'subscription check',
      run: () => subscriptionCheck(ACCOUNT_REFUSED),
      outcome: 'unavailable',
    },
    { job: 'insights snapshot', run: () => insightSnapshot(ACCOUNT_REFUSED), outcome: 'refused' },
  ])(
    'a reconnect between the third refusal of the $job and its stop wins: nothing is stopped, no one is told',
    async ({ run, outcome }) => {
      await subscriptionCheck(ACCOUNT_REFUSED);
      await subscriptionCheck(ACCOUNT_REFUSED);
      let isReconnected = false;
      beforeDatabaseSlot = async () => {
        if (isReconnected || (await refusalsInARow()) < 3) return;
        isReconnected = true;
        await reconnect();
      };

      await expect(run()).resolves.toEqual({ outcome });

      expect(isReconnected).toBe(true);
      expect(await accountStatus()).toBe('connected');
      expect(await refusalsInARow()).toBe(0);
      for (const lane of await readLaneRows(channelAccountId)) {
        expect(lane.stop_reason).toBeNull();
      }
      expect(await noticeJobs()).toHaveLength(0);
    },
  );

  it('two jobs refused at the same moment stop the account once, with one notice', async () => {
    await subscriptionCheck(ACCOUNT_REFUSED);
    await subscriptionCheck(ACCOUNT_REFUSED);

    await Promise.all([
      subscriptionCheck(ACCOUNT_REFUSED),
      insightSnapshot(ACCOUNT_REFUSED),
      subscriptionCheck(ACCOUNT_REFUSED),
    ]);

    expect(await accountStatus()).toBe('error');
    expect(await noticeJobs()).toHaveLength(1);
    expect(await runNotices()).toHaveLength(2);
    const stops = await operatorQuery<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM app.instagram_send_stops
      WHERE channel_account_id = ${channelAccountId}`;
    expect(stops[0]?.count).toBe(1);
  });
});
