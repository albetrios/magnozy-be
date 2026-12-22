import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeWithHardeningFlags,
  setHardeningFlags,
} from '@/tests/helpers/hardening-flags.helper.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import type { enqueueInstagramSendLaneTurn } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';
import { instagramSendFastMessageJobId } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import {
  INSTAGRAM_SEND_CORE_SETTINGS,
  type InstagramSendLane,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type { InstagramOutgoingMessageChannel } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  type AutomationRunFixtureRow,
  insertAutomationRun,
  nextInstagramObjectId,
  readCommentLogRows,
  readOpenRunKeys,
  readRunRow,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
  readInstagramSendAttempts,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { automation_run_open_keys } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.schema.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import {
  getOperatorDatabase,
  operatorQuery,
  withOperatorTransaction,
} from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { entitlementServiceOf } from '@/domains/app/__tests__/factories/entitlement.factory.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Instagram's messages against the database (feat-instagram-dm-sending routes-final § 6.B — SNC13,
 * SNC14; AC-7.2–AC-7.9, AC-7.13): the run engine saving through the real `ChannelSendingPort`, the
 * lane rule (a private reply vs a DM — P133), every status move (claim, result save, cancel, skip,
 * lane move), an `unknown` never sent again by itself, the own-echo lookup, and the failed-message
 * summary and retry with each reason it cannot go. Every unit runs in the organization's own job
 * scope (`pnpm test:rls-role` safe).
 */

const HOUR = 60 * 60 * 1000;

describe('InstagramOutgoingMessageService (database)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let contact: ContactFixtureRow;
  let engine: AutomationRunService;
  let messages: InstagramOutgoingMessageService;
  /** The lanes' idle-lane wake the service calls after a slow / reply save (SN1); unset = not wired. */
  let markIdleLaneDue: InstagramSendLaneService['markIdleLaneDue'] | undefined;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'riya.k',
    });
    markIdleLaneDue = undefined;
    messages = new InstagramOutgoingMessageService({
      recordRunMessageResult: (input) => engine.recordMessageResult(input),
      recordBroadcastMessageResult: async () => undefined,
      markIdleLaneDue: async (input) => markIdleLaneDue?.(input),
    });
    const runAccount = (): AutomationRunChannelAccount => ({
      organizationId: organization.id,
      id: account.channel_account_id,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: true,
      is_once_per_person_per_post_enabled: true,
    });
    engine = new AutomationRunService({
      channelAccountService: {
        readAutomationRunAccount: async ({ channelAccountPublicId }) =>
          channelAccountPublicId === account.public_id ? runAccount() : null,
      },
      contactService: new ContactService(
        new ContactRepository(),
        {} as OrganizationService,
        [],
        async () => null,
      ),
      entitlementService: entitlementServiceOf({ features: null }),
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: messages },
      drawInteger: () => 0,
    });
  });

  async function commentOn(who: ContactFixtureRow, mediaId = '17900000000000001') {
    const commentId = nextInstagramObjectId();
    const fresh = await readContactRow(who.id);
    return engine.startCommentRun({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: fresh!,
      event: {
        eventKey: `comment:${commentId}`,
        eventId: commentId,
        occurredAt: new Date(),
        isLastAttempt: false,
      },
      kind: 'comment',
      commentId,
      mediaId,
      parentCommentId: null,
      text: 'guide please',
      commenterUsername: who.username ?? 'someone',
    });
  }

  async function liveCommentAutomation() {
    return insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      keywords: ['guide'],
      steps: {
        hello: {
          on: true,
          versions: [{ text: 'Hi!', buttons: [{ title: 'Go', action: 'next' }] }],
        },
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
      },
    });
  }

  function keyOf(row: { public_id: string; automation_run_started_at: Date }) {
    return {
      organizationId: organization.id,
      publicId: row.public_id,
      automationRunStartedAt: row.automation_run_started_at,
    };
  }

  /**
   * A comment's first DM held by the slow lane (fix-instagram-flow-tests S-SEND-19, S-SEND-38,
   * S-SEND-45): the save answers `isHeldByLane`, so the engine saves the public reply at once in the
   * reply lane; a lane that takes the DM now keeps the reply until the DM is `sent` (S-STEP-17).
   */
  describe('a private reply the slow lane holds (fix-instagram-flow-tests S-SEND-19, S-SEND-38, S-SEND-45)', () => {
    async function commentAutomationWithPublicReply() {
      await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!'],
        steps: {
          hello: {
            on: true,
            versions: [{ text: 'Hi!', buttons: [{ title: 'Go', action: 'next' }] }],
          },
          messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
        },
      });
    }

    async function rowsOf(contactId: number) {
      return (await readInstagramOutgoingMessages(organization.id))
        .filter((row) => row.contact_id === contactId)
        .map((row) => [row.message_type, row.lane, row.status]);
    }

    it('a free lane: only the private reply waits — no public reply before it is `sent`', async () => {
      await commentAutomationWithPublicReply();
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      await commentOn(contact);
      expect(await rowsOf(contact.id)).toEqual([['opening_message', 'slow', 'waiting']]);
    });

    it('a stopped slow lane (`too_fast`): the public reply waits in the reply lane at once', async () => {
      await commentAutomationWithPublicReply();
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET state = 'stopped', stop_reason = 'too_fast',
          stop_until = now() + interval '15 minutes', stop_count = 1
        WHERE organization_id = ${organization.id} AND lane = 'slow'`;
      await commentOn(contact);
      expect(await rowsOf(contact.id)).toEqual([
        ['opening_message', 'slow', 'waiting'],
        ['public_reply', 'reply', 'waiting'],
      ]);
    });

    it('the slow lane asleep on its box (next turn in 30 s): the public reply waits at once', async () => {
      await commentAutomationWithPublicReply();
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET state = 'sleeping',
          next_run_at = now() + interval '30 seconds', last_sent_at = now() - interval '5 seconds'
        WHERE organization_id = ${organization.id} AND lane = 'slow'`;
      await commentOn(contact);
      expect(await rowsOf(contact.id)).toEqual([
        ['opening_message', 'slow', 'waiting'],
        ['public_reply', 'reply', 'waiting'],
      ]);
    });

    it('the slow lane due within its 1.5 s gap: the DM goes at its turn — no public reply before it', async () => {
      await commentAutomationWithPublicReply();
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET state = 'sleeping',
          next_run_at = now() + interval '1 second'
        WHERE organization_id = ${organization.id} AND lane = 'slow'`;
      await commentOn(contact);
      expect(await rowsOf(contact.id)).toEqual([['opening_message', 'slow', 'waiting']]);
    });

    it("another person's private reply already due ahead: the second comment's public reply waits at once", async () => {
      await commentAutomationWithPublicReply();
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      const second = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'second.one',
      });
      await commentOn(contact);
      await commentOn(second);
      expect(await rowsOf(contact.id)).toEqual([['opening_message', 'slow', 'waiting']]);
      expect(await rowsOf(second.id)).toEqual([
        ['opening_message', 'slow', 'waiting'],
        ['public_reply', 'reply', 'waiting'],
      ]);
    });

    it('quiet hours (23:00 in the organization): the public reply waits at once', async () => {
      await commentAutomationWithPublicReply();
      const offsetHours = ((((23 - new Date().getUTCHours() + 24) % 24) + 12) % 24) - 12;
      const timezone =
        offsetHours === 0
          ? 'Etc/GMT'
          : offsetHours > 0
            ? `Etc/GMT-${offsetHours}`
            : `Etc/GMT+${-offsetHours}`;
      await operatorQuery`
        UPDATE tenancy.organizations SET timezone = ${timezone} WHERE id = ${organization.id}`;
      await operatorQuery`
        INSERT INTO app.instagram_account_settings (organization_id, channel_account_id,
          is_quiet_hours_enabled)
        VALUES (${organization.id}, ${account.channel_account_id}, true)
        ON CONFLICT (organization_id, channel_account_id)
        DO UPDATE SET is_quiet_hours_enabled = EXCLUDED.is_quiet_hours_enabled`;
      await commentOn(contact);
      expect(await rowsOf(contact.id)).toEqual([
        ['opening_message', 'slow', 'waiting'],
        ['public_reply', 'reply', 'waiting'],
      ]);
    });
  });

  /**
   * fix-automation-delivery-and-builder #21 (D10): a start that meets her open run asks whether the
   * run still has a message to come. Nothing left → that run ends `cancelled_by_owner` and the start
   * goes on; one waiting, being sent or unclear → the run is healthy and holds the start as before.
   */
  describe('a start that meets an open run with nothing left to send (#21, D10)', () => {
    /** A story-reply automation (its starts never replace) and her run held at list message 2. */
    async function runHeldAtSecondMessage(run: Partial<AutomationRunFixtureRow> = {}) {
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        trigger_type: 'story_reply',
        keywords: [],
        steps: {
          messages: [
            { kind: 'text', wait_minutes: 0, text: 'One' },
            { kind: 'text', wait_minutes: 0, text: 'Two' },
          ],
        },
      });
      const held = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
        status: 'running',
        current_step: 'messages',
        last_message_number: 1,
        waiting_for: null,
        waiting_since_at: null,
        ...run,
      });
      return { automation, held };
    }

    function message(
      run: AutomationRunFixtureRow,
      columns: Partial<Parameters<typeof insertInstagramOutgoingMessage>[0]>,
    ) {
      return insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: 2,
        ...columns,
      });
    }

    async function storyReply(storyId = nextInstagramObjectId()) {
      await operatorQuery`
        UPDATE app.contact_activities SET last_direct_message_received_at = now()
        WHERE organization_id = ${organization.id} AND contact_id = ${contact.id}`;
      const eventId = `m_${nextInstagramObjectId()}`;
      return engine.handleDirectMessage({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: (await readContactRow(contact.id))!,
        event: {
          eventKey: `message:${eventId}`,
          eventId,
          occurredAt: new Date(),
          isLastAttempt: false,
        },
        kind: 'story_reply',
        text: 'love it',
        quickReplyPayload: null,
        attachmentEmail: null,
        storyId,
      });
    }

    it('ends the stuck run `cancelled_by_owner` with its leftover messages, and the start goes on', async () => {
      const { held } = await runHeldAtSecondMessage();
      await message(held, { status: 'cancelled', reason: 'cancelled_by_owner' });
      // An earlier message's unclear result was answered long ago: it no longer holds the run.
      await message(held, { message_number: 1, status: 'unknown', reason: null });
      await message(held, {
        message_type: 'nudge',
        message_number: null,
        status: 'waiting',
        reason: null,
      });

      expect((await storyReply()).outcome).toBe('run_started');

      const [old, started] = await readRunRows(organization.id);
      expect(old).toMatchObject({
        id: held.id,
        status: 'cancelled',
        cancel_reason: 'cancelled_by_owner',
      });
      expect(started).toMatchObject({ status: 'running' });
      expect(await readOpenRunKeys(organization.id)).toEqual([
        `${held.automation_id}:${contact.id}:${started!.id}`,
      ]);
      const leftover = (await readInstagramOutgoingMessages(organization.id)).filter(
        (row) => row.automation_run_id === held.id && row.status === 'waiting',
      );
      expect(leftover).toEqual([]);
    });

    it.each([
      ['waiting for its time', { status: 'waiting', not_before: new Date(Date.now() + 6 * HOUR) }],
      ['being sent', { status: 'sending', sending_at: new Date() }],
      ['unclear', { status: 'unknown' }],
    ] as const)(
      'a run whose message is %s is healthy: the start is held',
      async (_label, state) => {
        const { held } = await runHeldAtSecondMessage();
        await message(held, { reason: null, ...state });
        expect(await storyReply()).toMatchObject({
          outcome: 'ignored',
          ignoredReason: 'run_in_progress',
        });
        expect((await readRunRow(held.id))?.status).toBe('running');
        expect(await readRunRows(organization.id)).toHaveLength(1);
      },
    );

    it('a run waiting for her answer has no message to come and is never ended by it', async () => {
      const { held } = await runHeldAtSecondMessage({
        status: 'waiting',
        waiting_for: 'email',
        waiting_since_at: new Date(),
        current_step: 'email_collect',
      });
      await storyReply();
      expect((await readRunRow(held.id))?.cancel_reason).not.toBe('cancelled_by_owner');
    });

    it('two starts at once on a stuck run leave one new run and one key', async () => {
      const { held } = await runHeldAtSecondMessage();
      const results = await Promise.all([storyReply(), storyReply()]);
      expect(results.map((result) => result.outcome).sort()).toEqual(['ignored', 'run_started']);
      const runs = await readRunRows(organization.id);
      expect(runs.map((run) => [run.id === held.id, run.status])).toEqual([
        [true, 'cancelled'],
        [false, 'running'],
      ]);
      expect(await readOpenRunKeys(organization.id)).toHaveLength(1);
    });

    it('a comment on another post frees the stuck run first, it does not replace it', async () => {
      const automation = await liveCommentAutomation();
      const stuck = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
        status: 'running',
        current_step: 'comment_reply',
        waiting_for: null,
        waiting_since_at: null,
        trigger_type: 'comment',
        trigger_instagram_comment_id: nextInstagramObjectId(),
        trigger_instagram_media_id: '17900000000000009',
        once_key: '17900000000000009',
      });
      await commentOn(contact);
      expect(await readRunRow(stuck.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'cancelled_by_owner',
      });
      expect((await readCommentLogRows(organization.id)).map((log) => log.overall_status)).toEqual([
        'started',
      ]);
    });
  });

  /**
   * fix-automation-delivery-and-builder #15 (D11, D12): her comment on another post replaces her open
   * run only when the new opening DM can go now. Held behind the 24-hour person rule it could not,
   * and the replaced run's button — the one she has — would be dead for a day.
   */
  describe('her comment on another post while her first run is open (#15, D11, D12)', () => {
    const OTHER_POST = '17900000000000002';

    /** Her first comment's run with its public reply on, and its opening DM as sent `openedHoursAgo`. */
    async function firstRun({
      openedHoursAgo,
      steps,
    }: {
      /** `null` — still waiting in the slow lane; `sending` — claimed, no result yet. */
      openedHoursAgo: number | null | 'sending';
      steps?: Parameters<typeof insertAutomation>[0]['steps'];
    }) {
      await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!'],
        steps: steps ?? {
          hello: {
            on: true,
            versions: [{ text: 'Hi!', buttons: [{ title: 'Go', action: 'next' }] }],
          },
          messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
        },
      });
      expect((await commentOn(contact)).outcome).toBe('run_started');
      const [opening] = await readInstagramOutgoingMessages(organization.id);
      if (openedHoursAgo !== null) {
        const claimed = await messages.claimMessage({
          scope: scope(),
          key: keyOf(opening!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        });
        if (openedHoursAgo !== 'sending') {
          await messages.saveSendResult({
            scope: scope(),
            key: keyOf(opening!),
            attempt: { organizationId: organization.id, ...claimed!.attempt },
            status: 'sent',
            reason: null,
            instagramMessageId: `mid-${opening!.public_id}`,
            errorCode: null,
            errorSubcode: null,
            resultGroup: 'sent',
            httpStatus: 200,
            durationMilliseconds: 100,
          });
          await operatorQuery`
            UPDATE app.contact_activities
               SET last_opening_message_at = now() - make_interval(hours => ${openedHoursAgo})
             WHERE organization_id = ${organization.id} AND contact_id = ${contact.id}`;
        }
      }
      const [run] = await readRunRows(organization.id);
      return run!;
    }

    async function expectFirstRunKept(first: AutomationRunFixtureRow) {
      expect(await readRunRows(organization.id)).toHaveLength(1);
      expect(await readRunRow(first.id)).toMatchObject({
        status: first.status,
        waiting_for: first.waiting_for,
        cancel_reason: null,
      });
      expect(await readOpenRunKeys(organization.id)).toEqual([
        `${first.automation_id}:${contact.id}:${first.id}`,
      ]);
      // As any held comment: logged with its reason, with no run and no public reply of its own.
      const [, second] = await readCommentLogRows(organization.id);
      expect(second).toMatchObject({
        instagram_media_id: OTHER_POST,
        ignored_reason: 'run_in_progress',
        automation_run_id: null,
        public_reply_status: 'off',
      });
      const replies = (await readInstagramOutgoingMessages(organization.id)).filter(
        (row) => row.message_type === 'public_reply' && row.automation_run_id !== first.id,
      );
      expect(replies).toEqual([]);
    }

    it('her opening DM went 2 hours ago: the second comment is held, and her tap on the first button still works', async () => {
      const first = await firstRun({ openedHoursAgo: 2 });
      expect(first).toMatchObject({ status: 'waiting', waiting_for: 'opening_message_button' });

      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');

      await expectFirstRunKept(first);
      await operatorQuery`
        UPDATE app.contact_activities SET last_direct_message_received_at = now()
        WHERE organization_id = ${organization.id} AND contact_id = ${contact.id}`;
      const [automation] = await operatorQuery<Array<{ public_id: string }>>`
        SELECT public_id FROM app.automations WHERE id = ${first.automation_id}`;
      const tapId = nextInstagramObjectId();
      const tap = await engine.handleButtonClick({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: (await readContactRow(contact.id))!,
        event: {
          eventKey: `postback:${tapId}`,
          eventId: tapId,
          occurredAt: new Date(),
          isLastAttempt: false,
        },
        kind: 'postback',
        automationPublicId: automation!.public_id,
        runPublicId: first.public_id,
      });
      expect(tap.outcome).toBe('run_continued');
      expect(await readRunRow(first.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
      });
    });

    it('her opening DM is being sent right now: held too — its result starts the 24 hours', async () => {
      const first = await firstRun({ openedHoursAgo: 'sending' });
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
      await expectFirstRunKept(first);
    });

    it('a first DM that is no hello is an opening too: held while it is being sent', async () => {
      const first = await firstRun({
        openedHoursAgo: 'sending',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }] },
      });
      expect(first).toMatchObject({ status: 'running', current_step: 'messages' });
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
      await expectFirstRunKept(first);
    });

    it.each([
      ['no opening DM went yet (the first one still waits)', null],
      ['her opening DM went 25 hours ago', 25],
    ] as const)('%s: replaced as before', async (_label, openedHoursAgo) => {
      const first = await firstRun({ openedHoursAgo });
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_replaced');
      expect(await readRunRow(first.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'replaced',
      });
    });

    /** Another automation's opening DM to her, `waiting` in the slow lane unless told otherwise. */
    async function otherOpening({
      automation = {},
      message = {},
    }: {
      automation?: Partial<Parameters<typeof insertAutomation>[0]>;
      message?: Partial<Parameters<typeof insertInstagramOutgoingMessage>[0]>;
    } = {}) {
      const other = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['price'],
        ...automation,
      });
      const otherRun = await insertAutomationRun({
        organizationId: organization.id,
        automationId: other.id,
        contactId: contact.id,
        status: 'running',
        current_step: 'keyword_match',
        waiting_for: null,
        waiting_since_at: null,
      });
      return insertInstagramOutgoingMessage({
        run: otherRun,
        channelAccountId: account.channel_account_id,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        reason: null,
        ...message,
      });
    }

    it("another automation's opening DM still waits for her: held, for that one goes first and starts the 24 hours", async () => {
      const first = await firstRun({ openedHoursAgo: 25 });
      const waiting = await otherOpening();
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
      expect((await readCommentLogRows(organization.id)).at(-1)).toMatchObject({
        ignored_reason: 'run_in_progress',
      });
      expect(await readRunRow(first.id)).toMatchObject({ status: 'waiting', cancel_reason: null });

      // It ended without going: nothing holds her new opening DM any more.
      await operatorQuery`
        UPDATE app.instagram_outgoing_messages
           SET status = 'cancelled', reason = 'cancelled_by_owner' WHERE id = ${waiting.id}`;
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_replaced');
    });

    const stoppedBySystem = {
      status: 'live',
      stopped_reason: 'bad_text',
      stopped_at: new Date(),
    } as const;
    const inFastLane = { lane: 'fast', channel: 'private_reply' } as const;
    const madeBeforeCancel = { cancelled_before_at: new Date(Date.now() + HOUR) };

    it.each([
      ['paused with keep', { automation: { status: 'paused' } }],
      ['stopped by the system', { automation: stoppedBySystem }],
      ['deleted', { automation: { deleted_at: new Date() } }],
      ['cut off by a pause with cancel', { automation: madeBeforeCancel }],
      ['paused, in the fast lane', { automation: { status: 'paused' }, message: inFastLane }],
      [
        'cut off by a pause with cancel, in the fast lane',
        { automation: madeBeforeCancel, message: inFastLane },
      ],
    ] as const)(
      "another automation's waiting opening its lane does not send holds nobody: %s",
      async (_label, other) => {
        const first = await firstRun({ openedHoursAgo: 25 });
        await otherOpening(other);
        expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_replaced');
        expect((await readRunRow(first.id))?.cancel_reason).toBe('replaced');
      },
    );

    /** A person takes her conversation; answers the release. */
    async function takeConversation() {
      const conversation = await insertInstagramConversation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        contactId: contact.id,
        taken_by: 'instagram_app',
        taken_at: new Date(),
      });
      return () => operatorQuery`
        UPDATE app.instagram_conversations SET taken_by = NULL, taken_at = NULL
        WHERE id = ${conversation.id}`;
    }

    it.each([
      ['her chat window closed (the slow lane)', false],
      ['her chat window open (the fast lane)', true],
    ] as const)(
      'a person has taken her conversation, %s: the first run stays until the release, then she is answered as before',
      async (_label, isWindowOpen) => {
        const first = await firstRun({ openedHoursAgo: 25 });
        if (isWindowOpen) {
          await operatorQuery`
            UPDATE app.contact_activities SET last_direct_message_received_at = now()
            WHERE organization_id = ${organization.id} AND contact_id = ${contact.id}`;
        }
        const release = await takeConversation();
        expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
        await expectFirstRunKept(first);

        await release();
        expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_replaced');
        expect((await readRunRow(first.id))?.cancel_reason).toBe('replaced');
      },
    );

    it('a taken conversation: a person with no open run starts as before', async () => {
      await takeConversation();
      await firstRun({ openedHoursAgo: null });
    });

    it('a taken conversation: a stuck run is still freed', async () => {
      const first = await firstRun({ openedHoursAgo: 25 });
      await operatorQuery`
        UPDATE app.automation_runs SET status = 'running', current_step = 'messages',
          waiting_for = NULL, waiting_since_at = NULL WHERE id = ${first.id}`;
      await takeConversation();
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_started');
      expect((await readRunRow(first.id))?.cancel_reason).toBe('cancelled_by_owner');
    });

    it.each([
      [
        'paused, but its opening is being sent',
        {
          automation: { status: 'paused' },
          message: { status: 'sending', sending_at: new Date() },
        },
      ],
      ['live, in the fast lane', { message: inFastLane }],
      // The fast lane's own rule: a stop by the system and a delete do not hold it.
      [
        'stopped by the system, in the fast lane',
        { automation: stoppedBySystem, message: inFastLane },
      ],
      [
        'deleted, in the fast lane',
        { automation: { deleted_at: new Date() }, message: inFastLane },
      ],
    ] as const)("another automation's opening still holds her: %s", async (_label, other) => {
      const first = await firstRun({ openedHoursAgo: 25 });
      await otherOpening(other);
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
      expect(await readRunRow(first.id)).toMatchObject({ status: 'waiting', cancel_reason: null });
    });

    it("a lane that locked the paused automation's opening just before the pause may still send it: held", async () => {
      await firstRun({ openedHoursAgo: 25 });
      const waiting = await otherOpening({ automation: { status: 'paused' } });
      await withOperatorTransaction(async (transaction) => {
        await transaction`
          SELECT id FROM app.instagram_outgoing_messages WHERE id = ${waiting.id} FOR UPDATE`;
        expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
      });
    });

    it('her chat is open: replaced as before, whatever went today', async () => {
      const first = await firstRun({ openedHoursAgo: 2 });
      await operatorQuery`
        UPDATE app.contact_activities SET last_direct_message_received_at = now()
        WHERE organization_id = ${organization.id} AND contact_id = ${contact.id}`;
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_replaced');
      expect((await readRunRow(first.id))?.cancel_reason).toBe('replaced');
    });

    it('a Live comment is answered in the fast lane, which has no 24-hour person rule: it can go now', async () => {
      const first = await firstRun({ openedHoursAgo: 2 });
      const canGoNow = (triggerType: string) =>
        withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            messages.canOpeningMessageGoNow({
              databaseHandle,
              organizationId: organization.id,
              contactId: contact.id,
              triggerType,
              answersEventId: nextInstagramObjectId(),
              replacedRunId: first.id,
            }),
        });
      expect(await canGoNow('live_comment')).toBe(true);
      expect(await canGoNow('comment')).toBe(false);
      // A person has taken her conversation: the claim refuses a Live private reply too.
      await takeConversation();
      expect(await canGoNow('live_comment')).toBe(false);
    });

    it('another comment on the same post stays `once_per_post`', async () => {
      await firstRun({ openedHoursAgo: 2 });
      await commentOn(contact);
      expect((await readCommentLogRows(organization.id)).map((log) => log.ignored_reason)).toEqual([
        null,
        'once_per_post',
      ]);
    });

    it('a first DM with no button finished its run: the second comment starts a new one', async () => {
      const first = await firstRun({
        openedHoursAgo: 2,
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }] },
      });
      expect(first.status).toBe('completed');
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_started');
    });

    it('a stuck run is freed first, even while a new opening DM would wait', async () => {
      const first = await firstRun({ openedHoursAgo: 2 });
      await operatorQuery`
        UPDATE app.automation_runs SET status = 'running', current_step = 'messages',
          waiting_for = NULL, waiting_since_at = NULL WHERE id = ${first.id}`;
      expect((await commentOn(contact, OTHER_POST)).outcome).toBe('run_started');
      expect((await readRunRow(first.id))?.cancel_reason).toBe('cancelled_by_owner');
    });

    it('two comments at once on other posts keep the one first run', async () => {
      const first = await firstRun({ openedHoursAgo: 2 });
      const results = await Promise.all([
        commentOn(contact, OTHER_POST),
        commentOn(contact, '17900000000000003'),
      ]);
      expect(results.map((result) => result.outcome)).toEqual(['comment_logged', 'comment_logged']);
      expect(await readRunRows(organization.id)).toHaveLength(1);
      expect((await readRunRow(first.id))?.status).toBe('waiting');
    });

    it('the lane is taking her first DM (its row locked): held, never waited on', async () => {
      const first = await firstRun({ openedHoursAgo: null });
      const [opening] = await readInstagramOutgoingMessages(organization.id);
      await withOperatorTransaction(async (transaction) => {
        await transaction`
          SELECT id FROM app.instagram_outgoing_messages WHERE id = ${opening!.id} FOR UPDATE`;
        expect((await commentOn(contact, OTHER_POST)).outcome).toBe('comment_logged');
      });
      expect((await readRunRow(first.id))?.status).toBe('running');
    });
  });

  describe('the lane rule (SN22, P133)', () => {
    it("saves a comment's opening DM with her chat closed as a waiting private reply in the slow lane", async () => {
      await liveCommentAutomation();
      await commentOn(contact);
      const [row] = await readInstagramOutgoingMessages(organization.id);
      expect(row).toMatchObject({
        message_type: 'opening_message',
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        is_counted_as_direct_message: true,
        version_number: 1,
      });
      expect(row!.public_id).toMatch(/^igm_[a-z0-9]{21}$/);
      expect(row!.not_before).not.toBeNull();
    });

    it('saves it as a plain DM in the fast lane while her chat is open', async () => {
      await liveCommentAutomation();
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open.chat',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      await commentOn(chatting);
      const [row] = await readInstagramOutgoingMessages(organization.id);
      expect(row).toMatchObject({ lane: 'fast', channel: 'direct', status: 'waiting' });
    });

    it('answers skipped window_closed for a DM step whose chat is closed, its row saved `skipped` · `window_closed` with no ticket (fix-instagram-flow-tests S-SEND-08, S-SEND-09)', async () => {
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      const result = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          messages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: contact.id,
            source: {
              automationId: automation.id,
              automationRunId: run.id,
              automationRunStartedAt: run.started_at,
            },
            step: 'messages',
            messageNumber: 1,
            versionNumber: null,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.messages.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run.trigger_occurred_at,
            answersEventId: null,
          }),
      });
      expect(result).toEqual({ messagePublicId: null, status: 'skipped', reason: 'window_closed' });
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        automation_run_id: run.id,
        message_type: 'message',
        message_number: 1,
        lane: 'fast',
        channel: 'direct',
        status: 'skipped',
        reason: 'window_closed',
      });
    });
  });

  describe("a fast message's wait and its ticket after commit (plan §30.2 step 13, §30.12; ROUTE row R44)", () => {
    type Ticket = {
      instagramMessagePublicId: string;
      tries: number;
      delayMilliseconds?: number | undefined;
    };

    async function saveFast({
      tickets,
      answerDelay,
      isExtraDelayAllowed,
      waitMilliseconds,
      isWithoutScope = false,
      isRolledBack = false,
    }: {
      tickets: Ticket[];
      answerDelay?: 'answer' | 'next' | 'none';
      isExtraDelayAllowed?: boolean;
      waitMilliseconds?: number;
      isWithoutScope?: boolean;
      isRolledBack?: boolean;
    }) {
      const fastMessages = new InstagramOutgoingMessageService({
        recordRunMessageResult: async () => undefined,
        recordBroadcastMessageResult: async () => undefined,
        enqueueFastMessage: async (ticket) => {
          tickets.push(ticket);
        },
      });
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: `chat.${String(tickets.length)}.${String(Date.now())}`,
        last_direct_message_received_at: new Date(),
      });
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: chatting.id,
      });
      const savedAt = Date.now();
      const ticketsBefore = tickets.length;
      const save = withAppDatabaseContext({
        scope: scope(),
        callback: async (databaseHandle) => {
          const result = await fastMessages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: chatting.id,
            source: {
              automationId: automation.id,
              automationRunId: run.id,
              automationRunStartedAt: run.started_at,
            },
            step: 'messages',
            messageNumber: 1,
            versionNumber: null,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.messages.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run.trigger_occurred_at,
            answersEventId: null,
            ...(isWithoutScope ? {} : { scope: scope() }),
            answerDelay,
            isExtraDelayAllowed,
            waitMilliseconds,
          });
          // No ticket inside the unit: the row is not committed yet.
          expect(tickets).toHaveLength(ticketsBefore);
          if (isRolledBack) throw new Error('rolled back');
          return result;
        },
      });
      if (isRolledBack) {
        await expect(save).rejects.toThrow('rolled back');
        return null;
      }
      const result = await save;
      const row = (await readInstagramOutgoingMessages(organization.id)).find(
        (candidate) => candidate.public_id === result.messagePublicId,
      )!;
      return { row, delay: row.not_before!.getTime() - savedAt };
    }

    it('waits a random 500–2,000 ms and adds its ticket `fast-<igm_…>-0` after the commit (AC-17.5)', async () => {
      const tickets: Ticket[] = [];
      const saved = await saveFast({ tickets });
      expect(saved!.delay).toBeGreaterThanOrEqual(480);
      expect(saved!.delay).toBeLessThanOrEqual(2_100);
      expect(tickets).toEqual([
        expect.objectContaining({ instagramMessagePublicId: saved!.row.public_id, tries: 0 }),
      ]);
      expect(tickets[0]!.delayMilliseconds).toBeLessThanOrEqual(2_000);
    });

    it('goes at once after a follow check (`none`), and adds no ticket without the job scope or after a rollback', async () => {
      const tickets: Ticket[] = [];
      const saved = await saveFast({ tickets, answerDelay: 'none' });
      expect(saved!.delay).toBeLessThanOrEqual(50);
      expect(tickets).toHaveLength(1);
      await saveFast({ tickets, isWithoutScope: true });
      await saveFast({ tickets, isRolledBack: true });
      expect(tickets).toHaveLength(1);
    });

    it("adds the account's extra delay to her first answer only on a plan with it, cut at 25 s (PRO, plan §30.12)", async () => {
      const setDelay = (min: number, max: number) => operatorQuery`
        INSERT INTO app.instagram_account_settings
          (organization_id, channel_account_id, extra_delay_seconds_min, extra_delay_seconds_max)
        VALUES (${organization.id}, ${account.channel_account_id}, ${min}, ${max})
        ON CONFLICT (organization_id, channel_account_id) DO UPDATE
          SET extra_delay_seconds_min = ${min}, extra_delay_seconds_max = ${max}`;
      await setDelay(3, 8);
      const tickets: Ticket[] = [];
      const answer = await saveFast({ tickets, answerDelay: 'answer', isExtraDelayAllowed: true });
      expect(answer!.delay).toBeGreaterThanOrEqual(3_480);
      expect(answer!.delay).toBeLessThanOrEqual(10_100);
      const withoutPlan = await saveFast({
        tickets,
        answerDelay: 'answer',
        isExtraDelayAllowed: false,
      });
      expect(withoutPlan!.delay).toBeLessThanOrEqual(2_100);
      const later = await saveFast({ tickets, answerDelay: 'next', isExtraDelayAllowed: true });
      expect(later!.delay).toBeLessThanOrEqual(2_100);
      await setDelay(20, 20);
      const capped = await saveFast({ tickets, answerDelay: 'answer', isExtraDelayAllowed: true });
      expect(capped!.delay).toBeGreaterThanOrEqual(20_480);
      expect(capped!.delay).toBeLessThanOrEqual(25_100);
    });

    it("holds a hello's own wait on top of the answer delay and the account's extra delay (feat-automation-messages AM6, M-D10, A-5)", async () => {
      await operatorQuery`
        INSERT INTO app.instagram_account_settings
          (organization_id, channel_account_id, extra_delay_seconds_min, extra_delay_seconds_max)
        VALUES (${organization.id}, ${account.channel_account_id}, 3, 8)
        ON CONFLICT (organization_id, channel_account_id) DO UPDATE
          SET extra_delay_seconds_min = 3, extra_delay_seconds_max = 8`;
      const tickets: Ticket[] = [];
      const slow = await saveFast({
        tickets,
        answerDelay: 'answer',
        isExtraDelayAllowed: true,
        waitMilliseconds: 300_000,
      });
      expect(slow!.delay).toBeGreaterThanOrEqual(303_480);
      expect(slow!.delay).toBeLessThanOrEqual(310_100);
      expect(tickets.at(-1)!.delayMilliseconds).toBeGreaterThanOrEqual(303_000);
      const atOnce = await saveFast({ tickets, answerDelay: 'next', waitMilliseconds: 0 });
      expect(atOnce!.delay).toBeLessThanOrEqual(2_100);
    });
  });

  describe("a reopened fast message's ticket id and its stuck re-send, whatever the hardening flags (fix-instagram-automation-test-run SN2, AC-2; fix-reopen-stale-meta-id AC-2)", () => {
    let restoreFlags: () => void = () => undefined;

    afterEach(() => {
      restoreFlags();
    });

    /**
     * A `sent` / `unknown` fast message of a chatting contact, saved again at its run place: the
     * reopen under test. Answers the service (its after-commit tickets collected) and the first row.
     */
    async function reopenFastMessage({
      status,
      isOn,
    }: {
      status: 'sent' | 'unknown';
      isOn: boolean;
    }) {
      restoreFlags = setHardeningFlags({ isOn });
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      const tickets: Array<Parameters<typeof instagramSendFastMessageJobId>[0]> = [];
      const fastMessages = new InstagramOutgoingMessageService({
        recordRunMessageResult: async () => undefined,
        recordBroadcastMessageResult: async () => undefined,
        enqueueFastMessage: async (ticket) => {
          tickets.push(ticket);
        },
      });
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'chat.reopen',
        last_direct_message_received_at: new Date(),
      });
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: chatting.id,
      });
      const first = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        status,
        reason: status === 'sent' ? null : 'no_answer',
        sent_at: status === 'sent' ? new Date() : null,
        instagram_message_id: status === 'sent' ? 'mid.first' : null,
      });
      const saved = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          fastMessages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: chatting.id,
            source: {
              automationId: automation.id,
              automationRunId: run.id,
              automationRunStartedAt: run.started_at,
            },
            step: 'messages',
            messageNumber: 1,
            versionNumber: null,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.messages.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run.trigger_occurred_at,
            answersEventId: null,
            scope: scope(),
            answerDelay: 'none',
          }),
      });
      expect(saved).toEqual({ messagePublicId: first.public_id, status: 'waiting' });
      return { fastMessages, tickets, first };
    }

    function repairFor(messageService: InstagramOutgoingMessageService) {
      const repairTickets: Array<Parameters<typeof instagramSendFastMessageJobId>[0]> = [];
      const repair = new InstagramSendingRepairService({
        jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
        messageService,
        gateService: { readGateOneCount: async () => 0 },
        addLaneTurns: async (laneTickets) => ({ added: laneTickets.length }),
        addFastMessages: async (fastTickets) => {
          repairTickets.push(...fastTickets);
          return { added: fastTickets.length };
        },
        runInDatabaseSlot: (callback) => callback(),
      });
      return { repair, repairTickets };
    }

    it.each([
      { status: 'sent' as const, isOn: false },
      { status: 'sent' as const, isOn: true },
      { status: 'unknown' as const, isOn: false },
      { status: 'unknown' as const, isOn: true },
    ])(
      'a $status row saved again gets `fast-<igm_…>-r1-0` after the commit, the repair the same id (hardening flags on: $isOn)',
      async ({ status, isOn }) => {
        const { fastMessages, tickets, first } = await reopenFastMessage({ status, isOn });
        const [row] = await readInstagramOutgoingMessages(organization.id);
        // Clearing Meta's old id stays the fenced send's (SNM2): with the flag off the echo lookups
        // still know it, and the stuck-send repair never takes it as proof (fix-reopen-stale-meta-id P-D9).
        expect(row).toMatchObject({
          status: 'waiting',
          tries: 0,
          asks: 1,
          instagram_message_id: status === 'sent' && !isOn ? 'mid.first' : null,
        });
        expect(tickets).toHaveLength(1);
        const afterCommitId = instagramSendFastMessageJobId(tickets[0]!);
        expect(afterCommitId).toBe(`fast-${first.public_id}-r1-0`);

        // The ticket lost: the repair's late-message duty re-adds it under the same id.
        await operatorQuery`
          UPDATE app.instagram_outgoing_messages SET not_before = now() - interval '5 minutes'
          WHERE organization_id = ${organization.id} AND id = ${first.id}`;
        const { repair, repairTickets } = repairFor(fastMessages);
        await repair.repairLostTurns({ now: new Date(), isBudgetSpent: () => false });
        expect(repairTickets.map((ticket) => instagramSendFastMessageJobId(ticket))).toEqual([
          afterCommitId,
        ]);
      },
    );

    it.each([{ isOn: false }, { isOn: true }])(
      'a reopened sent message whose re-send is stuck past the lease is never settled sent with the old Meta id (fix-reopen-stale-meta-id AC-2; hardening flags on: $isOn)',
      async ({ isOn }) => {
        const { fastMessages, first } = await reopenFastMessage({ status: 'sent', isOn });
        const [reopened] = await readInstagramOutgoingMessages(organization.id);
        const claimed = await fastMessages.claimMessage({
          scope: scope(),
          key: keyOf(first),
          lane: reopened!.lane as InstagramSendLane,
          channel: reopened!.channel as InstagramOutgoingMessageChannel | null,
          countGroup: 'fast',
        });
        expect(claimed).not.toBeNull();

        // The worker dies before the result save: the repair runs once the claim's lease has passed.
        const { repair } = repairFor(fastMessages);
        const afterLease = new Date(
          Date.now() + (INSTAGRAM_SEND_CORE_SETTINGS.leaseSeconds + 60) * 1000,
        );
        await repair.settleStuckSends({ now: afterLease, isBudgetSpent: () => false });

        const [settled] = await readInstagramOutgoingMessages(organization.id);
        // Flag off: the call may have begun and its answer was lost → unknown, never sent again by
        // itself (D17). Flag on: the claim's attempt shows no call began → waiting again (SNM6).
        // Either way never `sent` with the earlier send's id.
        expect(settled).toMatchObject({
          instagram_message_id: null,
          ...(isOn
            ? { status: 'waiting', reason: null }
            : { status: 'unknown', reason: 'worker_lost' }),
        });
      },
    );
  });

  describeWithHardeningFlags({
    title:
      'a slow / reply save wakes its idle lane after the commit (fix-instagram-automation-test-run SN1, AC-1)',
    body: () => {
      const lanes = new InstagramSendLaneService(
        new InstagramSendLaneRepository(),
        new InstagramSendStopRepository(),
      );

      async function laneOf(lane: string) {
        return (await readLaneRows(account.channel_account_id)).find((row) => row.lane === lane)!;
      }

      it("a comment start's private reply and then its public reply get their lane's turn ticket at save, no repair", async () => {
        await insertLanes({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        });
        const laneTickets: Array<Parameters<typeof enqueueInstagramSendLaneTurn>[0]> = [];
        markIdleLaneDue = (input) =>
          lanes.markIdleLaneDue({
            ...input,
            enqueueLaneTurn: async (ticket) => {
              laneTickets.push(ticket);
            },
          });
        await insertAutomation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
          keywords: ['guide'],
          is_public_reply_enabled: true,
          public_reply_texts: ['Sent you a DM!'],
          steps: {
            hello: {
              on: true,
              versions: [{ text: 'Hi!', buttons: [{ title: 'Go', action: 'next' }] }],
            },
            messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
          },
        });

        await commentOn(contact);

        const [privateReply] = await readInstagramOutgoingMessages(organization.id);
        expect(privateReply).toMatchObject({ lane: 'slow', status: 'waiting' });
        const slow = await laneOf('slow');
        expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(
          Math.abs(slow.next_run_at!.getTime() - privateReply!.not_before!.getTime()),
        ).toBeLessThan(1_000);
        expect(laneTickets).toEqual([
          expect.objectContaining({
            organizationPublicId: organization.public_id,
            channelAccountPublicId: account.public_id,
            lane: 'slow',
            turnNumber: 1,
          }),
        ]);
        expect(laneTickets[0]!.delayMilliseconds).toBeLessThanOrEqual(
          Math.max(privateReply!.not_before!.getTime() - Date.now(), 0) + 1_000,
        );

        // The hello sent: the engine saves the public reply in the result's commit.
        const claimed = await messages.claimMessage({
          scope: scope(),
          key: keyOf(privateReply!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        });
        await messages.saveSendResult({
          scope: scope(),
          key: keyOf(privateReply!),
          attempt: { organizationId: organization.id, ...claimed!.attempt },
          status: 'sent',
          reason: null,
          instagramMessageId: 'aWdfZAG1mid101',
          errorCode: null,
          errorSubcode: null,
          resultGroup: 'sent',
          httpStatus: 200,
          durationMilliseconds: 300,
        });
        const publicReply = (await readInstagramOutgoingMessages(organization.id)).find(
          (row) => row.channel === 'comment_reply',
        );
        expect(publicReply).toMatchObject({ lane: 'reply', status: 'waiting' });
        expect(await laneOf('reply')).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(laneTickets.map((ticket) => [ticket.lane, ticket.turnNumber])).toEqual([
          ['slow', 1],
          ['reply', 1],
        ]);
      });

      it('a sleeping lane is never woken earlier than its next run, nor a working one touched', async () => {
        await insertLanes({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        });
        await operatorQuery`
          UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = now() + interval '40 seconds',
            turn_number = 3, wait_reason = 'gap'
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
        const laneTickets: Array<Parameters<typeof enqueueInstagramSendLaneTurn>[0]> = [];
        markIdleLaneDue = (input) =>
          lanes.markIdleLaneDue({
            ...input,
            enqueueLaneTurn: async (ticket) => {
              laneTickets.push(ticket);
            },
          });
        await liveCommentAutomation();
        const sleepingBefore = await laneOf('slow');

        await commentOn(contact);

        expect(await laneOf('slow')).toEqual(sleepingBefore);
        await operatorQuery`
          UPDATE app.instagram_send_lanes
          SET state = 'working', working_turn = 3, lease_until = now() + interval '1 minute',
            next_run_at = NULL
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
        const workingBefore = await laneOf('slow');
        const other = await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
          username: 'second.commenter',
        });

        await commentOn(other);

        expect(await laneOf('slow')).toEqual(workingBefore);
        expect(laneTickets).toEqual([]);
        expect(
          (await readInstagramOutgoingMessages(organization.id)).filter(
            (row) => row.lane === 'slow' && row.status === 'waiting',
          ),
        ).toHaveLength(2);
      });
    },
  });

  describe('status moves (SN16, SNC13)', () => {
    it('claims a waiting row once, saves its result once and moves the run on (sent)', async () => {
      await liveCommentAutomation();
      await commentOn(contact);
      const [waiting] = await readInstagramOutgoingMessages(organization.id);
      const claimed = await messages.claimMessage({
        scope: scope(),
        key: keyOf(waiting!),
        lane: 'slow',
        channel: 'private_reply',
        countGroup: 'open',
      });
      expect(claimed?.message.status).toBe('sending');
      // A second claim of the same row misses: it is no longer waiting.
      expect(
        await messages.claimMessage({
          scope: scope(),
          key: keyOf(waiting!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        }),
      ).toBeNull();
      const saved = await messages.saveSendResult({
        scope: scope(),
        key: keyOf(waiting!),
        attempt: { organizationId: organization.id, ...claimed!.attempt },
        status: 'sent',
        reason: null,
        instagramMessageId: 'aWdfZAG1mid001',
        errorCode: null,
        errorSubcode: null,
        resultGroup: 'sent',
        httpStatus: 200,
        durationMilliseconds: 420,
      });
      expect(saved).toMatchObject({ status: 'sent', instagram_message_id: 'aWdfZAG1mid001' });
      expect(saved!.sent_at).not.toBeNull();
      expect(saved!.sending_at).toBeNull();
      const [attempt] = await readInstagramSendAttempts(organization.id);
      expect(attempt).toMatchObject({
        lane: 'slow',
        count_group: 'open',
        result_group: 'sent',
        http_status: 200,
        duration_milliseconds: 420,
        instagram_message_id: waiting!.id,
      });
      // The engine took the result in the same commit: her first DM is on the run.
      const run = await readRunRow(waiting!.automation_run_id!);
      expect(run?.direct_message_sent_at).not.toBeNull();
      // A repeat save of a settled message changes nothing.
      expect(
        await messages.saveSendResult({
          scope: scope(),
          key: keyOf(waiting!),
          attempt: null,
          status: 'failed',
          reason: 'bad_text',
          instagramMessageId: null,
          errorCode: 100,
          errorSubcode: null,
          resultGroup: 'bad_text',
          httpStatus: 400,
          durationMilliseconds: 10,
        }),
      ).toBeNull();
    });

    it('never sends an unknown again by itself; her next action reopens the same row once (D17, AC-7.13)', async () => {
      await liveCommentAutomation();
      await commentOn(contact);
      const [waiting] = await readInstagramOutgoingMessages(organization.id);
      const claimed = await messages.claimMessage({
        scope: scope(),
        key: keyOf(waiting!),
        lane: 'slow',
        channel: 'private_reply',
        countGroup: 'open',
      });
      await messages.saveSendResult({
        scope: scope(),
        key: keyOf(waiting!),
        attempt: { organizationId: organization.id, ...claimed!.attempt },
        status: 'unknown',
        reason: 'no_answer',
        instagramMessageId: null,
        errorCode: null,
        errorSubcode: null,
        resultGroup: 'no_answer',
        httpStatus: null,
        durationMilliseconds: 15_000,
      });
      // Nothing claims it again: it is not waiting.
      expect(
        await messages.claimMessage({
          scope: scope(),
          key: keyOf(waiting!),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
        }),
      ).toBeNull();
      let [row] = await readInstagramOutgoingMessages(organization.id);
      expect(row).toMatchObject({ status: 'unknown', reason: 'no_answer' });
      // The engine saves the step once more on her next message or tap: the same row waits again.
      const run = await readRunRow(waiting!.automation_run_id!);
      const again = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          messages.saveWaitingMessage({
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: contact.id,
            source: {
              automationId: run!.automation_id,
              automationRunId: run!.id,
              automationRunStartedAt: run!.started_at,
            },
            step: 'hello',
            messageNumber: null,
            versionNumber: 1,
            wordingNumber: null,
            messageKind: 'text',
            content: { stepPath: 'steps.hello.versions.0', uploadPublicIds: [] },
            notBefore: null,
            triggerOccurredAt: run!.trigger_occurred_at,
            answersEventId: run!.trigger_instagram_comment_id,
          }),
      });
      expect(again).toEqual({ messagePublicId: waiting!.public_id, status: 'waiting' });
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows).toHaveLength(1);
      [row] = rows;
      // Every reopen counts in `asks` (the fast ticket's id), whatever the flags
      // (fix-dm-engine-hardening SNM9, fix-instagram-automation-test-run SN2).
      expect(row).toMatchObject({ status: 'waiting', reason: null, asks: 1 });
    });

    it('cancels and skips waiting rows only, and moves a waiting row between lanes', async () => {
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      const waiting = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        reason: null,
      });
      const sent = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: 1,
        status: 'sent',
        reason: null,
        sent_at: new Date(),
      });
      expect(
        await messages.moveMessageLane({
          scope: scope(),
          key: keyOf(waiting),
          lane: 'fast',
          channel: 'direct',
        }),
      ).toBe(true);
      expect(
        await messages.moveMessageLane({
          scope: scope(),
          key: keyOf(sent),
          lane: 'slow',
          channel: 'private_reply',
        }),
      ).toBe(false);
      const cancelled = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          messages.cancelWaitingMessages({
            databaseHandle,
            organizationId: organization.id,
            by: 'automation',
            id: automation.id,
            reason: 'automation_deleted',
          }),
      });
      expect(cancelled).toBe(1);
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.map((row) => [row.status, row.reason, row.lane])).toEqual([
        ['cancelled', 'automation_deleted', 'fast'],
        ['sent', null, 'fast'],
      ]);
      // An unknown reason is a caller's bug.
      await expect(
        messages.skipWaitingMessages({
          organizationId: organization.id,
          by: 'contact',
          id: contact.id,
          reason: 'no_such_reason',
        }),
      ).rejects.toThrow(/unknown reason/);
    });

    it('finds our own sent messages by Meta id, per account (WHQ1, P62)', async () => {
      const automation = await liveCommentAutomation();
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        status: 'sent',
        reason: null,
        sent_at: new Date(),
        instagram_message_id: 'mid.ours',
      });
      const found = await messages.findOwnSentMessageIds({
        scope: scope(),
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        },
        messageIds: ['mid.ours', 'mid.hers'],
      });
      expect([...found]).toEqual(['mid.ours']);
      const other = await insertInstagramAccount({ organizationId: organization.id });
      const elsewhere = await messages.findOwnSentMessageIds({
        scope: scope(),
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: other.channel_account_id,
        },
        messageIds: ['mid.ours'],
      });
      expect([...elsewhere]).toEqual([]);
    });
  });

  it('past the follow cap, a "not following" check result with a tap kept during it reopens that check row in its own commit — waiting again, no new ask (#47, D18)', async () => {
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      keywords: ['guide'],
      steps: {
        follow: {
          on: true,
          versions: [
            {
              text: 'Follow first',
              profile_button_title: 'Profile',
              following_button_title: "I'm following",
            },
          ],
        },
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
      },
    });
    // Four asks sent, her tap on the fourth started this check, and she tapped again during it.
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      status: 'running',
      current_step: 'follow_check',
      waiting_for: null,
      waiting_since_at: null,
      version_numbers: {
        follow: 1,
        follow_asks: 4,
        follow_tapped_ask: 4,
        follow_check_tapped_ask: 4,
      },
    });
    const check = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'follow_check',
      message_number: null,
      lane: 'fast',
      channel: null,
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
    });
    const claimed = await messages.claimMessage({
      scope: scope(),
      key: keyOf(check),
      lane: 'fast',
      channel: null,
      countGroup: 'none',
    });
    expect(claimed).not.toBeNull();

    await messages.saveSendResult({
      scope: scope(),
      key: keyOf(check),
      attempt: { organizationId: organization.id, ...claimed!.attempt },
      status: 'sent',
      reason: 'not_following',
      instagramMessageId: null,
      errorCode: null,
      errorSubcode: null,
      resultGroup: 'sent',
      httpStatus: 200,
      durationMilliseconds: 40,
    });

    // The engine saved one more check in the result's commit: the same row, waiting again.
    const rows = await readInstagramOutgoingMessages(organization.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      public_id: check.public_id,
      message_type: 'follow_check',
      status: 'waiting',
      asks: check.asks + 1,
    });
    const after = await readRunRow(run.id);
    expect(after).toMatchObject({ status: 'running', current_step: 'follow_check' });
    expect(after?.version_numbers).toMatchObject({ follow_asks: 4 });
    expect(after?.version_numbers).not.toHaveProperty('follow_check_tapped_ask');
  });

  describe('failed messages: summary and retry (SN18, AC-7.2–AC-7.9)', () => {
    it('counts each reason it cannot go, retries exactly the allowed ones once, and changes nothing on a count', async () => {
      const automation = await liveCommentAutomation();
      const open = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const optedOut = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'stopped',
        opted_out_at: new Date(),
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const runOf = (who: ContactFixtureRow) =>
        insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: who.id,
          isOpenKeyLeftOut: true,
          status: 'failed',
          failed_at: new Date(),
          waiting_for: null,
          waiting_since_at: null,
        });
      const openRun = await runOf(open);
      const closedRun = await runOf(contact);
      const optedOutRun = await runOf(optedOut);
      const channelAccountId = account.channel_account_id;
      // Retryable: a DM to her open chat, and a fresh opening private reply.
      await insertInstagramOutgoingMessage({ run: openRun, channelAccountId, message_number: 1 });
      await insertInstagramOutgoingMessage({
        run: closedRun,
        channelAccountId,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        trigger_occurred_at: new Date(Date.now() - HOUR),
      });
      // Cannot: chat closed, too old, final for her (opted out; a person error), already retried.
      await insertInstagramOutgoingMessage({ run: closedRun, channelAccountId, message_number: 1 });
      const oldRun = await runOf(contact);
      await insertInstagramOutgoingMessage({
        run: oldRun,
        channelAccountId,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        trigger_occurred_at: new Date(Date.now() - 8 * 24 * HOUR),
      });
      await insertInstagramOutgoingMessage({
        run: optedOutRun,
        channelAccountId,
        message_number: 1,
      });
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 2,
        error_code: 100,
        error_subcode: 2_534_014,
      });
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 3,
        owner_retry_at: new Date(Date.now() - HOUR),
      });
      // Never counted: an unknown and a skipped message.
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 4,
        status: 'unknown',
        reason: 'no_answer',
      });
      await insertInstagramOutgoingMessage({
        run: openRun,
        channelAccountId,
        message_number: 5,
        status: 'skipped',
        reason: 'window_closed',
      });
      const target = {
        scope: scope(),
        organizationId: organization.id,
        by: 'automation' as const,
        id: automation.id,
        ownerPublicId: automation.public_id,
      };
      const summary = await messages.summarizeFailedMessages(target);
      expect(summary).toEqual({
        failedCount: 7,
        retryableCount: 2,
        notRetryable: {
          too_old: 1,
          chat_closed: 1,
          final_for_person: 2,
          text_refused: 0,
          broadcast: 0,
          already_retried: 1,
        },
        horizonDays: 30,
      });
      const before = await readInstagramOutgoingMessages(organization.id);
      expect(await messages.summarizeFailedMessages(target)).toEqual(summary);
      expect(await readInstagramOutgoingMessages(organization.id)).toEqual(before);

      const retry = await messages.retryFailedMessages(target);
      expect(retry).toMatchObject({ expectedRetryCount: 2, isQueued: false });
      const after = await readInstagramOutgoingMessages(organization.id);
      const retried = after.filter((row) => row.status === 'waiting');
      expect(retried).toHaveLength(2);
      expect(retried.every((row) => row.owner_retry_at !== null && row.reason === null)).toBe(true);
      // A second press retries nothing twice.
      expect((await messages.retryFailedMessages(target)).expectedRetryCount).toBe(0);
      // Route 63's last retry: two went back; five failed ones of the automation are still there.
      const lastRetry = await messages.findLastRetry({
        scope: scope(),
        organizationId: organization.id,
        channelAccountId,
      });
      expect(lastRetry).toMatchObject({ automation_id: automation.public_id, retried: 2 });
      expect(
        await messages.countWaitingByLane({
          scope: scope(),
          organizationId: organization.id,
          channelAccountId,
        }),
      ).toEqual({ fast: 1, slow: 1 });
    });

    it('retries nothing while the automation is stopped for a refused text, and a retried one that fails again stays failed (AC-7.7, AC-7.8)', async () => {
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
        stopped_reason: 'bad_text',
        stopped_at: new Date(),
      });
      const open = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: open.id,
        isOpenKeyLeftOut: true,
        status: 'failed',
        failed_at: new Date(),
        waiting_for: null,
        waiting_since_at: null,
      });
      await insertInstagramOutgoingMessage({ run, channelAccountId: account.channel_account_id });
      const target = {
        scope: scope(),
        organizationId: organization.id,
        by: 'automation' as const,
        id: automation.id,
        ownerPublicId: automation.public_id,
      };
      expect((await messages.summarizeFailedMessages(target)).notRetryable.text_refused).toBe(1);
      expect((await messages.retryFailedMessages(target)).expectedRetryCount).toBe(0);
      expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('failed');

      // Fixed text: it goes once; when it fails again it stays failed and is never retried again.
      const contactTarget = {
        ...target,
        by: 'contact' as const,
        id: open.id,
        ownerPublicId: open.public_id,
      };
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: 2,
        owner_retry_at: new Date(),
      });
      expect(
        (await messages.summarizeFailedMessages(contactTarget)).notRetryable.already_retried,
      ).toBe(1);
    });

    it("reopens a retried message's failed run with its open key, and leaves one whose automation and person hold another open run (plan §33.10 rules 2 and 4, R46)", async () => {
      const retrying = new InstagramOutgoingMessageService({
        recordRunMessageResult: (input) => engine.recordMessageResult(input),
        recordBroadcastMessageResult: async () => undefined,
        reopenRetriedRuns: (input) => engine.reopenRetriedRuns(input),
      });
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
      });
      const failedRun = (who: ContactFixtureRow) =>
        insertAutomationRun({
          organizationId: organization.id,
          automationId: automation.id,
          contactId: who.id,
          status: 'failed',
          failed_at: new Date(),
          error_message: 'messages: failed:no_answer',
          waiting_for: null,
          waiting_since_at: null,
        });
      const open = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'open',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const busy = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'busy',
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
      const reopened = await failedRun(open);
      await insertInstagramOutgoingMessage({
        run: reopened,
        channelAccountId: account.channel_account_id,
      });
      const blocked = await failedRun(busy);
      await insertInstagramOutgoingMessage({
        run: blocked,
        channelAccountId: account.channel_account_id,
      });
      // Her newer run of the same automation is open: it holds the automation-and-person key.
      const newer = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: busy.id,
      });

      const retried = await retrying.retryAllowedFailedMessages({
        target: {
          scope: scope(),
          organizationId: organization.id,
          by: 'automation',
          id: automation.id,
          ownerPublicId: automation.public_id,
        },
      });

      expect(retried).toBe(1);
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.find((row) => row.automation_run_id === reopened.id)).toMatchObject({
        status: 'waiting',
      });
      expect(rows.find((row) => row.automation_run_id === blocked.id)).toMatchObject({
        status: 'failed',
        owner_retry_at: null,
      });
      expect(await readRunRow(reopened.id)).toMatchObject({
        status: 'running',
        failed_at: null,
        error_message: null,
      });
      expect((await readRunRow(blocked.id))?.status).toBe('failed');
      const keys = await getOperatorDatabase()
        .select()
        .from(automation_run_open_keys)
        .where(
          and(
            eq(automation_run_open_keys.organization_id, organization.id),
            eq(automation_run_open_keys.automation_id, automation.id),
          ),
        );
      expect(
        keys.map((key) => [key.contact_id, key.automation_run_id]).sort((a, b) => a[0]! - b[0]!),
      ).toEqual(
        [
          [open.id, reopened.id],
          [busy.id, newer.id],
        ].sort((a, b) => a[0]! - b[0]!),
      );
    });
  });

  describe("a text's picture row (feat-automation-messages AS8, M-D20 — F2; A-9)", () => {
    const PICTURE = 'upl_pictureaaaaaaaaaaaaaa';

    /** A run of an automation whose message 1 is a text with two versions, each with a picture. */
    async function pictureRun() {
      const recordRunMessageResult = vi.fn(async () => undefined);
      const pictureMessages = new InstagramOutgoingMessageService({
        recordRunMessageResult,
        recordBroadcastMessageResult: async () => undefined,
      });
      const chatting = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'picture.chat',
        last_direct_message_received_at: new Date(),
      });
      const automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: ['guide'],
        steps: {
          messages: [
            {
              kind: 'text',
              wait_minutes: 0,
              versions: [
                { text: 'Look at A', image_upload_id: 'upl_pictureaaaaaaaaaaaab2' },
                { text: 'Look at B', image_upload_id: PICTURE },
              ],
            },
          ],
        },
      });
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: chatting.id,
      });
      const notBefore = new Date(Date.now() + 60_000);
      const save = () =>
        withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            pictureMessages.saveWaitingMessage({
              databaseHandle,
              organizationId: organization.id,
              channelAccountId: account.channel_account_id,
              contactId: chatting.id,
              source: {
                automationId: automation.id,
                automationRunId: run.id,
                automationRunStartedAt: run.started_at,
              },
              step: 'messages',
              messageNumber: 1,
              versionNumber: 2,
              wordingNumber: null,
              messageKind: 'text',
              content: { stepPath: 'steps.messages.0', uploadPublicIds: [PICTURE] },
              notBefore,
              triggerOccurredAt: run.trigger_occurred_at,
              answersEventId: null,
            }),
        });
      return { pictureMessages, recordRunMessageResult, run, notBefore, save };
    }

    async function sendRow({
      service,
      row,
    }: {
      service: InstagramOutgoingMessageService;
      row: { public_id: string; automation_run_started_at: Date };
    }) {
      const claimed = await service.claimMessage({
        scope: scope(),
        key: keyOf(row),
        lane: 'fast',
        channel: 'direct',
        countGroup: 'fast',
      });
      return service.saveSendResult({
        scope: scope(),
        key: keyOf(row),
        attempt: { organizationId: organization.id, ...claimed!.attempt },
        status: 'sent',
        reason: null,
        instagramMessageId: `mid-${row.public_id}`,
        errorCode: null,
        errorSubcode: null,
        resultGroup: 'sent',
        httpStatus: 200,
        durationMilliseconds: 100,
      });
    }

    it('saves the picture as an `image` row just before the text, from the same version and time', async () => {
      const { save, notBefore, run } = await pictureRun();
      const result = await save();
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.map((row) => row.message_kind)).toEqual(['image', 'text']);
      for (const row of rows) {
        expect(row).toMatchObject({
          automation_run_id: run.id,
          message_type: 'message',
          message_number: 1,
          version_number: 2,
          lane: 'fast',
          channel: 'direct',
          status: 'waiting',
        });
        expect(row.not_before?.getTime()).toBe(notBefore.getTime());
      }
      // The caller hears the text's row.
      expect(result).toEqual({ messagePublicId: rows[1]!.public_id, status: 'waiting' });
    });

    it('a save again while the text waits adds no second picture', async () => {
      const { save } = await pictureRun();
      await save();
      await save();
      const rows = await readInstagramOutgoingMessages(organization.id);
      expect(rows.map((row) => row.message_kind)).toEqual(['image', 'text']);
    });

    it("the picture's result moves nothing; the text's moves the run", async () => {
      const { save, pictureMessages, recordRunMessageResult } = await pictureRun();
      await save();
      const [picture, text] = await readInstagramOutgoingMessages(organization.id);
      expect(await sendRow({ service: pictureMessages, row: picture! })).toMatchObject({
        status: 'sent',
      });
      expect(recordRunMessageResult).not.toHaveBeenCalled();
      await sendRow({ service: pictureMessages, row: text! });
      expect(recordRunMessageResult).toHaveBeenCalledTimes(1);
      expect(recordRunMessageResult).toHaveBeenCalledWith(
        expect.objectContaining({ messagePublicId: text!.public_id, result: 'sent' }),
      );
    });
  });
});
