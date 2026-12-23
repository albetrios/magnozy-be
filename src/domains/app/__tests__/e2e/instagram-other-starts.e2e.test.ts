import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { CONTACT_BULK_ACTIONS_PATH } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { CONTACT_BULK_ACTION_JOB_NAME } from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import { INSTAGRAM_DATABASE_TASKS_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import { processInstagramTagEventIntakeJob } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-tag-event-intake.processor.js';
import {
  type AutomationFixtureRow,
  automationActionPath,
  automationPath,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { nextInstagramObjectId } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { InstagramCommentFlow, type TestInstagramPerson } from './instagram-comment-flow.helper.js';
import { InstagramSendDriver } from './instagram-send-flow.helper.js';

vi.setConfig({ testTimeout: 140_000, hookTimeout: 60_000 });

const HOUR = 3_600_000;
const MINUTE = 60_000;

/** A hello with a "Send it" button, then one message — the shape every automation here sends. */
function helloSteps({ text, versions }: { text: string; versions?: string[] }) {
  return {
    hello: {
      on: true,
      nudge: true,
      versions: (versions ?? [`${text} hello`]).map((hello) => ({
        text: hello,
        buttons: [{ title: 'Send it', action: 'next' }],
      })),
    },
    messages: [{ kind: 'text', wait_minutes: 0, text: `${text} message` }],
  };
}

/**
 * Flow — every other way to start (feat-instagram-dm-sending ROUTE row R55, AC-20.1–AC-20.11; plan
 * §4, §9, §16 Riya examples 14, 16, 17, 21): DMs, starter-question taps, story replies, mentions,
 * ig.me refs, ads, tags and the broadcast button (P224's `broadcast_tap`), each signed to route 17
 * (or added through route 21), taken in by intake (or the tag intake) and answered through the
 * app's real sending port and send core; only Instagram is faked (nock).
 */
describe('Flow — every other way to start (e2e)', () => {
  let app: FastifyInstance;
  let flow: InstagramCommentFlow;
  let driver: InstagramSendDriver;
  let riya: TestInstagramPerson;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    await initializeI18nextForBackgroundWork();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    flow = await InstagramCommentFlow.open(app, { sending: 'app' });
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({
      organizationId: flow.team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
    driver = new InstagramSendDriver(app, flow);
    driver.mockInstagram();
    riya = flow.instagram.person('riya');
  });

  afterEach(async () => {
    driver.restore();
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** A live automation of `trigger_type` that answers with `name`'s hello. */
  function automationOf(name: string, columns: Record<string, unknown>) {
    return flow.createAutomation({
      name,
      steps: helloSteps({ text: name }),
      ...columns,
    });
  }

  /** The hello texts Instagram took, in order. */
  function hellosSent(): Array<string | undefined> {
    return driver.directMessages.map(InstagramSendDriver.textOf);
  }

  /** Riya writes `text` (optionally a story reply), then intake runs and the lanes drain. */
  async function riyaWrites(text: string, extra: Record<string, unknown> = {}): Promise<void> {
    await driver.deliverMessaging({
      person: riya,
      item: { message: { mid: `m_${randomUUID()}`, text, ...extra } },
    });
    await driver.drain({ passTime: true });
  }

  /** The day passed for her once keys (`dm:<day>`, `ref:<day>`, …): her runs' keys moved a day back. */
  async function nextDay(): Promise<void> {
    await operatorQuery`
      UPDATE app.automation_runs SET once_key = once_key || ':yesterday'
      WHERE organization_id = ${flow.team.organization.id}`;
  }

  describe('the match order (AC-20.1, AC-20.2, AC-20.3, AC-20.10)', () => {
    it('a story reply to S1 is answered by the story automation of S1, not the DM keyword that also starts from story replies (AC-20.1)', async () => {
      const storyId = nextInstagramObjectId();
      await automationOf('ST1', {
        trigger_type: 'story_reply',
        target_scope: 'specific',
        target_instagram_story_id: storyId,
      });
      await automationOf('PRICE', {
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        also_start_from: ['story_reply'],
      });
      await riyaWrites('PRICE', {
        reply_to: { story: { id: storyId, url: 'https://example.com/story' } },
      });
      // ST1 answers with its message: a story start sends no hello (bug 35).
      expect(hellosSent()).toEqual(['ST1 message']);
    });

    it('a starter-question tap is answered by its starter automation, not the DM keyword in it (AC-20.2)', async () => {
      await automationOf('PRICES', {
        trigger_type: 'starter_question',
        starter_questions: ['Prices?'],
      });
      await automationOf('PRICE', { trigger_type: 'dm_keyword', keywords: ['prices'] });
      await driver.deliverMessaging({
        person: riya,
        item: {
          postback: { mid: `m_${randomUUID()}`, title: 'Prices?', payload: 'starter:Prices?' },
        },
      });
      await driver.drain({ passTime: true });
      // PRICES answers with its message: a starter start sends no hello (bug 35).
      expect(hellosSent()).toEqual(['PRICES message']);
    });

    it('"PRICE" twice on one day: the first runs, the second sends nothing and the search ends there; the next day it runs again (AC-20.3)', async () => {
      const price = await automationOf('PRICE', {
        trigger_type: 'dm_keyword',
        keywords: ['price'],
      });
      await automationOf('ANSWER', {
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
      });
      await riyaWrites('PRICE');
      await driver.tapLastButton(riya);
      await driver.drain({ passTime: true });
      expect((await flow.runsOf(price))[0]).toMatchObject({ status: 'completed' });

      await riyaWrites('PRICE');
      // Held by its once key — and "no other automation answered" does not answer it either.
      expect(hellosSent()).toEqual(['PRICE hello', 'PRICE message']);
      expect(await flow.runsOf(price)).toHaveLength(1);

      await nextDay();
      await riyaWrites('PRICE');
      expect(await flow.runsOf(price)).toHaveLength(2);
      expect(hellosSent().at(-1)).toBe('PRICE hello');
    });

    it('a story reply, story mention or shared post nothing else takes gets the welcome first, then the catch-all once a day (fix-lane-eight-edge-cases AC2, #46 #47)', async () => {
      await flow.createAutomation({
        name: 'WELCOME',
        trigger_type: 'first_message',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Welcome!' }] },
      });
      await flow.createAutomation({
        name: 'ANSWER',
        trigger_type: 'default_reply',
        default_reply_mode: 'once_a_day',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'We will answer soon' }] },
      });
      const storyId = nextInstagramObjectId();
      const eventOf: Record<string, () => Record<string, unknown>> = {
        story_reply: () => ({
          text: 'love this',
          reply_to: { story: { id: storyId, url: 'https://example.com/story' } },
        }),
        story_mention: () => ({
          attachments: [{ type: 'story_mention', payload: { url: 'https://example.com/m' } }],
        }),
        shared_post: () => ({
          attachments: [{ type: 'share', payload: { url: 'https://example.com/p' } }],
        }),
      };
      for (const [kind, extra] of Object.entries(eventOf)) {
        const person = flow.instagram.person(`fan.${kind}`);
        const textsTo = () =>
          driver.directMessages
            .filter(
              (call) =>
                (call.body.recipient as { id?: string } | undefined)?.id === person.instagramUserId,
            )
            .map(InstagramSendDriver.textOf);
        for (let event = 0; event < 3; event += 1) {
          await driver.deliverMessaging({
            person,
            item: { message: { mid: `m_${randomUUID()}`, ...extra() } },
          });
          await driver.drain({ passTime: true });
        }
        expect({ kind, texts: textsTo() }).toEqual({
          kind,
          texts: ['Welcome!', 'We will answer soon'],
        });
      }
    });

    describe('the welcome waits for her first typed DM (fix-partly-fixed-bugs-final, bug 46)', () => {
      const textStep = (text: string) => ({ messages: [{ kind: 'text', wait_minutes: 0, text }] });
      const welcome = () =>
        flow.createAutomation({
          name: 'WELCOME',
          trigger_type: 'first_message',
          steps: textStep('Welcome!'),
        });
      const catchAll = () =>
        flow.createAutomation({
          name: 'ANSWER',
          trigger_type: 'default_reply',
          default_reply_mode: 'every_time',
          steps: textStep('We will answer soon'),
        });
      const storyReply = () =>
        riyaWrites('love this', {
          reply_to: { story: { id: nextInstagramObjectId(), url: 'https://example.com/story' } },
        });

      /** Every way another automation answers her before she types: its automation, then her event. */
      const answeredBefore: Array<[string, () => Promise<void>]> = [
        [
          'story reply',
          async () => {
            await flow.createAutomation({
              name: 'STORY',
              trigger_type: 'story_reply',
              steps: textStep('Thank you!'),
            });
            await storyReply();
          },
        ],
        [
          'story mention',
          async () => {
            await flow.createAutomation({
              name: 'MENTION',
              trigger_type: 'story_mention',
              steps: textStep('Thank you!'),
            });
            await driver.deliverMessaging({
              person: riya,
              item: {
                message: {
                  mid: `m_${randomUUID()}`,
                  attachments: [
                    { type: 'story_mention', payload: { url: 'https://example.com/m' } },
                  ],
                },
              },
            });
            await driver.drain({ passTime: true });
          },
        ],
        [
          'tag',
          async () => {
            await flow.createAutomation({
              name: 'VIP',
              trigger_type: 'tag_added',
              trigger_tag: 'vip',
              steps: textStep('Thank you!'),
            });
            // Her tap opened the chat: a tag's message needs an open window, and a tap is no typed DM.
            await driver.deliverMessaging({
              person: riya,
              item: {
                postback: { mid: `m_${randomUUID()}`, title: 'Hours?', payload: 'starter:Hours?' },
              },
            });
            const response = await injectAuthenticated(app, {
              method: 'POST',
              url: CONTACT_BULK_ACTIONS_PATH,
              token: flow.team.ownerToken,
              headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
              payload: {
                channel_account_id: flow.account.publicId,
                action: 'add_tag',
                tag: 'vip',
                filter: {},
              },
            });
            expect(response.statusCode, response.body).toBe(200);
            await runQueuedTasks(CONTACT_BULK_ACTION_JOB_NAME);
            await runTagIntake();
            await driver.drain({ passTime: true });
          },
        ],
      ];

      describe.each(answeredBefore)('%s, then "hi"', (_name, isAnsweredFirst) => {
        it('gets the welcome once, then the catch-all', async () => {
          await isAnsweredFirst();
          await welcome();
          await catchAll();
          expect(hellosSent()).toEqual(['Thank you!']);
          await riyaWrites('hi');
          expect(hellosSent()).toEqual(['Thank you!', 'Welcome!']);
          await riyaWrites('hi');
          expect(hellosSent()).toEqual(['Thank you!', 'Welcome!', 'We will answer soon']);
        });

        it('gets the welcome with no catch-all live, and nothing for a second "hi"', async () => {
          await isAnsweredFirst();
          await welcome();
          await riyaWrites('hi');
          await riyaWrites('hi');
          expect(hellosSent()).toEqual(['Thank you!', 'Welcome!']);
        });
      });

      it('a first contact that is a typed "hi" gets the welcome as today, once', async () => {
        await welcome();
        await catchAll();
        await riyaWrites('hi');
        await riyaWrites('hi');
        expect(hellosSent()).toEqual(['Welcome!', 'We will answer soon']);
      });

      it('a story reply the welcome itself answered settles it: her "hi" gets the catch-all', async () => {
        await welcome();
        await catchAll();
        await storyReply();
        await riyaWrites('hi');
        expect(hellosSent()).toEqual(['Welcome!', 'We will answer soon']);
      });

      it('her first typed DM taken by a keyword settles it, as today', async () => {
        await flow.createAutomation({
          name: 'PRICE',
          trigger_type: 'dm_keyword',
          keywords: ['price'],
          steps: textStep('Prices'),
        });
        await welcome();
        await riyaWrites('price');
        await riyaWrites('hi');
        expect(hellosSent()).toEqual(['Prices']);
      });

      it('never cuts into a chat the owner answers by hand, and is settled by it', async () => {
        await flow.createAutomation({
          name: 'STORY',
          trigger_type: 'story_reply',
          steps: textStep('Thank you!'),
        });
        await welcome();
        await storyReply();
        await flow.deliver({
          messaging: [
            {
              sender: { id: flow.account.instagramUserId },
              recipient: { id: riya.instagramUserId },
              timestamp: Date.now(),
              message: { mid: `m_${randomUUID()}`, text: 'Hi, how can I help?', is_echo: true },
            },
          ],
        });
        await flow.processEvents();
        await riyaWrites('thank you');
        expect(hellosSent()).toEqual(['Thank you!']);
        await riyaWrites('hi');
        expect(hellosSent()).toEqual(['Thank you!']);
      });

      it('her typed answer to a waiting question leaves it due', async () => {
        await flow.createAutomation({
          name: 'STORY',
          trigger_type: 'story_reply',
          steps: {
            email: { on: true, wordings: ['Your email?'] },
            ...textStep('Thank you!'),
          },
        });
        await welcome();
        await storyReply();
        await riyaWrites('riya@example.com');
        expect(hellosSent()).toEqual(['Your email?', 'Thank you!']);
        await riyaWrites('hi');
        expect(hellosSent()).toEqual(['Your email?', 'Thank you!', 'Welcome!']);
      });
    });

    describe("her tap on an automation's quick reply (fix-lane-eight-edge-cases AC4, #41, D25, D26)", () => {
      /** The catch-all that answers every message nothing else takes. */
      function catchAll() {
        return flow.createAutomation({
          name: 'ANSWER',
          trigger_type: 'default_reply',
          default_reply_mode: 'every_time',
          steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'We will answer soon' }] },
        });
      }

      /** MENU ends on "What would you like?" with these quick replies; her "menu" runs it to the end. */
      async function menuWith(replies: string[]) {
        const menu = await flow.createAutomation({
          name: 'MENU',
          trigger_type: 'dm_keyword',
          keywords: ['menu'],
          steps: {
            messages: [
              { kind: 'quick_replies', wait_minutes: 0, text: 'What would you like?', replies },
            ],
          },
        });
        await catchAll();
        await riyaWrites('menu');
        expect(hellosSent()).toEqual(['What would you like?']);
        expect(await flow.runsOf(menu)).toMatchObject([{ status: 'completed' }]);
        return menu;
      }

      /** The payload our send put under every quick reply of the last DM Instagram took. */
      function lastQuickReplyPayload(): string {
        const sent = driver.directMessages.at(-1)?.body.message as
          | { quick_replies?: Array<{ payload: string }> }
          | undefined;
        const payload = sent?.quick_replies?.[0]?.payload;
        if (payload === undefined) throw new Error('the last DM has no quick replies');
        return payload;
      }

      /** Meta delivers her tap as a message: the reply's title, our payload under it; the lanes drain. */
      async function riyaTaps({ title, payload }: { title: string; payload: string }) {
        const mid = `m_${randomUUID()}`;
        await driver.deliverMessaging({
          person: riya,
          item: { message: { mid, text: title, quick_reply: { payload } } },
        });
        await driver.drain({ passTime: true });
        return flow.eventOf(`message:${mid}`);
      }

      it("a reply titled another automation's keyword starts it, one nothing takes gets no catch-all, and her tap counts as her reply — no button-tap counter (D25, D26)", async () => {
        const prices = await automationOf('PRICES', {
          trigger_type: 'dm_keyword',
          keywords: ['prices'],
        });
        const menu = await menuWith(['Prices', 'Hours']);
        const payload = lastQuickReplyPayload();
        expect(payload).toMatch(
          new RegExp(`^${menu.public_id}::${(await flow.onlyRunOf(menu)).public_id}::igm_`),
        );

        // A title nothing takes: no welcome, no catch-all (and no run waits to take her text).
        expect(await riyaTaps({ title: 'Hours', payload })).toMatchObject({
          status: 'processed',
          ignored_reason: null,
        });
        expect(hellosSent()).toEqual(['What would you like?']);
        await riyaTaps({ title: 'Prices', payload });
        expect(await flow.runsOf(prices)).toHaveLength(1);
        expect(hellosSent()).toEqual(['What would you like?', 'PRICES hello']);

        // Counted where her reply counts (MENU's `replied`), never as a hello or follow tap.
        const [counted] = await operatorQuery<
          Array<{ taps: number; links_tapped: number; menu_replied: number }>
        >`
          SELECT
            (SELECT coalesce(sum(taps), 0)::int FROM app.automation_counts
              WHERE automation_id = ${menu.id}) AS taps,
            (SELECT coalesce(sum(links_tapped), 0)::int FROM app.instagram_analytics_day_counts
              WHERE organization_id = ${flow.team.organization.id}) AS links_tapped,
            (SELECT coalesce(sum(count), 0)::int FROM app.automation_outcome_day_counts
              WHERE automation_id = ${menu.id} AND outcome = 'replied') AS menu_replied`;
        expect(counted).toEqual({ taps: 0, links_tapped: 0, menu_replied: 1 });
      });

      it('a reply titled "Stop" opts her out, as her typed stop word does (D25)', async () => {
        await menuWith(['Stop', 'More']);

        expect(await riyaTaps({ title: 'Stop', payload: lastQuickReplyPayload() })).toMatchObject({
          status: 'processed',
        });

        expect((await flow.contactOf(riya)).opted_out_at).not.toBeNull();
        expect(hellosSent()).toEqual(['What would you like?']);
      });

      it('its message left `unknown` (a 5xx): her tap proves it — never sent again, the next message goes, and her text starts nothing on top (D25, fix-late-send-proof B2)', async () => {
        const size = await flow.createAutomation({
          name: 'SIZE',
          trigger_type: 'dm_keyword',
          keywords: ['size'],
          steps: {
            messages: [
              {
                kind: 'quick_replies',
                wait_minutes: 0,
                text: 'Which size?',
                replies: ['Small', 'Medium'],
              },
              { kind: 'text', wait_minutes: 0, text: 'Noted!' },
            ],
          },
        });
        const medium = await automationOf('MEDIUM', {
          trigger_type: 'dm_keyword',
          keywords: ['medium'],
        });
        await catchAll();
        driver.refuseNext({ kind: 'direct_message', code: 2, httpStatus: 500 });
        await riyaWrites('size');
        expect(hellosSent()).toEqual(['Which size?']);
        expect(await flow.runsOf(size)).toMatchObject([{ status: 'waiting', waiting_for: 'any' }]);

        expect(await riyaTaps({ title: 'Medium', payload: lastQuickReplyPayload() })).toMatchObject(
          {
            status: 'processed',
            ignored_reason: 'run_not_waiting',
          },
        );

        expect(hellosSent()).toEqual(['Which size?', 'Noted!']);
        expect(await flow.runsOf(size)).toMatchObject([{ status: 'completed' }]);
        expect(await flow.runsOf(medium)).toEqual([]);
        expect((await driver.messages()).map((message) => message.status)).toEqual([
          'sent',
          'sent',
        ]);
      });
    });

    it('a starter question of a paused automation is plain text at the keyword level (AC-20.10)', async () => {
      await automationOf('PRICES', {
        trigger_type: 'starter_question',
        starter_questions: ['Prices?'],
        status: 'paused',
      });
      await automationOf('PRICE', { trigger_type: 'dm_keyword', keywords: ['prices'] });
      await driver.deliverMessaging({
        person: riya,
        item: {
          postback: { mid: `m_${randomUUID()}`, title: 'Prices?', payload: 'starter:Prices?' },
        },
      });
      await driver.drain({ passTime: true });
      expect(hellosSent()).toEqual(['PRICE hello']);
    });
  });

  describe('the nudge, refs and ads (AC-20.4, AC-20.5, AC-20.6)', () => {
    // A story reply sends no hello (bug 35), so a DM keyword
    // — a start that still sends one — carries the nudge here.
    it('a DM keyword gets the hello in the fast lane; with no tap the nudge goes 60 minutes later with the same version; a tap after it counts for that version; a tap before it cancels it (AC-20.4)', async () => {
      const story = await flow.createAutomation({
        name: 'STORY',
        trigger_type: 'dm_keyword',
        keywords: ['love'],
        steps: helloSteps({ text: 'STORY', versions: ['Version A', 'Version B'] }),
      });
      await riyaWrites('love it');
      const [hello] = await driver.messages();
      expect(hello).toMatchObject({
        message_type: 'opening_message',
        lane: 'fast',
        status: 'sent',
      });
      const nudge = (await driver.messages()).find((row) => row.message_type === 'nudge');
      expect(nudge, JSON.stringify(nudge)).toMatchObject({
        status: 'waiting',
        version_number: hello!.version_number,
      });
      const nudgeWait = nudge!.not_before!.getTime() - hello!.created_at.getTime();
      expect(nudgeWait).toBeGreaterThanOrEqual(59 * MINUTE);
      expect(nudgeWait).toBeLessThanOrEqual(61 * MINUTE);

      // An hour goes by with no tap: the nudge goes, the same hello once more.
      await driver.drain({ passTime: true, horizonMilliseconds: 2 * HOUR });
      expect(hellosSent()).toEqual([
        driver.directMessages[0] && InstagramSendDriver.textOf(driver.directMessages[0]),
        InstagramSendDriver.textOf(driver.directMessages[0]!),
      ]);
      await driver.tapLastButton(riya);
      await driver.drain({ passTime: true });
      const [run] = await flow.runsOf(story);
      expect(run).toMatchObject({ status: 'completed' });
      const [counts] = await operatorQuery<Array<{ taps_by_version: Record<string, number> }>>`
        SELECT taps_by_version FROM app.automation_counts WHERE automation_id = ${story.id}
          AND taps > 0`;
      expect(counts?.taps_by_version).toEqual({ [`hello.${hello!.version_number}`]: 1 });

      // Another DM the tap answers before the nudge: the nudge is cancelled.
      const other = flow.instagram.person('sam');
      await driver.deliverMessaging({
        person: other,
        item: { message: { mid: `m_${randomUUID()}`, text: 'love this' } },
      });
      await driver.drain({ passTime: true });
      await driver.tapLastButton(other);
      await driver.drain({ passTime: true });
      // Its hour comes: she wrote after it was made, so it is cancelled, never sent (P412).
      const sentBefore = driver.directMessages.length;
      await driver.drain({ passTime: true, horizonMilliseconds: 2 * HOUR });
      expect(driver.directMessages).toHaveLength(sentBefore);
      const samContact = await flow.contactOf(other);
      const samNudge = (await driver.messages()).find(
        (row) => row.contact_id === samContact.id && row.message_type === 'nudge',
      );
      expect(samNudge?.status).toBe('cancelled');
    });

    it('a QR ref starts its automation at once; again the same day sends nothing; the next day it runs again (AC-20.5)', async () => {
      const counter = await automationOf('COUNTER', {
        trigger_type: 'ref_link',
        ref_code: 'counter',
      });
      const scan = async () => {
        await driver.deliverMessaging({
          person: riya,
          item: { referral: { ref: 'counter', source: 'SHORTLINK', type: 'OPEN_THREAD' } },
        });
      };
      await scan();
      const [first] = await driver.messages();
      expect(first).toMatchObject({ lane: 'fast', status: 'waiting' });
      expect(first!.not_before!.getTime() - first!.created_at.getTime()).toBeLessThan(3_000);
      await driver.drain({ passTime: true });
      // Its message at once: a link or QR start sends no hello (bug 35).
      expect(hellosSent()).toEqual(['COUNTER message']);
      expect((await flow.runsOf(counter))[0]).toMatchObject({ status: 'completed' });

      // Held by its once key `ref:<day>`, not by an open run.
      await scan();
      await driver.drain({ passTime: true });
      expect(await flow.runsOf(counter)).toHaveLength(1);

      await nextDay();
      await scan();
      await driver.drain({ passTime: true });
      expect(await flow.runsOf(counter)).toHaveLength(2);
    });

    it('"Send message" on an ad with its ready text: the ad automation answers despite another automation\'s keyword in the text; a second tap that week sends nothing (AC-20.6)', async () => {
      const ad = await automationOf('AD1203', { trigger_type: 'ad_message', ad_id: '1203' });
      await automationOf('AVAILABLE', { trigger_type: 'dm_keyword', keywords: ['available'] });
      const tapAd = () =>
        riyaWrites('Hi! Is this available?', {
          referral: { source: 'ADS', type: 'OPEN_THREAD', ad_id: '1203' },
        });
      await tapAd();
      expect(hellosSent()).toEqual(['AD1203 message']);
      await tapAd();
      expect(hellosSent()).toEqual(['AD1203 message']);
      expect(await flow.runsOf(ad)).toHaveLength(1);
    });

    it('"Send message" on an ad no automation takes: her ready text goes on as her message — the keyword automation answers it (webhook gap 3)', async () => {
      const available = await automationOf('AVAILABLE', {
        trigger_type: 'dm_keyword',
        keywords: ['available'],
      });
      await riyaWrites('Hi! Is this available?', {
        referral: {
          source: 'ADS',
          type: 'OPEN_THREAD',
          ad_id: '9999',
          ads_context_data: { ad_title: 'Spring sale' },
        },
      });
      expect(hellosSent()).toEqual(['AVAILABLE hello']);
      expect(await flow.runsOf(available)).toHaveLength(1);
    });
  });

  describe('what never starts, and the quiet after the owner typed (AC-20.7, AC-20.8, AC-20.11)', () => {
    it('a reaction, an edited message, a read receipt or our own echo never starts an automation (AC-20.7)', async () => {
      await automationOf('ANY', {
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
      });
      await automationOf('PRICE', { trigger_type: 'dm_keyword', keywords: ['price'] });
      const mid = `m_${randomUUID()}`;
      for (const item of [
        { reaction: { mid, action: 'react', reaction: 'love', emoji: '❤' } },
        { message_edit: { mid, text: 'PRICE', num_edit: 1 } },
        { read: { mid } },
      ]) {
        await driver.deliverMessaging({ person: riya, item });
      }
      await flow.deliver({
        messaging: [
          {
            sender: { id: flow.account.instagramUserId },
            recipient: { id: riya.instagramUserId },
            timestamp: Date.now(),
            message: { mid: `m_${randomUUID()}`, text: 'PRICE', is_echo: true },
          },
        ],
      });
      await flow.processEvents();
      await driver.drain({ passTime: true });
      expect(driver.calls).toEqual([]);
      expect(await flow.runs()).toEqual([]);
    });

    it('after the owner typed to Riya by hand, "no other automation answered" sends her nothing for 6 hours; other people are not affected (AC-20.8)', async () => {
      // "No other automation answered" with no hello: each run ends with its message.
      const fallback = await flow.createAutomation({
        name: 'ANSWER',
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'We will answer soon' }] },
      });
      const sam = flow.instagram.person('sam');
      await riyaWrites('hello');
      await driver.deliverMessaging({
        person: sam,
        item: { message: { mid: `m_${randomUUID()}`, text: 'hello' } },
      });
      await driver.drain({ passTime: true });
      const runsBefore = (await flow.runsOf(fallback)).length;

      // The owner types to her by hand: an echo of a message we never sent.
      await flow.deliver({
        messaging: [
          {
            sender: { id: flow.account.instagramUserId },
            recipient: { id: riya.instagramUserId },
            timestamp: Date.now(),
            message: { mid: `m_owner_${randomUUID()}`, text: 'Hi Riya, it is me', is_echo: true },
          },
        ],
      });
      await flow.processEvents();
      await riyaWrites('thanks');
      await driver.deliverMessaging({
        person: sam,
        item: { message: { mid: `m_${randomUUID()}`, text: 'more please' } },
      });
      await driver.drain({ passTime: true });

      const riyaContact = await flow.contactOf(riya);
      const runs = (await flow.runsOf(fallback)).slice(runsBefore);
      expect(runs.some((run) => run.contact_id === riyaContact.id)).toBe(false);
      const samContact = await flow.contactOf(sam);
      expect(runs.some((run) => run.contact_id === samContact.id)).toBe(true);

      // The team inbox (feat-instagram-inbox R8, CVC2): her messages are in her conversation once
      // each, and the owner's hand-typed echo is the Instagram app's own message (CV4).
      const thread = await operatorQuery<Array<{ sender_type: string; text: string | null }>>`
        SELECT m.sender_type, m.text FROM app.instagram_conversation_messages m
        JOIN app.instagram_conversations c ON c.id = m.instagram_conversation_id
        WHERE c.contact_id = ${riyaContact.id}
        ORDER BY m.sent_at, m.id`;
      expect(
        thread.filter((message) => message.sender_type === 'contact').map((m) => m.text),
      ).toEqual(['hello', 'thanks']);
      expect(thread.filter((message) => message.sender_type === 'instagram_app')).toEqual([
        { sender_type: 'instagram_app', text: 'Hi Riya, it is me' },
      ]);
      // The sender's result save wrote the automation's DM to Sam into his conversation.
      const samAutomationTexts = await operatorQuery<Array<{ text: string | null }>>`
        SELECT m.text FROM app.instagram_conversation_messages m
        JOIN app.instagram_conversations c ON c.id = m.instagram_conversation_id
        WHERE c.contact_id = ${samContact.id} AND m.sender_type = 'automation'`;
      expect(samAutomationTexts.map((message) => message.text)).toContain('We will answer soon');
    });

    it("with the account's automation switch off, her DM still reaches the team inbox and starts nothing (feat-instagram-inbox I-D22)", async () => {
      const fallback = await flow.createAutomation({
        name: 'OFF',
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Automatic answer' }] },
      });
      await operatorQuery`
        UPDATE app.channel_accounts SET is_automation_enabled = false
        WHERE id = ${flow.account.channelAccountId}`;
      const nina = flow.instagram.person('nina');

      await driver.deliverMessaging({
        person: nina,
        item: { message: { mid: `m_${randomUUID()}`, text: 'are you open?' } },
      });
      await driver.drain({ passTime: true });

      const ninaContact = await flow.contactOf(nina);
      expect(
        (await flow.runsOf(fallback)).filter((run) => run.contact_id === ninaContact.id),
      ).toEqual([]);
      const thread = await operatorQuery<Array<{ sender_type: string; text: string | null }>>`
        SELECT m.sender_type, m.text FROM app.instagram_conversation_messages m
        JOIN app.instagram_conversations c ON c.id = m.instagram_conversation_id
        WHERE c.contact_id = ${ninaContact.id}`;
      expect(thread).toEqual([{ sender_type: 'contact', text: 'are you open?' }]);
    });

    it('while a team member holds her conversation every automation DM to her waits, and on release it goes (feat-instagram-inbox AC-3.1, AC-3.2, BRIEF-4)', async () => {
      await flow.createAutomation({
        name: 'HELD',
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Automatic answer' }] },
      });
      await riyaWrites('hello');
      expect(hellosSent()).toEqual(['Automatic answer']);
      const riyaContact = await flow.contactOf(riya);
      const conversations = await operatorQuery<Array<{ public_id: string }>>`
        SELECT public_id FROM app.instagram_conversations WHERE contact_id = ${riyaContact.id}`;
      const conversationPath = (action: string) =>
        testApiPath(
          `/app/social/instagram/conversations/${conversations[0]?.public_id ?? ''}/${action}`,
        );

      const take = await injectAuthenticated(app, {
        method: 'POST',
        url: conversationPath('take'),
        token: flow.team.ownerToken,
        payload: {},
      });
      expect(take.statusCode, take.body).toBe(200);
      await riyaWrites('anyone there?');
      // Held: the automation's DM to her waits while the team holds her conversation.
      expect(hellosSent()).toEqual(['Automatic answer']);

      const release = await injectAuthenticated(app, {
        method: 'POST',
        url: conversationPath('release'),
        token: flow.team.ownerToken,
        payload: {},
      });
      expect(release.statusCode, release.body).toBe(200);
      await driver.drain({ passTime: true });
      expect(hellosSent()).toEqual(['Automatic answer', 'Automatic answer']);
    });

    it('closing her held conversation ends the hold too: the waiting automation DM goes (I-D3, AC-3.2)', async () => {
      await flow.createAutomation({
        name: 'HELD',
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Automatic answer' }] },
      });
      await riyaWrites('hello');
      const riyaContact = await flow.contactOf(riya);
      const conversations = await operatorQuery<Array<{ public_id: string }>>`
        SELECT public_id FROM app.instagram_conversations WHERE contact_id = ${riyaContact.id}`;
      const path = testApiPath(
        `/app/social/instagram/conversations/${conversations[0]?.public_id ?? ''}`,
      );
      await injectAuthenticated(app, {
        method: 'POST',
        url: `${path}/take`,
        token: flow.team.ownerToken,
        payload: {},
      });
      await riyaWrites('anyone there?');
      expect(hellosSent()).toEqual(['Automatic answer']);

      const closed = await injectAuthenticated(app, {
        method: 'PATCH',
        url: path,
        token: flow.team.ownerToken,
        payload: { state: 'closed' },
      });
      expect(closed.statusCode, closed.body).toBe(200);
      await driver.drain({ passTime: true });
      expect(hellosSent()).toEqual(['Automatic answer', 'Automatic answer']);
    });

    it('a way to start whose Meta test has not passed — mentions — cannot go live, so it never starts a run (AC-20.11, E-D11; story repost and ad comments left the list, feat-automation-triggers T-D24; Live comments, feat-automation-messages AM9)', async () => {
      for (const triggerType of ['mention'] as const) {
        const draft = await insertAutomation({
          organizationId: flow.team.organization.id,
          channelAccountId: flow.account.channelAccountId,
          name: triggerType,
          trigger_type: triggerType,
          keywords: ['link'],
          steps: helloSteps({ text: triggerType }) as AutomationFixtureRow['steps'],
        });
        const response = await goLive(draft);
        expect(response.statusCode, `${triggerType}: ${response.body}`).toBe(409);
        expect((await flow.readAutomation(draft.public_id)).status).toBe('draft');
      }
      expect(await flow.runs()).toEqual([]);
    });
  });

  describe('a message removed from a live automation, then added back (fix-automation-delivery-and-builder #21)', () => {
    it('the save that adds it back ends nobody, and she can start again', async () => {
      const messages = [
        { kind: 'text', wait_minutes: 0, text: 'One' },
        { kind: 'text', wait_minutes: 600, text: 'Two' },
      ];
      const price = await flow.createAutomation({
        name: 'PRICE',
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: { messages },
      });
      const save = async (kept: typeof messages) => {
        const response = await injectAuthenticated(app, {
          method: 'PATCH',
          url: automationPath(price.public_id),
          token: flow.team.ownerToken,
          payload: { steps: { messages: kept } },
        });
        expect(response.statusCode, response.body).toBe(200);
      };
      const writesPrice = async (person: TestInstagramPerson) => {
        await driver.deliverMessaging({
          person,
          item: { message: { mid: `m_${randomUUID()}`, text: 'PRICE' } },
        });
        await driver.drain({ passTime: true });
      };
      const statuses = async () => (await flow.runsOf(price)).map((run) => run.status);

      await writesPrice(riya);
      expect(await statuses()).toEqual(['running']);
      await save(messages.slice(0, 1));
      expect(await statuses()).toEqual(['cancelled']);

      await save(messages);
      expect(await statuses()).toEqual(['cancelled']);
      await nextDay();
      await writesPrice(riya);
      await writesPrice(flow.instagram.person('maya'));
      expect(await statuses()).toEqual(['cancelled', 'running', 'running']);
      // The same content saved again: both wait for message 2 and go on.
      await save(messages);
      await driver.drain({ passTime: true, horizonMilliseconds: 11 * HOUR });
      expect(await statuses()).toEqual(['cancelled', 'completed', 'completed']);
      expect(hellosSent().filter((sent) => sent === 'Two')).toHaveLength(2);
    });
  });

  describe('tags and the broadcast button (AC-20.9; P224 broadcast_tap)', () => {
    it('tagging 1,200 contacts "vip" saves 1,200 tag events in pieces of 500; only the open windows get the VIP message, the rest start nothing (window_closed) (AC-20.9)', async () => {
      const vip = await automationOf('VIP', { trigger_type: 'tag_added', trigger_tag: 'vip' });
      await insertContacts({ count: 1_200, openWindowCount: 90 });
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: CONTACT_BULK_ACTIONS_PATH,
        token: flow.team.ownerToken,
        headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
        payload: {
          channel_account_id: flow.account.publicId,
          action: 'add_tag',
          tag: 'vip',
          filter: {},
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(await runQueuedTasks(CONTACT_BULK_ACTION_JOB_NAME)).toBe(3);

      const [events] = await operatorQuery<Array<{ total: string }>>`
        SELECT count(*)::text AS total FROM app.contact_tag_events
        WHERE organization_id = ${flow.team.organization.id} AND tag = 'vip'`;
      expect(Number(events?.total)).toBe(1_200);

      await runTagIntake();
      await driver.drain({ passTime: true });
      const runs = await flow.runsOf(vip);
      expect(runs).toHaveLength(90);
      expect(driver.directMessages).toHaveLength(90);
      expect(new Set(hellosSent())).toEqual(new Set(['VIP message']));
    });

    it("a broadcast button starts the automation it names for her and counts her in the broadcast's taps (P224)", async () => {
      const guide = await automationOf('GUIDE', {
        trigger_type: 'dm_keyword',
        keywords: ['guide'],
      });
      await riyaWrites('hello there');
      const [broadcast] = await getOperatorDatabase()
        .insert(broadcasts)
        .values({
          public_id: generatePublicId('broadcast'),
          organization_id: flow.team.organization.id,
          channel_account_id: flow.account.channelAccountId,
          name: 'New guide',
          status: 'sending',
          mode: 'now',
          conditions: { op: 'and', items: [] },
          messages: [{ kind: 'text', wait_minutes: 0, text: 'New guide is out' }],
          start_automation_id: guide.id,
          started_at: new Date(),
        })
        .returning();
      // She is one of its recipients: `taps` counts people by their rows.
      await operatorQuery`
        INSERT INTO app.broadcast_recipients
          (organization_id, channel_account_id, broadcast_id, contact_id, broadcast_started_at,
           status, sent_at)
        SELECT broadcast.organization_id, broadcast.channel_account_id, broadcast.id, contact.id,
          broadcast.started_at, 'sent', now()
        FROM app.broadcasts AS broadcast
        JOIN app.contacts AS contact
          ON contact.organization_id = broadcast.organization_id
         AND contact.channel_account_id = broadcast.channel_account_id
        WHERE broadcast.id = ${broadcast!.id}`;
      await driver.deliverMessaging({
        person: riya,
        item: {
          postback: {
            mid: `m_${randomUUID()}`,
            title: 'Get it',
            payload: `${broadcast!.public_id}::${generatePublicId('instagramMessage')}`,
          },
        },
      });
      await driver.drain({ passTime: true });

      const [run] = await flow.runsOf(guide);
      expect(run).toMatchObject({ trigger_type: 'dm_keyword' });
      expect(hellosSent()).toContain('GUIDE hello');
      const [numbers] = await operatorQuery<Array<{ taps: number }>>`
        SELECT taps FROM app.broadcasts WHERE id = ${broadcast!.id}`;
      expect(numbers?.taps).toBe(1);
    });
  });

  /** Inserts `count` contacts of the account, the first `openWindowCount` with her window open. */
  async function insertContacts({
    count,
    openWindowCount,
  }: {
    count: number;
    openWindowCount: number;
  }): Promise<void> {
    await operatorQuery`
      WITH made AS (
        INSERT INTO app.contacts (public_id, organization_id, channel_account_id, instagram_user_id, first_seen_at)
        SELECT 'con_' || lpad(to_hex(n), 21, '0'), ${flow.team.organization.id},
          ${flow.account.channelAccountId}, (9100000000000000 + n)::text, now()
        FROM generate_series(1, ${count}) AS n
        RETURNING id, instagram_user_id
      )
      INSERT INTO app.contact_activities (contact_id, organization_id, channel_account_id,
        last_message_received_at, last_direct_message_received_at)
      SELECT id, ${flow.team.organization.id}, ${flow.account.channelAccountId}, now(),
        CASE WHEN instagram_user_id::bigint - 9100000000000000 <= ${openWindowCount}
          THEN now() - interval '2 hours' ELSE now() - interval '3 days' END
      FROM made`;
  }

  /** Runs the queued database-heavy tasks named `jobName` of this team until none is left. */
  async function runQueuedTasks(jobName: string): Promise<number> {
    const queue = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
    const handler = app.appDomain.instagramSendWork.taskHandlers[jobName];
    let ran = 0;
    try {
      for (;;) {
        const jobs = (await queue.getJobs(['waiting', 'prioritized', 'delayed'])).filter(
          (job) =>
            job.name === jobName &&
            job.data.organizationPublicId === flow.team.organization.public_id,
        );
        if (jobs.length === 0) return ran;
        for (const job of jobs) {
          await handler?.run({
            organizationPublicId: job.data.organizationPublicId,
            taskInput: handler.inputSchema.parse(job.data.taskInput),
            context: {
              jobId: String(job.id),
              runInDatabaseSlot: (callback) => callback(),
              returnTicket: async () => {
                throw new Error('not returned');
              },
            },
          });
          await job.remove();
          ran += 1;
        }
      }
    } finally {
      await queue.close();
    }
  }

  /** The tag intake (WC-27): every contact with an undone tag event, in pieces of 500. */
  async function runTagIntake(): Promise<void> {
    const rows = await operatorQuery<Array<{ public_id: string }>>`
      SELECT DISTINCT c.public_id FROM app.contact_tag_events e
      JOIN app.contacts c ON c.id = e.contact_id AND c.organization_id = e.organization_id
      WHERE e.organization_id = ${flow.team.organization.id} AND e.done_at IS NULL`;
    const publicIds = rows.map((row) => row.public_id);
    for (let start = 0; start < publicIds.length; start += 500) {
      await processInstagramTagEventIntakeJob({
        jobData: {
          organizationPublicId: flow.team.organization.public_id,
          contactPublicIds: publicIds.slice(start, start + 500),
        },
        services: { ...app.appDomain, organizationService: app.tenancyDomain.organizationService },
        jobId: `tag-intake-${start}`,
      });
    }
  }

  /** Route 32 for `automation`. */
  function goLive(automation: AutomationFixtureRow) {
    return injectAuthenticated(app, {
      method: 'POST',
      url: automationActionPath({ automationPublicId: automation.public_id, action: 'go-live' }),
      token: flow.team.ownerToken,
      headers: { 'x-idempotency-key': `go-live-${automation.public_id}-${randomUUID()}` },
    });
  }
});
