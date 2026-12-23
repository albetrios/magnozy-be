import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { META_GRAPH_BASE_URL } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createWorkerContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  buildLaneHarness,
  type LaneHarness,
  type LaneHarnessAccount,
  readLaneRow,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { InstagramSlowLaneRules } from '@/domains/app/sub-domains/instagram-sending/instagram-slow-lane.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HOUR = 3_600_000;
const MINUTE = 60_000;

/**
 * The slow lane's rules in the real send core (feat-instagram-dm-sending routes-final § 6.10 WC-5,
 * § 6.A.10; plan §28; ROUTE row R43 — AC-17.1, AC-17.3, AC-17.4; launch AC-7.19): the opening DM as
 * a private reply to her comment with its text read at the last moment, one per box at least 1.5 s
 * apart, the 4 : 1 mix, the checks again, the 24-hour person rule, the plain-text fallback, the
 * comment check before `deleted_comment` and the stop test's 3 turns. Meta via nock only.
 */
describe('InstagramSlowLaneRules (database)', () => {
  let organization: { id: number; public_id: string };
  let account: LaneHarnessAccount;
  let automationId: number;
  let harness: LaneHarness;
  let fastTickets: Array<{ instagramMessagePublicId: string }>;
  let random: number;

  const igUserId = () => `1784${account.channel_account_id}`;
  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  async function contactWith(
    overrides: Omit<
      Parameters<typeof insertContact>[0],
      'organizationId' | 'instagramAccountId'
    > = {},
  ) {
    return insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      full_name: 'Riya',
      username: 'riya.k',
      ...overrides,
    });
  }

  /** A comment run and its waiting opening private reply, the comment `minutesAgo` old. */
  async function waitingOpening({
    contactId,
    minutesAgo = 1,
    commentId = '17900000000000001',
    messageType = 'opening_message',
    runAutomationId = automationId,
  }: {
    contactId: number;
    minutesAgo?: number;
    commentId?: string;
    messageType?: 'opening_message' | 'email_question' | 'message';
    /** The run's automation — one open run per person and automation. */
    runAutomationId?: number;
  }) {
    const commentAt = new Date(Date.now() - minutesAgo * MINUTE);
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: runAutomationId,
      contactId,
      trigger_type: 'comment',
      trigger_instagram_comment_id: commentId,
      trigger_instagram_media_id: '17800000000000001',
      trigger_occurred_at: commentAt,
      status: 'running',
      current_step: 'comment_reply',
      waiting_for: null,
      waiting_since_at: null,
    });
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: messageType,
      message_number: messageType === 'message' ? 1 : null,
      lane: 'slow',
      channel: 'private_reply',
      is_counted_as_direct_message: true,
      status: 'waiting',
      reason: null,
      trigger_occurred_at: commentAt,
      not_before: commentAt,
    });
  }

  function metaSends(answers: Array<{ status: number; body: object }>, bodies: unknown[] = []) {
    let scope = nock(META_GRAPH_BASE_URL);
    for (const answer of answers) {
      scope = scope
        .post(`/v27.0/${igUserId()}/messages`, (body) => {
          bodies.push(body);
          return true;
        })
        .query(true)
        .reply(answer.status, answer.body);
    }
    return scope;
  }

  /** A harness with the real opening bookkeeping, as the app container wires it (SN4). */
  function harnessWithOpeningTimes() {
    return buildLaneHarness({
      organization,
      account,
      laneRules: (messageService) => ({
        slow: new InstagramSlowLaneRules({
          messageService,
          composeService: new InstagramSendComposeService({ translate: (key) => `t:${key}` }),
          enqueueFastMessage: async (ticket) => {
            fastTickets.push(ticket);
          },
          random: () => random,
        }),
      }),
      messageServiceOptions: {
        recordContactOpeningMessage: ({ databaseHandle, organizationId, contactId, sentAt }) =>
          createWorkerContactRepository(databaseHandle).recordActivity({
            organizationId,
            contactId,
            change: { kind: 'opening_message', at: sentAt },
          }),
      },
    });
  }

  beforeEach(async () => {
    await cleanupDatabase();
    nock.cleanAll();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: {
        hello: {
          on: true,
          versions: [
            {
              text: 'Hi {name}! Want the guide?',
              buttons: [{ title: 'Send me the guide', action: 'next' }],
            },
          ],
        },
        email: { on: true, wordings: [''] },
      },
    });
    automationId = automation.id;
    fastTickets = [];
    random = 0.5;
    harness = buildLaneHarness({
      organization,
      account,
      laneRules: (messageService) => ({
        slow: new InstagramSlowLaneRules({
          messageService,
          composeService: new InstagramSendComposeService({ translate: (key) => `t:${key}` }),
          enqueueFastMessage: async (ticket) => {
            fastTickets.push(ticket);
          },
          random: () => random,
        }),
      }),
    });
  });

  afterEach(() => {
    nock.cleanAll();
  });

  it('sends the opening DM as a private reply to her comment, {name} filled, the next box booked at least 1.5 s later (AC-17.1, AC-17.3)', async () => {
    const contact = await contactWith();
    const message = await waitingOpening({ contactId: contact.id });
    const bodies: unknown[] = [];
    const meta = metaSends([{ status: 200, body: { message_id: 'mid.open.1' } }], bodies);
    const before = Date.now();
    await harness.turn('slow');
    expect(meta.isDone()).toBe(true);
    expect(bodies[0]).toEqual({
      recipient: { comment_id: '17900000000000001' },
      message: {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'button',
            text: 'Hi Riya! Want the guide?',
            buttons: [
              {
                type: 'postback',
                title: 'Send me the guide',
                payload: expect.stringMatching(/^aut_.+::run_.+$/),
              },
            ],
          },
        },
      },
    });
    const [sent] = await readInstagramOutgoingMessages(organization.id);
    expect(sent).toMatchObject({ public_id: message.public_id, status: 'sent' });
    const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    // A new account opens 150 an hour for its first 7 days (D5): 24-second boxes; this send opened
    // a box, the next one follows it.
    const box = 24_000;
    const boxStart = lane.box_start!.getTime();
    expect(boxStart).toBeGreaterThanOrEqual(before + box - 1_000);
    expect(lane.next_run_at!.getTime()).toBeGreaterThanOrEqual(boxStart);
    expect(lane.next_run_at!.getTime()).toBeLessThan(boxStart + box);
    expect(lane.next_run_at!.getTime() - lane.last_sent_at!.getTime()).toBeGreaterThanOrEqual(
      1_500,
    );
    expect(lane.pick_count).toBe(1);
    expect(harness.recorded).toEqual([expect.objectContaining({ step: 'hello', result: 'sent' })]);
  });

  it('paces an account past its first 7 days at 600 an hour: 6-second boxes (AC-17.1, D5)', async () => {
    await operatorQuery`
      UPDATE app.channel_accounts SET connected_at = now() - interval '8 days'
      WHERE id = ${account.channel_account_id}`;
    const contact = await contactWith();
    await waitingOpening({ contactId: contact.id });
    metaSends([{ status: 200, body: { message_id: 'mid.open.1' } }]);
    await harness.turn('slow');
    const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    const boxStart = lane.box_start!.getTime();
    expect(boxStart - lane.last_sent_at!.getTime()).toBe(6_000);
    // random 0.5 → the middle of the next box.
    expect(lane.next_run_at!.getTime()).toBe(boxStart + 3_000);
  });

  it('never sends two in one box: a ticket before the box second sends nothing and the lane sleeps until it (AC-17.1)', async () => {
    const first = await contactWith();
    const second = await contactWith({ username: 'aman' });
    await waitingOpening({ contactId: first.id });
    await waitingOpening({ contactId: second.id, commentId: '17900000000000002' });
    metaSends([{ status: 200, body: { message_id: 'mid.open.1' } }]);
    await harness.turn('slow');
    const booked = (await readLaneRow({ organizationId: organization.id, account, lane: 'slow' }))
      .next_run_at!;
    const early = metaSends([{ status: 200, body: { message_id: 'mid.open.2' } }]);
    await harness.turn('slow');
    expect(early.isDone()).toBe(false);
    const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    expect(lane.next_run_at!.getTime()).toBe(booked.getTime());
    expect(lane.wait_reason).toBe('box');
    expect(
      (await readInstagramOutgoingMessages(organization.id)).map((row) => row.status).sort(),
    ).toEqual(['sent', 'waiting']);
  });

  it('mixes new and old comments 4 : 1: place 5 takes the oldest (plan §28.2)', async () => {
    const contact = await contactWith();
    const other = await contactWith({ username: 'old.one' });
    await waitingOpening({ contactId: contact.id, minutesAgo: 1 });
    const old = await waitingOpening({
      contactId: other.id,
      minutesAgo: 5 * 60,
      commentId: '17900000000000009',
    });
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET pick_count = 4
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    const bodies: Array<{ recipient: unknown }> = [];
    metaSends([{ status: 200, body: { message_id: 'mid.old' } }], bodies);
    await harness.turn('slow');
    expect(bodies[0]?.recipient).toEqual({ comment_id: '17900000000000009' });
    const rows = await readInstagramOutgoingMessages(organization.id);
    expect(rows.find((row) => row.public_id === old.public_id)?.status).toBe('sent');
    expect(
      (await readLaneRow({ organizationId: organization.id, account, lane: 'slow' })).pick_count,
    ).toBe(5);
  });

  describe('live taps first and past comments paced (fix-send-live-taps-first)', () => {
    /** The slow lane as just after a send `secondsAgo` ago, its box second passed. */
    async function laneSentSecondsAgo(secondsAgo: number, pickCount = 0): Promise<void> {
      await operatorQuery`
        UPDATE app.instagram_send_lanes
        SET last_sent_at = now() - make_interval(secs => ${secondsAgo}),
            next_run_at = now() - interval '1 second', pick_count = ${pickCount}
        WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    }

    it('holds a past comment until 60 s after the last send and sends a new one in its place (B)', async () => {
      const fresh = await contactWith();
      const other = await contactWith({ username: 'old.one' });
      const newOne = await waitingOpening({ contactId: fresh.id, minutesAgo: 1 });
      await waitingOpening({
        contactId: other.id,
        minutesAgo: 5 * 60,
        commentId: '17900000000000009',
      });
      // Place 5 would take the oldest (4 : 1).
      await laneSentSecondsAgo(10, 4);
      const bodies: Array<{ recipient: unknown }> = [];
      metaSends([{ status: 200, body: { message_id: 'mid.new' } }], bodies);
      await harness.turn('slow');
      expect(bodies[0]?.recipient).toEqual({ comment_id: '17900000000000001' });
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.find((row) => row.public_id === newOne.public_id)?.status).toBe('sent');
    });

    it('waits out the gap when only past comments wait, then sends one (B)', async () => {
      const other = await contactWith({ username: 'old.one' });
      const old = await waitingOpening({
        contactId: other.id,
        minutesAgo: 5 * 60,
        commentId: '17900000000000009',
      });
      await laneSentSecondsAgo(10);
      const early = metaSends([{ status: 200, body: { message_id: 'mid.old' } }]);
      await harness.turn('slow');
      expect(early.isDone()).toBe(false);
      const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
      expect(lane.wait_reason).toBe('gap');
      expect(lane.next_run_at!.getTime() - lane.last_sent_at!.getTime()).toBe(60_000);
      await laneSentSecondsAgo(61);
      await harness.turn('slow');
      expect(early.isDone()).toBe(true);
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.find((row) => row.public_id === old.public_id)?.status).toBe('sent');
    });

    it('never holds an urgent past comment (under 12 hours left) (B)', async () => {
      const other = await contactWith({ username: 'old.one' });
      await waitingOpening({
        contactId: other.id,
        minutesAgo: (7 * 24 - 6) * 60,
        commentId: '17900000000000009',
      });
      await laneSentSecondsAgo(10);
      const meta = metaSends([{ status: 200, body: { message_id: 'mid.urgent' } }]);
      await harness.turn('slow');
      expect(meta.isDone()).toBe(true);
    });

    /** A waiting opening private reply, and another person's fast DM due a second ago. */
    async function openingBesideDueFastMessage() {
      const contact = await contactWith();
      const opening = await waitingOpening({ contactId: contact.id });
      const tapper = await contactWith({ username: 'tapper' });
      const tapRun = await insertAutomationRun({
        organizationId: organization.id,
        automationId,
        contactId: tapper.id,
        trigger_type: 'comment',
        trigger_instagram_comment_id: '17900000000000077',
        trigger_instagram_media_id: '17800000000000001',
        trigger_occurred_at: new Date(Date.now() - MINUTE),
        status: 'running',
        current_step: 'messages',
        waiting_for: null,
        waiting_since_at: null,
      });
      const fast = await insertInstagramOutgoingMessage({
        run: tapRun,
        channelAccountId: account.channel_account_id,
        message_type: 'message',
        message_number: 1,
        lane: 'fast',
        channel: 'direct',
        is_counted_as_direct_message: true,
        status: 'waiting',
        reason: null,
        not_before: new Date(Date.now() - 1_000),
        trigger_occurred_at: new Date(Date.now() - MINUTE),
      });
      return { opening, fast };
    }

    it('sends nothing while a fast message is due, and goes on once it is not (A)', async () => {
      const { opening, fast } = await openingBesideDueFastMessage();
      const held = metaSends([{ status: 200, body: { message_id: 'mid.open' } }]);
      await harness.turn('slow');
      expect(held.isDone()).toBe(false);
      const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
      expect(lane.wait_reason).toBe('gap');
      // Due longer than the 2-minute window: it no longer holds the slow lane.
      await operatorQuery`
        UPDATE app.instagram_outgoing_messages SET not_before = now() - interval '3 minutes'
        WHERE public_id = ${fast.public_id}`;
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET next_run_at = now() - interval '1 second'
        WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
      await harness.turn('slow');
      expect(held.isDone()).toBe(true);
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.find((row) => row.public_id === opening.public_id)?.status).toBe('sent');
    });

    for (const { title, hold } of [
      {
        title: 'the fast lane is stopped',
        hold: () => operatorQuery`
          UPDATE app.instagram_send_lanes SET stop_reason = 'too_fast', stop_count = 1,
            stop_until = now() + interval '5 minutes'
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'fast'`,
      },
      {
        title: 'a paused automation holds the fast message',
        hold: async () => {
          const paused = await insertAutomation({
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            status: 'paused',
          });
          await operatorQuery`
            UPDATE app.instagram_outgoing_messages SET automation_id = ${paused.id}
            WHERE organization_id = ${organization.id} AND lane = 'fast'`;
        },
      },
    ]) {
      it(`gives no way while ${title}: the opening goes, the fast message waits (fix-automation-delivery-and-builder #23)`, async () => {
        const { opening, fast } = await openingBesideDueFastMessage();
        await hold();
        const meta = metaSends([{ status: 200, body: { message_id: 'mid.open' } }]);
        await harness.turn('slow');
        expect(meta.isDone()).toBe(true);
        const rows = await readInstagramOutgoingMessages(organization.id);
        const statusOf = (publicId: string): string | undefined =>
          rows.find((row) => row.public_id === publicId)?.status;
        expect(statusOf(opening.public_id)).toBe('sent');
        expect(statusOf(fast.public_id)).toBe('waiting');
      });
    }
  });

  it('holds a second opening private reply to her within 24 hours until they pass; a hand-sent DM does not reset it (AC-17.4, launch AC-7.19)', async () => {
    const openedAt = new Date(Date.now() - 2 * HOUR);
    const contact = await contactWith({
      last_opening_message_at: openedAt,
      // Her owner wrote to her by hand since: the echo moves `last_message_sent_at`, never the rule.
      last_message_sent_at: new Date(Date.now() - 10 * MINUTE),
    });
    const message = await waitingOpening({ contactId: contact.id });
    const meta = metaSends([{ status: 200, body: { message_id: 'mid.never' } }]);
    await harness.turn('slow');
    expect(meta.isDone()).toBe(false);
    const [held] = await readInstagramOutgoingMessages(organization.id);
    expect(held).toMatchObject({ public_id: message.public_id, status: 'waiting' });
    expect(held!.not_before!.getTime()).toBe(openedAt.getTime() + 24 * HOUR);
    // The lane sleeps until her 24 hours pass.
    const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    expect(lane.next_run_at!.getTime()).toBe(openedAt.getTime() + 24 * HOUR);
    expect(lane.wait_reason).toBe('not_before');
  });

  it('an automation with no hello: her first private reply (a "message" step) sent sets her opening time, so her other comment\'s private reply waits 24 hours (fix-private-reply-person-gap AC-1, TS-24)', async () => {
    const noHelloSteps = {
      messages: [{ kind: 'text' as const, text: 'Here it is, {name}', wait_minutes: 0 }],
    };
    await operatorQuery`
      UPDATE app.automations SET steps = ${JSON.stringify(noHelloSteps)}::jsonb
       WHERE id = ${automationId}`;
    // Her next comment's run: a second no-hello automation on the post (one open run per person
    // and automation; in TS-24 her third comment's run replaced the second's, P35).
    const otherAutomation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: noHelloSteps,
    });
    harness = harnessWithOpeningTimes();
    const contact = await contactWith();
    const first = await waitingOpening({
      contactId: contact.id,
      messageType: 'message',
      minutesAgo: 2,
    });
    const second = await waitingOpening({
      contactId: contact.id,
      messageType: 'message',
      commentId: '17900000000000002',
      runAutomationId: otherAutomation.id,
    });
    const bodies: Array<{ recipient: unknown }> = [];
    metaSends([{ status: 200, body: { message_id: 'mid.first' } }], bodies);
    await harness.turn('slow');
    // The newer comment goes first (the 4 : 1 mix, plan §28.2).
    expect(bodies[0]?.recipient).toEqual({ comment_id: '17900000000000002' });
    const openedAt = (await readContactRow(contact.id))?.last_opening_message_at;
    expect(openedAt).toBeInstanceOf(Date);

    // The next box is due: her second private reply is held, never sent 31 s later.
    await operatorQuery`
      UPDATE app.instagram_send_lanes
         SET box_start = now() - interval '1 minute', last_sent_at = now() - interval '1 minute',
             next_run_at = now() - interval '1 second'
       WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    const again = metaSends([{ status: 200, body: { message_id: 'mid.second' } }]);
    await harness.turn('slow');
    expect(again.isDone()).toBe(false);
    const byId = new Map(
      (await readInstagramOutgoingMessages(organization.id)).map((row) => [row.public_id, row]),
    );
    expect(byId.get(second.public_id)?.status).toBe('sent');
    expect(byId.get(first.public_id)).toMatchObject({ status: 'waiting' });
    expect(byId.get(first.public_id)?.not_before?.getTime()).toBe(
      (openedAt as Date).getTime() + 24 * HOUR,
    );
  });

  it('an opening DM kept through a pause never goes within 24 hours of a newer one: after go-live it waits them out (fix-automation-delivery-and-builder #15)', async () => {
    harness = harnessWithOpeningTimes();
    const paused = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'paused',
    });
    const contact = await contactWith();
    const kept = await waitingOpening({
      contactId: contact.id,
      runAutomationId: paused.id,
      commentId: '17900000000000002',
    });
    const newer = await waitingOpening({ contactId: contact.id });
    const statusOf = async (publicId: string) =>
      (await readInstagramOutgoingMessages(organization.id)).find(
        (row) => row.public_id === publicId,
      );
    metaSends([{ status: 200, body: { message_id: 'mid.newer' } }]);
    await harness.turn('slow');
    expect((await statusOf(newer.public_id))?.status).toBe('sent');
    const openedAt = (await readContactRow(contact.id))?.last_opening_message_at as Date;

    await operatorQuery`UPDATE app.automations SET status = 'live' WHERE id = ${paused.id}`;
    await operatorQuery`
      UPDATE app.instagram_send_lanes
         SET box_start = now() - interval '1 minute', last_sent_at = now() - interval '1 minute',
             next_run_at = now() - interval '1 second'
       WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    const again = metaSends([{ status: 200, body: { message_id: 'mid.kept' } }]);
    await harness.turn('slow');
    expect(again.isDone()).toBe(false);
    const held = await statusOf(kept.public_id);
    expect(held?.status).toBe('waiting');
    expect(held?.not_before?.getTime()).toBe(openedAt.getTime() + 24 * HOUR);
  });

  it("a new person's DM saved while the lane sleeps on her held opening DM wakes it: his goes at once, hers still waits its 24 hours (fix-slow-lane-held-wake AC-1, AC-2)", async () => {
    const openedAt = new Date(Date.now() - 2 * HOUR);
    const heldContact = await contactWith({ last_opening_message_at: openedAt });
    const heldMessage = await waitingOpening({ contactId: heldContact.id });
    await harness.turn('slow');
    const asleep = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    expect(asleep.wait_reason).toBe('not_before');

    // A new person comments while the lane sleeps; the save's after-commit wake runs.
    const newContact = await contactWith({ username: 'new.one' });
    const newMessage = await waitingOpening({
      contactId: newContact.id,
      commentId: '17900000000000002',
    });
    const laneTickets: Array<{ turnNumber: number; delayMilliseconds: number | undefined }> = [];
    await new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    ).markIdleLaneDue({
      scope: scope(),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      channelAccountPublicId: account.public_id,
      lane: 'slow',
      dueAt: new Date(),
      enqueueLaneTurn: async ({ turnNumber, delayMilliseconds }) => {
        laneTickets.push({ turnNumber, delayMilliseconds });
      },
    });
    expect(laneTickets).toEqual([{ turnNumber: asleep.turn_number + 1, delayMilliseconds: 0 }]);
    const woken = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    expect(Math.abs(woken.next_run_at!.getTime() - Date.now())).toBeLessThan(5_000);
    expect(woken.wait_reason).toBeNull();

    // The woken turn sends his DM and books the next box; hers still waits its 24 hours (the turn
    // after it sleeps on her time again, as the case above shows).
    const bodies: Array<{ recipient: unknown }> = [];
    const meta = metaSends([{ status: 200, body: { message_id: 'mid.new' } }], bodies);
    await harness.turn('slow');
    expect(meta.isDone()).toBe(true);
    expect(bodies[0]?.recipient).toEqual({ comment_id: '17900000000000002' });
    const byId = new Map(
      (await readInstagramOutgoingMessages(organization.id)).map((row) => [row.public_id, row]),
    );
    expect(byId.get(newMessage.public_id)?.status).toBe('sent');
    expect(byId.get(heldMessage.public_id)?.status).toBe('waiting');
    expect(byId.get(heldMessage.public_id)?.not_before?.getTime()).toBe(
      openedAt.getTime() + 24 * HOUR,
    );
  });

  it('checks each pick again: a comment past 7 days − 30 minutes expires, an opted-out person is skipped, the engine told (plan §28.1 step 7)', async () => {
    const stale = await contactWith();
    const optedOut = await contactWith({ username: 'gone', opted_out_at: new Date() });
    await waitingOpening({ contactId: stale.id, minutesAgo: 7 * 24 * 60 });
    await waitingOpening({ contactId: optedOut.id, commentId: '17900000000000003' });
    const meta = metaSends([{ status: 200, body: { message_id: 'mid.never' } }]);
    await harness.turn('slow');
    expect(meta.isDone()).toBe(false);
    const rows = await readInstagramOutgoingMessages(organization.id);
    expect(rows.map((row) => [row.status, row.reason])).toEqual([
      ['expired', 'expired'],
      ['skipped', 'opted_out'],
    ]);
    expect(harness.recorded.map((input) => [input.result, input.reason])).toEqual(
      expect.arrayContaining([
        ['skipped', 'expired'],
        ['skipped', 'opted_out'],
      ]),
    );
  });

  it('moves the opening to the fast lane as a DM when her window opened meanwhile, outside the slow lane (AC-17.3)', async () => {
    const contact = await contactWith({ last_direct_message_received_at: new Date() });
    const message = await waitingOpening({ contactId: contact.id });
    const meta = metaSends([{ status: 200, body: { message_id: 'mid.never' } }]);
    await harness.turn('slow');
    expect(meta.isDone()).toBe(false);
    const [moved] = await readInstagramOutgoingMessages(organization.id);
    expect(moved).toMatchObject({ lane: 'fast', channel: 'direct', status: 'waiting' });
    expect(fastTickets).toEqual([
      expect.objectContaining({ instagramMessagePublicId: message.public_id, tries: 0 }),
    ]);
  });

  it('sends the email question once as plain text, the default text when the wording is empty (P133, fix F2 AF-4)', async () => {
    const contact = await contactWith();
    await waitingOpening({ contactId: contact.id, messageType: 'email_question' });
    const bodies: Array<{ message: unknown }> = [];
    const meta = metaSends([{ status: 200, body: { message_id: 'mid.plain' } }], bodies);
    await harness.turn('slow');
    expect(meta.isDone()).toBe(true);
    expect(bodies.map((body) => body.message)).toEqual([
      { text: 't:common:automationMessages.emailQuestion' },
    ]);
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('sent');
  });

  it('reads the comment once before a deleted_comment: gone → skipped, still there → bad text (plan §33.7)', async () => {
    const contact = await contactWith();
    const other = await contactWith({ username: 'second' });
    await waitingOpening({ contactId: contact.id, commentId: '17900000000000004' });
    metaSends([{ status: 400, body: { error: { code: 100, error_subcode: 33, message: 'x' } } }]);
    nock(META_GRAPH_BASE_URL)
      .get('/v27.0/17900000000000004')
      .query(true)
      .reply(400, { error: { code: 100, error_subcode: 33, message: 'gone' } });
    await harness.turn('slow');
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'skipped',
      reason: 'deleted_comment',
    });
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET next_run_at = now(), last_sent_at = NULL
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    await waitingOpening({ contactId: other.id, commentId: '17900000000000005' });
    metaSends([{ status: 400, body: { error: { code: 100, error_subcode: 33, message: 'x' } } }]);
    nock(META_GRAPH_BASE_URL)
      .get('/v27.0/17900000000000005')
      .query(true)
      .reply(200, { id: '17900000000000005', hidden: false });
    await harness.turn('slow');
    expect((await readInstagramOutgoingMessages(organization.id))[1]).toMatchObject({
      status: 'failed',
      reason: 'bad_text',
    });
  });

  it('tests a stopped lane up to 3 turns when the answer is about that person, then waits the stop time again (plan §33.4)', async () => {
    for (let index = 0; index < 4; index += 1) {
      const contact = await contactWith({ username: `person${index}` });
      await waitingOpening({ contactId: contact.id, commentId: `1790000000000010${index}` });
    }
    await operatorQuery`
      UPDATE app.instagram_send_lanes
      SET state = 'stopped', stop_reason = 'too_fast', stop_count = 1,
          stop_until = now() - interval '1 minute', next_run_at = NULL
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    const stopUntilOf = async () =>
      (await readLaneRow({ organizationId: organization.id, account, lane: 'slow' })).stop_until!;
    for (let testTurn = 1; testTurn <= 3; testTurn += 1) {
      metaSends([{ status: 400, body: { error: { code: 551, message: 'person' } } }]);
      await harness.turn('slow');
      // The next test ticket comes at the stop's end, past the 1.5 s gap.
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET last_sent_at = NULL
        WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
      const stopUntil = await stopUntilOf();
      if (testTurn < 3) expect(stopUntil.getTime()).toBeLessThan(Date.now());
      else expect(stopUntil.getTime()).toBeGreaterThan(Date.now() + 10 * MINUTE);
    }
    const statuses = (await readInstagramOutgoingMessages(organization.id)).map(
      (row) => row.status,
    );
    expect(statuses.filter((status) => status === 'skipped')).toHaveLength(3);
    expect(statuses.filter((status) => status === 'waiting')).toHaveLength(1);
  });

  it('lists today\'s "chat closed" skips per automation for route 63 (SN14)', async () => {
    const contact = await contactWith();
    const message = await waitingOpening({ contactId: contact.id });
    await operatorQuery`
      UPDATE app.instagram_outgoing_messages SET status = 'skipped', reason = 'window_closed', updated_at = now()
      WHERE public_id = ${message.public_id}`;
    const lines = await harness.messageService.listWindowClosedByAutomation({
      scope: scope(),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    expect(lines).toEqual([{ automation_id: expect.stringMatching(/^aut_/), count: 1 }]);
  });

  it('settles the claimed message when an organization delete stops the lanes mid-turn, and picks nothing after (R6 × R61, CA8)', async () => {
    const first = await contactWith();
    const second = await contactWith({ username: 'second.one' });
    const openings = [
      await waitingOpening({ contactId: first.id, minutesAgo: 2 }),
      await waitingOpening({ contactId: second.id, commentId: '17900000000000002', minutesAgo: 1 }),
    ];
    const laneService = new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    );
    const composed: string[] = [];
    harness.beforeCompose.value = async (message) => {
      composed.push(message.public_id);
      // The organization delete's Instagram erase commits its lane stop while this turn holds a claim.
      await laneService.stopLanes({
        scope: scope(),
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
    };
    const meta = metaSends([
      { status: 200, body: { message_id: 'mid.claimed' } },
      { status: 200, body: { message_id: 'mid.never' } },
    ]);

    await harness.turn('slow');
    harness.beforeCompose.value = null;

    const byId = new Map(
      (await readInstagramOutgoingMessages(organization.id)).map((row) => [row.public_id, row]),
    );
    // One message claimed and composed in the turn; it settles, the other stays waiting.
    expect(composed).toHaveLength(1);
    const left = openings.find((opening) => opening.public_id !== composed[0])!;
    expect(byId.get(composed[0]!)).toMatchObject({ status: 'sent' });
    expect(byId.get(left.public_id)).toMatchObject({ status: 'waiting' });
    const lane = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
    expect(lane).toMatchObject({ state: 'stopped', working_turn: null, next_run_at: null });
    expect(lane.sending_count).toBe(0);
    expect(harness.enqueued).toEqual([]);

    // A late ticket of the stopped lane claims no turn: nothing else is picked or sent.
    await harness.turn('slow');
    expect(
      (await readInstagramOutgoingMessages(organization.id)).find(
        (row) => row.public_id === left.public_id,
      ),
    ).toMatchObject({ status: 'waiting' });
    expect(meta.pendingMocks()).toHaveLength(1);
  });

  /**
   * Quiet hours (feat-launch-ui-api-gaps D10, 7-D6–7-D8, A-8): with the account's switch on and the
   * organization's clock between 22:00 and 08:00, the slow lane sends only a private reply whose
   * limit would end before 08:00; the others wait, the lane sleeping until 08:00 with
   * `quiet_hours`, and go at 08:00. The organization's clock is set through its time zone: a
   * fixed-offset zone puts the real "now" at the local hour wanted.
   */
  describe('quiet hours (feat-launch-ui-api-gaps D10, A-8)', () => {
    const DAY = 24 * HOUR;

    /** A fixed-offset zone whose local hour is `hour` now (`Etc/GMT` signs are inverted). */
    function zoneWhereHourIs(hour: number): { timezone: string; offsetHours: number } {
      let offsetHours = (hour - new Date().getUTCHours() + 24) % 24;
      if (offsetHours > 14) offsetHours -= 24;
      const timezone =
        offsetHours === 0
          ? 'Etc/GMT'
          : offsetHours > 0
            ? `Etc/GMT-${offsetHours}`
            : `Etc/GMT+${-offsetHours}`;
      return { timezone, offsetHours };
    }

    /** Puts the organization's clock at `hour` local time; answers its next local 08:00. */
    async function organizationClockAt(hour: number): Promise<Date> {
      const { timezone, offsetHours } = zoneWhereHourIs(hour);
      await operatorQuery`
        UPDATE tenancy.organizations SET timezone = ${timezone} WHERE id = ${organization.id}`;
      const localNow = Date.now() + offsetHours * HOUR;
      const localDayStart = Math.floor(localNow / DAY) * DAY;
      const isBeforeEight = localNow - localDayStart < 8 * HOUR;
      return new Date(localDayStart + (isBeforeEight ? 0 : DAY) + 8 * HOUR - offsetHours * HOUR);
    }

    async function setQuietHours(isEnabled: boolean): Promise<void> {
      await operatorQuery`
        INSERT INTO app.instagram_account_settings (organization_id, channel_account_id,
          is_quiet_hours_enabled)
        VALUES (${organization.id}, ${account.channel_account_id}, ${isEnabled})
        ON CONFLICT (organization_id, channel_account_id)
        DO UPDATE SET is_quiet_hours_enabled = EXCLUDED.is_quiet_hours_enabled`;
    }

    it('holds an opening message due at 23:00 organization time and sends it at 08:00 (A-8)', async () => {
      await setQuietHours(true);
      const windowEnd = await organizationClockAt(23);
      const contact = await contactWith();
      const message = await waitingOpening({ contactId: contact.id });
      const held = metaSends([{ status: 200, body: { message_id: 'mid.never' } }]);

      await harness.turn('slow');

      expect(held.isDone()).toBe(false);
      expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
        public_id: message.public_id,
        status: 'waiting',
      });
      const asleep = await readLaneRow({ organizationId: organization.id, account, lane: 'slow' });
      expect(asleep.wait_reason).toBe('quiet_hours');
      expect(asleep.next_run_at!.getTime()).toBe(windowEnd.getTime());
      nock.cleanAll();

      // 08:00 organization time: the lane's ticket comes and the held reply goes.
      await organizationClockAt(8);
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET next_run_at = now() - interval '1 second'
        WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
      const morning = metaSends([{ status: 200, body: { message_id: 'mid.morning' } }]);
      await harness.turn('slow');

      expect(morning.isDone()).toBe(true);
      expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
        public_id: message.public_id,
        status: 'sent',
      });
    });

    it('sends during quiet hours only the reply whose limit would end before 08:00 (7-Q8)', async () => {
      await setQuietHours(true);
      await organizationClockAt(23);
      const fresh = await contactWith();
      const nearlyExpired = await contactWith({ username: 'nearly.expired' });
      const freshMessage = await waitingOpening({ contactId: fresh.id });
      // Its 7-day limit (7 days − 30 minutes after the comment) ends in 2.5 hours — before 08:00.
      const expiring = await waitingOpening({
        contactId: nearlyExpired.id,
        minutesAgo: 7 * 24 * 60 - 3 * 60,
        commentId: '17900000000000007',
      });
      const bodies: Array<{ recipient: unknown }> = [];
      const meta = metaSends([{ status: 200, body: { message_id: 'mid.expiring' } }], bodies);

      await harness.turn('slow');

      expect(meta.isDone()).toBe(true);
      expect(bodies[0]?.recipient).toEqual({ comment_id: '17900000000000007' });
      const byId = new Map(
        (await readInstagramOutgoingMessages(organization.id)).map((row) => [row.public_id, row]),
      );
      expect(byId.get(expiring.public_id)?.status).toBe('sent');
      expect(byId.get(freshMessage.public_id)?.status).toBe('waiting');
    });

    it('goes idle inside the window when nothing waits — no quiet_hours sleep for an empty lane', async () => {
      await setQuietHours(true);
      await organizationClockAt(23);

      await harness.turn('slow');

      expect(
        await readLaneRow({ organizationId: organization.id, account, lane: 'slow' }),
      ).toMatchObject({ next_run_at: null, wait_reason: null });
    });

    it('sends as today with the switch off, inside the window (7-D1 default)', async () => {
      await setQuietHours(false);
      await organizationClockAt(23);
      const contact = await contactWith();
      await waitingOpening({ contactId: contact.id });
      const meta = metaSends([{ status: 200, body: { message_id: 'mid.open' } }]);

      await harness.turn('slow');

      expect(meta.isDone()).toBe(true);
      expect(
        (await readLaneRow({ organizationId: organization.id, account, lane: 'slow' })).wait_reason,
      ).not.toBe('quiet_hours');
    });
  });
});
