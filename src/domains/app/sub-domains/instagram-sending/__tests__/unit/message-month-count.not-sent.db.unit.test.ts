import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  META_GRAPH_BASE_URL,
  sendInstagramMessage,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertInstagramConversation,
  insertInstagramConversationMessage,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  type LaneHarness,
  buildLaneHarness,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  type InstagramOutgoingMessageFixtureRow,
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { fingerprintInstagramPayload } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.js';
import type { InstagramSendCoreDependencies } from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import type {
  InstagramSendComposition,
  InstagramSendLaneRules,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { INSTAGRAM_SENDING_REPAIR_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { invalidateCachedMessageMonthCount } from '@/domains/app/sub-domains/instagram-sending/message-month-count.cache.js';
import type { MessageMonthCountService } from '@/domains/app/sub-domains/instagram-sending/message-month-count.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createWorkerContainers } from '@/worker-containers.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TEXT = 'Here is the link';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const UPLOAD = 'upl_aaaaaaaaaaaaaaaaaaaaa';

/** Meta's answers after which nobody got the DM. */
const NO_SUCH_USER = { code: 100, error_subcode: 2_534_014 };
/** "Try later": Meta may have delivered it. */
const TRY_LATER = { code: 2 };

/**
 * "DMs sent this month" holds only the DMs that may have reached her (bug R4 #10): the real claim,
 * send, result save, echo match, owner's retry and repair, with one lane plug sending through the
 * real Meta client (nock). Every case ends in {@link expectMonth}: the meter, and the recount from
 * the DMs really sent, say the same number.
 */
describeWithHardeningFlags({
  title: 'the month count of a DM that was not sent (database)',
  body: (isOn) => {
    let organization: { id: number; public_id: string };
    let account: Awaited<ReturnType<typeof insertInstagramAccount>>;
    let automation: Awaited<ReturnType<typeof insertAutomation>>;
    let contact: Awaited<ReturnType<typeof insertContact>>;
    let counts: MessageMonthCountService;
    let harness: LaneHarness;
    let scope: OrganizationPrincipalDatabaseScope;
    /** What the lane composes instead of the plain DM. */
    let composedAs: Partial<InstagramSendComposition> | null;

    const target = () => ({ scope, organizationId: organization.id });

    /** The lane plug: the oldest waiting message, one text to her. */
    const rules: InstagramSendLaneRules = {
      readLimits: async () => ({ hourLimit: 600, personHourLimit: null }),
      pickNextMessage: async () => {
        const next = (await readInstagramOutgoingMessages(organization.id)).find(
          (row) => row.status === 'waiting',
        );
        return next === undefined
          ? { key: null, nextRunAt: null, waitReason: null }
          : { key: keyOf(next) };
      },
      composeMessage: async () =>
        ({
          kind: 'send',
          uploadPublicId: null,
          payloadFingerprint: fingerprintInstagramPayload({
            recipientInstagramUserId: contact.instagram_user_id!,
            text: TEXT,
            attachmentType: null,
          }),
          call: async ({ access, recordUsage }) => {
            const sent = await sendInstagramMessage({
              encryptedAccessToken: access.encryptedAccessToken ?? '',
              instagramUserId: access.instagramUserId,
              recipient: { id: contact.instagram_user_id! },
              message: { text: TEXT },
              requestId: 'month-count-test',
              recordUsage,
            });
            return { instagramMessageId: sent.messageId };
          },
          ...composedAs,
        }) as InstagramSendComposition,
    };

    function keyOf(message: InstagramOutgoingMessageFixtureRow) {
      return {
        organizationId: organization.id,
        publicId: message.public_id,
        automationRunStartedAt: message.automation_run_started_at,
      };
    }

    function buildHarness(
      coreDependencies: Partial<InstagramSendCoreDependencies> = {},
      recordRunMessageResult: () => Promise<void> = async () => undefined,
    ) {
      return buildLaneHarness({
        organization,
        account,
        laneRules: () => ({ slow: rules }),
        messageServiceOptions: {
          addMonthMessages: (input) => counts.addMessages(input),
          recordRunMessageResult,
        },
        coreDependencies: {
          readMonthPeriod: (input) => counts.readMonthPeriod(input),
          ...coreDependencies,
        },
      });
    }

    /** A waiting opening DM to her (a private reply), in a run of its own. */
    async function waitingMessage(
      overrides: Partial<InstagramOutgoingMessageFixtureRow> = {},
    ): Promise<InstagramOutgoingMessageFixtureRow> {
      const run = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
        isOpenKeyLeftOut: true,
        once_key: `dm:month-${crypto.randomUUID()}`,
      });
      return insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        reason: null,
        ...overrides,
      });
    }

    function metaCall() {
      return nock(META_GRAPH_BASE_URL)
        .post(`/v27.0/1784${account.channel_account_id}/messages`)
        .query(true);
    }

    /** One turn of the lane, freed of the stop three unclear answers in a row start. */
    async function turn(): Promise<void> {
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET stop_reason = NULL, stop_until = NULL, stop_count = 0,
          stop_error_code = NULL, stop_error_subcode = NULL, state = 'ready'
        WHERE channel_account_id = ${account.channel_account_id}`;
      await harness.turn('slow');
    }

    /** One lane turn whose call Meta answers with `error`. */
    async function refusedTurn(error: object): Promise<void> {
      metaCall().reply(400, { error });
      await turn();
    }

    /** One lane turn whose DM goes out. */
    async function sentTurn(messageId: string): Promise<void> {
      metaCall().reply(200, { recipient_id: '1', message_id: messageId });
      await turn();
    }

    /** One lane turn whose call is cut: Meta may have delivered it. */
    async function lostTurn(): Promise<void> {
      metaCall().replyWithError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
      await turn();
    }

    async function statusOf(message: { id: number }): Promise<string | undefined> {
      return (await readInstagramOutgoingMessages(organization.id)).find(
        (row) => row.id === message.id,
      )?.status;
    }

    /** The echo of a DM to her. */
    const echo = (messageId: string) =>
      harness.messageService.matchEchoedMessage({
        ...target(),
        channelAccountId: account.channel_account_id,
        contactInstagramUserId: contact.instagram_user_id!,
        instagramMessageId: messageId,
        withinMinutes: 10,
        echoText: TEXT,
        echoAttachmentType: null,
      });

    const retryFailed = () =>
      harness.messageService.retryAllowedFailedMessages({
        target: {
          ...target(),
          by: 'automation',
          id: automation.id,
          ownerPublicId: automation.public_id,
        },
      });

    /** Her next action asks the step again (D17). */
    async function reopen(message: { id: number }): Promise<void> {
      await operatorQuery`
        UPDATE app.instagram_outgoing_messages
        SET status = 'waiting', reason = NULL, instagram_message_id = NULL, sent_at = NULL,
          tries = 0, asks = asks + 1, updated_at = now()
        WHERE id = ${message.id}`;
    }

    async function minuteCount(): Promise<number> {
      const [row] = await operatorQuery<{ total: number }[]>`
        SELECT COALESCE(sum(count), 0)::int AS total FROM app.instagram_send_minute_counts
        WHERE channel_account_id = ${account.channel_account_id}`;
      return Number(row?.total ?? 0);
    }

    /** What Billing's meter shows. */
    async function shown(): Promise<number> {
      await invalidateCachedMessageMonthCount(organization.public_id);
      return (await counts.readMonth(target())).used;
    }

    const recount = async () => {
      await operatorQuery`
        UPDATE app.message_month_counts SET recounted_as = NULL
        WHERE organization_id = ${organization.id}`;
      return counts.recountMonth({
        ...target(),
        runInDatabaseSlot: (callback) => callback(),
      });
    };
    const nothingChanged = { addedCount: 0, removedCount: 0 };

    /** The meter shows `count`; the recount misses nothing, and from nothing finds the same number. */
    async function expectMonth(count: number): Promise<void> {
      expect(await shown()).toBe(count);
      expect(await recount()).toEqual(nothingChanged);
      expect(await shown()).toBe(count);
      await operatorQuery`
        UPDATE app.message_month_counts SET count = 0 WHERE organization_id = ${organization.id}`;
      expect(await recount()).toEqual({ addedCount: count, removedCount: 0 });
      expect(await recount()).toEqual(nothingChanged);
      expect(await shown()).toBe(count);
    }

    beforeEach(async () => {
      await cleanupDatabase();
      nock.cleanAll();
      composedAs = null;
      organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
      const signedUpAt = new Date(Date.now() - 10 * DAY);
      await operatorQuery`
        UPDATE tenancy.organizations SET created_at = ${signedUpAt.toISOString()}::timestamptz
        WHERE id = ${organization.id}`;
      scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
      account = await insertInstagramAccount({ organizationId: organization.id });
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      contact = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        last_direct_message_received_at: new Date(),
      });
      automation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
      });
      counts = createWorkerContainers().appDomain.messageMonthCountService;
      harness = buildHarness();
    });

    afterEach(() => {
      nock.cleanAll();
    });

    it('one sent and one refused for good: the meter shows 1, and 2 once another is sent', async () => {
      await waitingMessage();
      await sentTurn('mid.first');
      const refused = await waitingMessage();
      await refusedTurn(NO_SUCH_USER);
      expect(await statusOf(refused)).toBe('skipped');
      expect(await shown()).toBe(1);

      await waitingMessage();
      await sentTurn('mid.second');
      await expectMonth(2);
      // The pace counts calls to Meta, the refused one too.
      expect(await minuteCount()).toBe(3);
    });

    it.each([
      ['no such user', NO_SUCH_USER, 'skipped'],
      ['her window closed', { code: 10, error_subcode: 2_534_022 }, 'skipped'],
      ['another app has her chat', { code: 100, error_subcode: 2_534_037 }, 'skipped'],
      ['the comment is gone', { code: 100, error_subcode: 33 }, 'skipped'],
      ['already answered, never by us', { code: 10, error_subcode: 2_534_023 }, 'skipped'],
      ['no permission', { code: 200 }, 'failed'],
      ['the text refused', { code: 100 }, 'failed'],
    ])(
      'refused for good (%s): not in the month, its pace count stays',
      async (_label, error, status) => {
        const message = await waitingMessage();
        await refusedTurn(error);
        expect(await statusOf(message)).toBe(status);
        expect(await minuteCount()).toBe(1);
        await expectMonth(0);
      },
    );

    it('a call with no answer stays in the month, and once its echo or her tap proves it', async () => {
      const lost = await waitingMessage();
      await lostTurn();
      expect(await statusOf(lost)).toBe('unknown');
      await expectMonth(1);
      expect(await echo('mid.echoed')).toBe('confirmed');
      await expectMonth(1);
      await withAppDatabaseContext({
        scope,
        callback: (databaseHandle) =>
          harness.messageService.markTappedMessageSent({
            scope,
            databaseHandle: databaseHandle as never,
            organizationId: organization.id,
            messagePublicId: lost.public_id,
          }),
      });
      expect(await statusOf(lost)).toBe('sent');
      await expectMonth(1);
    });

    it('ended before any call (a composed skip, a file that cannot be used): not in the month', async () => {
      const skipped = await waitingMessage();
      composedAs = { kind: 'skip', reason: 'window_closed' };
      await turn();
      expect(await statusOf(skipped)).toBe('skipped');

      const unusable = await waitingMessage();
      composedAs = { uploadPublicId: UPLOAD };
      await turn();
      expect(await statusOf(unusable)).toBe('failed');
      expect(await minuteCount()).toBe(0);
      await expectMonth(0);
    });

    it('an upload Meta refuses three times: each claim gives its one count back', async () => {
      const message = await waitingMessage();
      composedAs = { uploadPublicId: UPLOAD };
      harness = buildHarness({
        attachmentService: {
          findOrUploadAttachment: async () => ({
            status: 'upload_failed',
            error: new MetaGraphApiError({
              errorClass: 'refused',
              category: 'http_4xx',
              httpStatus: 400,
              details: { code: 100, subcode: null, type: 'OAuthException', fbtraceId: null },
              fallbackMessage: 'the upload was refused',
            }),
          }),
          forgetAttachment: async () => true,
        },
      });
      for (const status of ['waiting', 'waiting', 'failed']) {
        await turn();
        expect(await statusOf(message)).toBe(status);
        await expectMonth(0);
      }
    });

    it('several calls for one message count once when the last is sent, not at all when it is refused', async () => {
      const sent = await waitingMessage();
      await refusedTurn(TRY_LATER);
      await expectMonth(0);
      await sentTurn('mid.third-time');
      expect(await statusOf(sent)).toBe('sent');
      const refused = await waitingMessage();
      await refusedTurn(TRY_LATER);
      await refusedTurn(NO_SUCH_USER);
      expect(await statusOf(refused)).toBe('skipped');
      await expectMonth(1);
    });

    describe('a failed message the owner retries', () => {
      /** Four "try later" answers in a row: `failed`, though Meta may have delivered one. */
      async function failedMessage() {
        const message = await waitingMessage();
        for (let call = 0; call < 4; call += 1) await refusedTurn(TRY_LATER);
        expect(await statusOf(message)).toBe('failed');
        await expectMonth(0);
        expect(await retryFailed()).toBe(1);
        expect(await statusOf(message)).toBe('waiting');
        return message;
      }

      it('is counted once when the retry is sent', async () => {
        await failedMessage();
        await sentTurn('mid.retried');
        await expectMonth(1);
      });

      it('is not counted when the retry is refused too', async () => {
        const message = await failedMessage();
        await refusedTurn(NO_SUCH_USER);
        expect(await statusOf(message)).toBe('skipped');
        await expectMonth(0);
      });

      it('is counted once when an echo proves an earlier call sent before the retry goes', async () => {
        const message = await failedMessage();
        expect(await echo('mid.late')).toBe(isOn ? 'held' : 'confirmed');
        const again = metaCall().reply(200, { recipient_id: '1', message_id: 'mid.twice' });
        await turn();
        expect(again.isDone()).toBe(false);
        expect(await statusOf(message)).toBe('sent');
        await expectMonth(1);
      });

      it('is counted once more only for the retry when that one is asked again and its echo comes late', async () => {
        const message = await failedMessage();
        await lostTurn();
        expect(await shown()).toBe(1);
        await reopen(message);
        await echo('mid.of-the-retry');
        await turn();
        expect(await statusOf(message)).toBe('sent');
        await expectMonth(1);
      });
    });

    it('a sent question asked again and then refused keeps the first one in the month', async () => {
      const question = await waitingMessage();
      await sentTurn('mid.question');
      const conversation = await insertInstagramConversation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        contactId: contact.id,
      });
      await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(),
        senderType: 'automation',
        overrides: { instagram_outgoing_message_id: question.id },
      });
      await reopen(question);
      await refusedTurn(NO_SUCH_USER);
      expect(await statusOf(question)).toBe('skipped');
      await expectMonth(1);
    });

    /** A worker process's repair, up long enough for the recount. */
    const repairProcess = () =>
      new InstagramSendingRepairService({
        jobScopeFor: () => scope,
        messageService: harness.messageService,
        gateService: { readGateOneCount: async () => 0 },
        addLaneTurns: async (tickets) => ({ added: tickets.length }),
        addFastMessages: async (tickets) => ({ added: tickets.length }),
        runInDatabaseSlot: (callback) => callback(),
        readMonthPeriod: (input) => counts.readMonthPeriod(input),
        monthCountService: counts,
        processUptimeMilliseconds: () =>
          INSTAGRAM_SENDING_REPAIR_SETTINGS.monthRecountMinimumUptimeMilliseconds,
      });

    /** Each claim's result group, and whether it is marked as given back. */
    async function claimMarks(): Promise<[string | null, boolean][]> {
      const rows = await operatorQuery<{ result_group: string | null; is_returned: boolean }[]>`
        SELECT result_group, is_month_count_returned AS is_returned
        FROM app.instagram_send_attempts
        WHERE organization_id = ${organization.id} ORDER BY id`;
      return rows.map((row) => [row.result_group, row.is_returned]);
    }

    describe('the first recount, by a process started after everything', () => {
      /** An unclear DM, asked again: Meta may have delivered it, and only the count still tells. */
      async function lostAndAskedAgain() {
        const question = await waitingMessage();
        await lostTurn();
        await reopen(question);
      }

      it('leaves an unclear DM counted when it was asked again and refused', async () => {
        await lostAndAskedAgain();
        await refusedTurn(NO_SUCH_USER);
        expect(await shown()).toBe(1);
        expect(await recount()).toEqual(nothingChanged);
        expect(await shown()).toBe(1);
      });

      it('leaves an unclear DM counted when it was asked again and sent, beside a refused one', async () => {
        await lostAndAskedAgain();
        await sentTurn('mid.again');
        await waitingMessage();
        await refusedTurn(NO_SUCH_USER);
        expect(await shown()).toBe(2);
        expect(await recount()).toEqual(nothingChanged);
        expect(await shown()).toBe(2);
      });

      it('is right for a team new since the other process had recounted every team', async () => {
        const duty = { now: new Date(), isBudgetSpent: () => false, isDailyCheck: false };
        const first = repairProcess();
        expect((await first.keepSendCounts(duty)).done).toBe(0);
        await lostAndAskedAgain();
        await refusedTurn(NO_SUCH_USER);
        expect((await first.keepSendCounts(duty)).done).toBe(0);
        // A worker started long after the refusal.
        const later = { ...duty, now: new Date(Date.now() + 60 * MINUTE) };
        expect((await repairProcess().keepSendCounts(later)).done).toBe(1);
        expect(await shown()).toBe(1);
      });

      it('takes out, once, a DM the release before refused and kept', async () => {
        await waitingMessage();
        await sentTurn('mid.sent');
        await waitingMessage();
        await refusedTurn(NO_SUCH_USER);
        await operatorQuery`
          UPDATE app.message_month_counts SET count = count + 1
          WHERE organization_id = ${organization.id} AND count > 0`;
        await operatorQuery`
          UPDATE app.instagram_send_attempts SET is_month_count_returned = FALSE
          WHERE organization_id = ${organization.id}`;
        expect(await shown()).toBe(2);
        expect(await recount()).toEqual({ addedCount: 0, removedCount: 1 });
        expect(await shown()).toBe(1);
        expect(await recount()).toEqual(nothingChanged);
      });
    });

    it('marks each claim whose count goes back, and none sent or unclear', async () => {
      await waitingMessage();
      await sentTurn('mid.sent');
      await waitingMessage();
      await lostTurn();
      await waitingMessage();
      await refusedTurn({ code: 613 });
      await refusedTurn(TRY_LATER);
      await refusedTurn(NO_SUCH_USER);
      await waitingMessage();
      composedAs = { uploadPublicId: UPLOAD };
      await turn();
      expect(await claimMarks()).toEqual([
        ['sent', false],
        ['no_answer', false],
        ['too_fast', true],
        ['try_later', true],
        ['person', true],
        ['attachment', true],
      ]);
    });

    it('holds the month only at the end of a save and of a late proof, not while her run moves on', async () => {
      const isMonthFree: boolean[] = [];
      harness = buildHarness({}, async () => {
        // Another session, as a claim of the account's next DM is.
        const rows = await operatorQuery`
          SELECT 1 FROM app.message_month_counts
          WHERE organization_id = ${organization.id} FOR UPDATE SKIP LOCKED`;
        const [all] = await operatorQuery<{ total: number }[]>`
          SELECT count(*)::int AS total FROM app.message_month_counts
          WHERE organization_id = ${organization.id}`;
        isMonthFree.push(rows.length === all?.total);
      });
      await waitingMessage();
      await refusedTurn(NO_SUCH_USER);
      await waitingMessage();
      await refusedTurn(TRY_LATER);
      await echo('mid.early');
      await turn();
      expect(isMonthFree).toEqual([true, true]);
      await expectMonth(1);
    });

    describe('a claim its worker left', () => {
      /** The real claim of a waiting message, whose worker is gone. */
      async function claimLeft({ isCallStarting }: { isCallStarting: boolean }) {
        const message = await waitingMessage();
        const monthPeriod = await counts.readMonthPeriod({ scope });
        const claim = await new InstagramSendGateService({ redis: null }).claimSend({
          scope,
          key: keyOf(message),
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
          hourLimit: 600,
          personHourLimit: null,
          monthPeriod,
          isCallStarting,
        });
        if (claim.kind !== 'claimed') throw new Error(claim.kind);
        await expectMonth(1);
        return { message, claim, monthPeriod };
      }

      async function repairStuckSends(): Promise<void> {
        await repairProcess().settleStuckSends({
          now: new Date(Date.now() + 10 * MINUTE),
          isBudgetSpent: () => false,
        });
      }

      it('whose call may have gone is `unknown`, in the month; a late "refused" changes nothing', async () => {
        const { message, claim, monthPeriod } = await claimLeft({ isCallStarting: true });
        await repairStuckSends();
        expect(await statusOf(message)).toBe('unknown');
        await expectMonth(1);
        const late = await harness.messageService.saveSendResult({
          scope,
          key: keyOf(message),
          attempt: claim.attempt,
          status: 'skipped',
          reason: 'person_error',
          instagramMessageId: null,
          errorCode: 100,
          errorSubcode: 2_534_014,
          resultGroup: 'person',
          httpStatus: 400,
          durationMilliseconds: 5,
          monthClaim: { attempt: claim.attempt, period: monthPeriod },
        });
        expect(late).toBeNull();
        await expectMonth(1);
      });

      it('whose call never began waits again, out of the month (with the fence; else `unknown`, in it)', async () => {
        const { message } = await claimLeft({ isCallStarting: false });
        await repairStuckSends();
        expect(await statusOf(message)).toBe(isOn ? 'waiting' : 'unknown');
        expect(await claimMarks()).toEqual([[null, isOn]]);
        await expectMonth(isOn ? 0 : 1);
      });

      it('never takes the month below zero', async () => {
        const { message, claim, monthPeriod } = await claimLeft({ isCallStarting: true });
        await operatorQuery`
          UPDATE app.message_month_counts SET count = 0 WHERE organization_id = ${organization.id}`;
        const saved = await harness.messageService.saveSendResult({
          scope,
          key: keyOf(message),
          attempt: claim.attempt,
          status: 'expired',
          reason: 'live_ended',
          instagramMessageId: null,
          errorCode: null,
          errorSubcode: null,
          resultGroup: 'live_ended',
          httpStatus: 400,
          durationMilliseconds: 5,
          monthClaim: { attempt: claim.attempt, period: monthPeriod },
        });
        expect(saved?.status).toBe('expired');
        await expectMonth(0);
      });
    });
  },
});
