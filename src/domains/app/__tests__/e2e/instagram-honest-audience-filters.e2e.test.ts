import { randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { nextInstagramObjectId } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { CONTACTS_PATH } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  emptyFlowQueues,
  openFlowQueues,
  postAsMember,
  readBroadcast,
  sendBroadcastOverRoutes,
  workDatabaseTasks,
} from './instagram-broadcast-flow.helper.js';
import { InstagramCommentFlow, type TestInstagramPerson } from './instagram-comment-flow.helper.js';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

/** A condition tree as the website sends it. */
interface ConditionTree {
  op: 'and' | 'or';
  items: ReadonlyArray<Record<string, unknown>>;
}

/** A one-condition `and` tree. */
function only(condition: Record<string, unknown>): ConditionTree {
  return { op: 'and', items: [condition] };
}

/**
 * Flow — audience filters that hold the people their names say
 * (fix-audience-tags-notes-and-filters, bugs 10, 11 and 12): people write to and comment on one
 * connected account through the signed webhook and its intake, then the same condition tree is read
 * by the contact list, the segment count, a saved segment and a broadcast to it over the real
 * routes — the four always agree.
 */
describe('Flow — honest audience filters (e2e)', () => {
  let app: FastifyInstance;
  let queues: Queue[];
  let flow: InstagramCommentFlow;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    queues = openFlowQueues();
  });

  afterAll(async () => {
    await emptyFlowQueues(queues);
    await Promise.all(queues.map((queue) => queue.close()));
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    await emptyFlowQueues(queues);
    flow = await openTeam();
  });

  afterEach(() => {
    nock.cleanAll();
  });

  /** A team on a plan with segments and broadcasts, its Instagram account connected. */
  async function openTeam(): Promise<InstagramCommentFlow> {
    const opened = await InstagramCommentFlow.open(app);
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({
      organizationId: opened.team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
    return opened;
  }

  /** The person does something in the chat (a story reply, a button tap) and intake runs. */
  async function inChat({
    person,
    item,
  }: {
    person: TestInstagramPerson;
    item: Record<string, unknown>;
  }): Promise<void> {
    await flow.deliver({
      messaging: [
        {
          sender: { id: person.instagramUserId },
          recipient: { id: flow.account.instagramUserId },
          timestamp: Date.now(),
          ...item,
        },
      ],
    });
    await flow.processEvents();
  }

  /** The usernames the contact list answers for the tree (route 18), sorted. */
  async function listed(conditions: ConditionTree): Promise<string[]> {
    const response = await injectAuthenticated(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}?channel_account_id=${flow.account.publicId}&limit=100&conditions=${encodeURIComponent(JSON.stringify(conditions))}`,
      token: flow.team.ownerToken,
    });
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: { username: string }[] }).data
      .map((contact) => contact.username)
      .sort();
  }

  /** How many people an audience holds: the tree itself, or a saved segment. */
  async function countAudience(
    audience: { conditions: ConditionTree } | { segment_id: string },
  ): Promise<number | null> {
    const count = await postAsMember<{ matched: number | null }>({
      app,
      token: flow.team.ownerToken,
      path: '/app/segments/audience-count',
      payload: { channel_account_id: flow.account.publicId, ...audience },
    });
    return count.matched;
  }

  /**
   * The tree holds exactly these people everywhere: on the list, in the count of unsaved
   * conditions, in the saved segment (reopened with the same tree) and in a broadcast to it.
   */
  async function expectEveryReaderHolds({
    conditions,
    people,
  }: {
    conditions: ConditionTree;
    people: readonly TestInstagramPerson[];
  }): Promise<void> {
    expect(await listed(conditions)).toEqual(people.map((person) => person.username).sort());
    expect(await countAudience({ conditions })).toBe(people.length);

    const saved = await postAsMember<{ id: string }>({
      app,
      token: flow.team.ownerToken,
      path: '/app/segments',
      payload: {
        channel_account_id: flow.account.publicId,
        name: `Group ${randomUUID().slice(0, 8)}`,
        conditions,
      },
    });
    const reopened = await injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath(`/app/segments/${saved.id}`),
      token: flow.team.ownerToken,
    });
    expect((reopened.json() as { data: { conditions: unknown } }).data.conditions).toEqual(
      conditions,
    );
    expect(await countAudience({ segment_id: saved.id })).toBe(people.length);

    const broadcastPublicId = await sendBroadcastOverRoutes({
      app,
      token: flow.team.ownerToken,
      account: {
        channelAccountId: flow.account.channelAccountId,
        channelAccountPublicId: flow.account.publicId,
        instagramAccountId: flow.account.id,
      },
      name: 'Honest group',
      audience: { segment_id: saved.id },
      // Everyone the group holds, open chat or not.
      send: { mode: 'when_chat_opens', open_wait_days: 3 },
    });
    const [databaseTasks] = queues;
    if (databaseTasks === undefined) throw new Error('the flow opened no database-task queue');
    await workDatabaseTasks({ app, queue: databaseTasks });
    expect((await readBroadcast(broadcastPublicId)).matched).toBe(people.length);
  }

  describe('her last direct message (bug 10, C1)', () => {
    it('holds a typed DM, a story reply and a button tap but never a commenter; the old window still holds all four', async () => {
      const writer = flow.instagram.person('dm.writer');
      const replier = flow.instagram.person('story.replier');
      const tapper = flow.instagram.person('button.tapper');
      const commenter = flow.instagram.person('only.commenter');
      await flow.answer({ person: writer, text: 'hello there' });
      await inChat({
        person: replier,
        item: {
          message: {
            mid: `m_${randomUUID()}`,
            text: 'so pretty',
            reply_to: {
              story: { id: nextInstagramObjectId(), url: 'https://example.com/story' },
            },
          },
        },
      });
      await inChat({
        person: tapper,
        item: {
          postback: { mid: `m_${randomUUID()}`, title: 'Prices?', payload: 'starter:Prices?' },
        },
      });
      await flow.commentAndProcess({
        person: commenter,
        postId: nextInstagramObjectId(),
        text: 'lovely',
      });

      await expectEveryReaderHolds({
        conditions: only({ field: 'active', last_direct_message_within_days: 1 }),
        people: [writer, replier, tapper],
      });
      expect(await listed(only({ field: 'active', last_message_within_days: 1 }))).toEqual(
        [writer, replier, tapper, commenter].map((person) => person.username).sort(),
      );
    });

    it('drops a DM from before the window, in calendar days of the organization', async () => {
      const recent = flow.instagram.person('recent.writer');
      const earlier = flow.instagram.person('earlier.writer');
      await flow.answer({ person: recent, text: 'hi' });
      await flow.answer({ person: earlier, text: 'hi' });
      await flow.updateContact({
        person: earlier,
        values: {
          last_direct_message_received_at: new Date(Date.now() - 3 * MILLISECONDS_PER_DAY),
        },
      });
      const within = (days: number) =>
        only({ field: 'active', last_direct_message_within_days: days });
      expect(await listed(within(2))).toEqual([recent.username]);
      expect(await listed(within(5))).toEqual([earlier.username, recent.username].sort());
    });
  });

  describe('everyone who commented on one post (bug 11, C3)', () => {
    const commentedOn = (post: string, more: Record<string, unknown> = {}) =>
      only({ field: 'commented', post, ...more });

    it('holds the commenter whose words matched nothing beside the answered one, each counted once', async () => {
      const postId = nextInstagramObjectId();
      await flow.createAutomation({ name: 'PRICE', keywords: ['price'] });
      const answered = flow.instagram.person('asked.price');
      const unmatched = flow.instagram.person('said.nice');
      const elsewhere = flow.instagram.person('other.post');
      const answeredComment = await flow.commentAndProcess({
        person: answered,
        postId,
        text: 'price please',
      });
      const unmatchedComment = await flow.commentAndProcess({
        person: unmatched,
        postId,
        text: 'nice photo',
      });
      await flow.commentAndProcess({
        person: elsewhere,
        postId: nextInstagramObjectId(),
        text: 'nice photo',
      });
      // One comment an automation answered, one it logged as matched by nothing.
      expect((await flow.logsOf(answeredComment)).map((log) => log.overall_status)).not.toContain(
        'nothing_matched',
      );
      expect((await flow.logsOf(unmatchedComment)).map((log) => log.overall_status)).toEqual([
        'nothing_matched',
      ]);

      await expectEveryReaderHolds({
        conditions: commentedOn(postId),
        people: [answered, unmatched],
      });
      expect(await listed(commentedOn(postId, { days: 1 }))).toEqual(
        [answered.username, unmatched.username].sort(),
      );
      expect(await listed(commentedOn(postId, { keyword: 'NICE' }))).toEqual([unmatched.username]);
      // The answered comment is stored twice (its row and its log) and is still one comment.
      expect(await listed(commentedOn(postId, { at_least: 2 }))).toEqual([]);
      await flow.commentAndProcess({ person: unmatched, postId, text: 'so nice' });
      await expectEveryReaderHolds({
        conditions: commentedOn('any', { days: 1, at_least: 2 }),
        people: [unmatched],
      });
      // Any post, no keyword: unchanged — everyone who commented.
      expect(await listed(commentedOn('any', { days: 1 }))).toEqual(
        [answered, unmatched, elsewhere].map((person) => person.username).sort(),
      );
    });

    it('holds a commenter while no comment automation is live, and never another organization’s', async () => {
      const postId = nextInstagramObjectId();
      const quiet = flow.instagram.person('quiet.commenter');
      const comment = await flow.commentAndProcess({ person: quiet, postId, text: 'lovely' });
      expect(await flow.logsOf(comment)).toEqual([]);

      // Another team's person comments on a post of the same Meta id.
      const ownFlow = flow;
      flow = await openTeam();
      const stranger = flow.instagram.person('stranger');
      await flow.commentAndProcess({ person: stranger, postId, text: 'lovely' });
      expect(await listed(commentedOn(postId))).toEqual([stranger.username]);

      flow = ownFlow;
      await expectEveryReaderHolds({ conditions: commentedOn(postId), people: [quiet] });
    });
  });

  describe('came in through any automation (bug 12, C2)', () => {
    it('holds only people with a source automation, a deleted one included, alone and beside a tags rule', async () => {
      const kept = await flow.createAutomation({ name: 'PRICE', keywords: ['price'] });
      const removed = await flow.createAutomation({ name: 'GUIDE', keywords: ['guide'] });
      const priced = flow.instagram.person('via.price');
      const guided = flow.instagram.person('via.guide');
      const direct = flow.instagram.person('no.source');
      const postId = nextInstagramObjectId();
      await flow.commentAndProcess({ person: priced, postId, text: 'price' });
      await flow.commentAndProcess({ person: guided, postId, text: 'guide' });
      await flow.answer({ person: direct, text: 'hello' });
      await flow.deleteAutomation(removed);

      const anyAutomation = { field: 'came_in', via: 'first_automation' };
      await expectEveryReaderHolds({ conditions: only(anyAutomation), people: [priced, guided] });
      // Exactly the people whose source automation the list shows — a deleted one's too.
      const rows = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CONTACTS_PATH}?channel_account_id=${flow.account.publicId}&limit=100`,
        token: flow.team.ownerToken,
      });
      const shown = (
        rows.json() as { data: { username: string; first_automation_id: string | null }[] }
      ).data;
      expect(shown).toHaveLength(3);
      expect(
        shown
          .filter((contact) => contact.first_automation_id !== null)
          .map((contact) => contact.username)
          .sort(),
      ).toEqual(await listed(only(anyAutomation)));

      // One automation named: unchanged.
      expect(await listed(only({ ...anyAutomation, value: kept.public_id }))).toEqual([
        priced.username,
      ]);

      await flow.updateContact({ person: priced, values: { tags: ['vip'] } });
      await flow.updateContact({ person: direct, values: { tags: ['vip'] } });
      await expectEveryReaderHolds({
        conditions: {
          op: 'and',
          items: [anyAutomation, { field: 'tags', match: 'any', values: ['vip'] }],
        },
        people: [priced],
      });
    });
  });
});
