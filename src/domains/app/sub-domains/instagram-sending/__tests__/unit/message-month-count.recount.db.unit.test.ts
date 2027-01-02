import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertInstagramConversation,
  insertInstagramConversationMessage,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  type InstagramOutgoingMessageFixtureRow,
  insertInstagramOutgoingMessage,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import { INSTAGRAM_SENDING_REPAIR_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import {
  getCachedMessageMonthCount,
  setCachedMessageMonthCount,
} from '@/domains/app/sub-domains/instagram-sending/message-month-count.cache.js';
import {
  MessageMonthCountRepository,
  type MessageQuotaPeriodKey,
} from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import { MessageMonthCountService } from '@/domains/app/sub-domains/instagram-sending/message-month-count.service.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { addMonths } from '@/domains/billing/sub-domains/subscription/subscription-period.util.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import { env } from '@/shared/config/env.config.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import {
  getOperatorDatabase,
  operatorQuery,
  waitForLockWait,
} from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { getPostgresErrorCode } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { createWorkerContainers } from '@/worker-containers.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** A team with one Instagram account, its automation and one contact. */
interface Team {
  organizationId: number;
  organizationPublicId: string;
  /** When its billing month began — off the 1st, so the two ways of counting use different rows. */
  periodStartsAt: Date;
  channelAccountId: number;
  automationId: number;
  contactId: number;
  scope: OrganizationPrincipalDatabaseScope;
}

/** The `YYYY-MM-DD` (UTC) of a time. */
function dateOf(time: Date): string {
  return time.toISOString().slice(0, 10);
}

/** The 1st of this month (the test organizations' time zone is UTC). */
function thisMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

/** The 1st of the month a time is in: the calendar row a period started then would carry. */
function calendarRowBefore(time: Date): string {
  return `${dateOf(time).slice(0, 7)}-01`;
}

/** A time about ten days ago whose day is not a 1st. */
function aboutTenDaysAgo(): Date {
  const time = new Date(Date.now() - 10 * DAY);
  return time.getUTCDate() === 1 ? new Date(time.getTime() - DAY) : time;
}

/**
 * The once-only recount of "DMs sent this month" (bug R4 #10): a team whose number had stopped shows
 * every DM really sent again, with the billing-period counters on and off.
 */
describe('the month recount from the DMs really sent (database)', () => {
  const enabled = env.BILLING_PERIOD_COUNTERS_ENABLED;
  let counts: MessageMonthCountService;
  let team: Team;

  async function createTeam(): Promise<Team> {
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const periodStartsAt = aboutTenDaysAgo();
    await operatorQuery`
      UPDATE tenancy.organizations SET created_at = ${periodStartsAt.toISOString()}::timestamptz
      WHERE id = ${organization.id}`;
    const account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    return {
      organizationId: organization.id,
      organizationPublicId: organization.public_id,
      periodStartsAt,
      channelAccountId: account.channel_account_id,
      automationId: automation.id,
      contactId: contact.id,
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
    };
  }

  /** `count` message rows of the team, ten of a run; `sent` now unless said otherwise. */
  async function insertMessages({
    of = team,
    count,
    ...overrides
  }: { of?: Team; count: number } & Partial<InstagramOutgoingMessageFixtureRow>) {
    const messages: InstagramOutgoingMessageFixtureRow[] = [];
    let run: Awaited<ReturnType<typeof insertAutomationRun>> | undefined;
    for (let index = 0; index < count; index += 1) {
      if (run === undefined || index % 10 === 0) {
        run = await insertAutomationRun({
          organizationId: of.organizationId,
          automationId: of.automationId,
          contactId: of.contactId,
          isOpenKeyLeftOut: true,
          once_key: `dm:recount-${crypto.randomUUID()}`,
        });
      }
      messages.push(
        await insertInstagramOutgoingMessage({
          run,
          channelAccountId: of.channelAccountId,
          message_number: (index % 10) + 1,
          status: 'sent',
          reason: null,
          sent_at: new Date(),
          ...overrides,
        }),
      );
    }
    return messages;
  }

  /** The team's stored count in one row, as the bug left it. */
  async function storeCount({
    of = team,
    periodStart,
    count,
    updatedAt = new Date(),
  }: {
    of?: Team;
    periodStart: string;
    count: number;
    updatedAt?: Date;
  }): Promise<void> {
    await operatorQuery`
      INSERT INTO app.message_month_counts (organization_id, period_start, slot, count, updated_at)
      VALUES (${of.organizationId}, ${periodStart}, ${of.channelAccountId % 16}, ${count},
        ${updatedAt.toISOString()}::timestamptz)`;
  }

  /** Every count row of the team, as `<period>:<slot>` → count. */
  async function storedCounts(of = team): Promise<Record<string, number>> {
    const rows = await operatorQuery<{ period_start: string; slot: number; count: number }[]>`
      SELECT period_start::text, slot, count FROM app.message_month_counts
      WHERE organization_id = ${of.organizationId}`;
    return Object.fromEntries(rows.map((row) => [`${row.period_start}:${row.slot}`, row.count]));
  }

  /** One recount: what it added and took out, `null` when it did not run. */
  const recountBoth = (of = team) =>
    counts.recountMonth({
      scope: of.scope,
      organizationId: of.organizationId,
      runInDatabaseSlot: (callback) => callback(),
    });
  /** The DMs a recount added, having taken none out. */
  const addedBy = (result: Awaited<ReturnType<typeof recountBoth>>): number | null => {
    expect(result?.removedCount ?? 0).toBe(0);
    return result?.addedCount ?? null;
  };
  const recount = async (of = team) => addedBy(await recountBoth(of));
  /** What Billing shows. */
  const shown = async (of = team) =>
    (await counts.readMonthFromDatabase({ scope: of.scope, organizationId: of.organizationId }))
      .used;
  /** The row the current way of counting reads. */
  const currentRow = (of = team) =>
    env.BILLING_PERIOD_COUNTERS_ENABLED ? dateOf(of.periodStartsAt) : thisMonth();

  beforeEach(async () => {
    await cleanupDatabase();
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    counts = createWorkerContainers().appDomain.messageMonthCountService;
    team = await createTeam();
  });
  afterEach(() => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = enabled;
  });

  it.each([true, false])(
    'shows the DMs really sent where the number stopped, and a second run changes nothing (billing periods %s)',
    async (isByBillingPeriod) => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = isByBillingPeriod;
      await insertMessages({ count: 22 });
      await storeCount({ periodStart: currentRow(), count: 10 });
      expect(await shown()).toBe(10);
      // The copy the meter reads first.
      await setCachedMessageMonthCount({
        organizationPublicId: team.organizationPublicId,
        month: { monthStart: currentRow(), resetsOn: '2099-01-01', used: 10 },
      });

      expect(await recount()).toBe(12);
      expect(await shown()).toBe(22);
      expect(await getCachedMessageMonthCount(team.organizationPublicId)).toBeNull();

      const stored = await storedCounts();
      await insertMessages({ count: 1 });
      expect(await recount()).toBeNull();
      expect(await storedCounts()).toEqual(stored);
    },
  );

  it.each([true, false])(
    'counts the next DM after the recount exactly once (billing periods %s)',
    async (isByBillingPeriod) => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = isByBillingPeriod;
      await insertMessages({ count: 22 });
      await storeCount({ periodStart: currentRow(), count: 10 });
      await recount();
      const [waiting] = await insertMessages({ count: 1, status: 'waiting', sent_at: null });

      expect((await claim(waiting!)).kind).toBe('claimed');
      expect(await shown()).toBe(23);
    },
  );

  /** The send's own claim of one message (its DM counted in the same commit). */
  async function claim(message: InstagramOutgoingMessageFixtureRow) {
    return new InstagramSendGateService({ redis: null }).claimSend({
      scope: team.scope,
      key: {
        organizationId: team.organizationId,
        publicId: message.public_id,
        automationRunStartedAt: message.automation_run_started_at,
      },
      lane: 'fast',
      channel: 'direct',
      countGroup: 'fast',
      hourLimit: 10_000,
      personHourLimit: null,
      monthPeriod: await counts.readMonthPeriod({ scope: team.scope }),
    });
  }

  it('counts the DMs sent, on their way or with no clear answer, and none put back, ended or not a DM', async () => {
    await storeCount({ periodStart: currentRow(), count: 0 });
    await insertMessages({ count: 3 });
    await insertMessages({
      count: 1,
      status: 'sending',
      sent_at: null,
      sending_at: new Date(),
    });
    await insertMessages({ count: 1, status: 'unknown', reason: 'worker_lost', sent_at: null });
    // Put back after a claim whose DM never left, and the ends that sent nothing.
    await insertMessages({ count: 1, status: 'waiting', sent_at: null, connection_failures: 1 });
    await insertMessages({
      count: 1,
      status: 'failed',
      reason: 'attachment_failed',
      sent_at: null,
    });
    await insertMessages({ count: 1, status: 'skipped', reason: 'window_closed', sent_at: null });
    await insertMessages({
      count: 1,
      status: 'cancelled',
      reason: 'cancelled_by_owner',
      sent_at: null,
    });
    // A public reply is no DM.
    await insertMessages({
      count: 1,
      message_type: 'public_reply',
      message_number: null,
      lane: 'reply',
      channel: 'comment_reply',
      is_counted_as_direct_message: false,
    });

    expect(await recount()).toBe(5);
    expect(await shown()).toBe(5);
  });

  it('counts a question asked again twice, and a DM whose message row is already deleted', async () => {
    await storeCount({ periodStart: currentRow(), count: 0 });
    const conversation = await insertInstagramConversation({
      organizationId: team.organizationId,
      channelAccountId: team.channelAccountId,
      contactId: team.contactId,
    });
    const copy = (outgoingMessageId: number, sentAt = new Date()) =>
      insertInstagramConversationMessage({
        conversation,
        sentAt,
        senderType: 'automation',
        overrides: { instagram_outgoing_message_id: outgoingMessageId },
      });
    const [askedAgain] = await insertMessages({ count: 1, asks: 1 });
    await copy(askedAgain!.id);
    await copy(askedAgain!.id);
    // Its week part went; only the conversation's copy tells of it.
    await copy(987_654_321);
    // The person's own message and one of the last billing month are no DM of this one.
    await insertInstagramConversationMessage({ conversation, sentAt: new Date() });
    await copy(987_654_322, new Date(team.periodStartsAt.getTime() - HOUR));

    expect(await recount()).toBe(3);
  });

  it('starts at the exact start of the billing month, and never lowers a count', async () => {
    await insertMessages({
      count: 4,
      sent_at: new Date(team.periodStartsAt.getTime() - 60_000),
    });
    await insertMessages({
      count: 2,
      sent_at: new Date(team.periodStartsAt.getTime() + 60_000),
    });
    await storeCount({ periodStart: currentRow(), count: 1 });
    expect(await recount()).toBe(1);
    expect(await shown()).toBe(2);

    const erased = await createTeam();
    await storeCount({ of: erased, periodStart: currentRow(erased), count: 9 });
    await insertMessages({ of: erased, count: 3 });
    expect(await recount(erased)).toBe(0);
    expect(await shown(erased)).toBe(9);
  });

  describe.each([true, false])(
    'a DM Instagram refused whose count was never given back (billing periods %s)',
    (isByBillingPeriod) => {
      beforeEach(() => {
        env.BILLING_PERIOD_COUNTERS_ENABLED = isByBillingPeriod;
      });

      /** One counted DM that ended so, its claims' result groups oldest first. */
      async function endedMessage({
        status = 'skipped',
        reason = 'person_error',
        groups = ['person'],
        startedAt = new Date(Date.now() - 10_000),
        ownerRetryAfter = null,
        isMonthCountReturned = false,
      }: {
        status?: string;
        reason?: string | null;
        groups?: string[];
        startedAt?: Date;
        /** The owner pressed Retry after that many of its claims. */
        ownerRetryAfter?: number | null;
        /** Refused by this release: the save gave the count back and marked the attempt. */
        isMonthCountReturned?: boolean;
      } = {}): Promise<void> {
        const [message] = await insertMessages({
          count: 1,
          status,
          reason,
          sent_at: status === 'sent' ? new Date() : null,
          owner_retry_at:
            ownerRetryAfter === null
              ? null
              : new Date(startedAt.getTime() + ownerRetryAfter * 10 - 5),
        });
        for (const [index, resultGroup] of groups.entries()) {
          await insertAttempt({
            message: message!,
            startedAt: new Date(startedAt.getTime() + index * 10),
            resultGroup,
            isMonthCountReturned,
          });
        }
      }

      /** Recounts `stored`, says what changed, and that a second run changes nothing. */
      async function recountStored(stored: number) {
        await storeCount({ periodStart: currentRow(), count: stored });
        const changed = await recountBoth();
        const month = await shown();
        expect(await recountBoth()).toBeNull();
        expect(await shown()).toBe(month);
        return { ...changed, month };
      }

      it('is taken out: 3 stored, 2 sent and 1 refused → 2', async () => {
        await insertMessages({ count: 2 });
        await endedMessage();
        await setCachedMessageMonthCount({
          organizationPublicId: team.organizationPublicId,
          month: { monthStart: currentRow(), resetsOn: '2099-01-01', used: 3 },
        });
        expect(await recountStored(3)).toEqual({ addedCount: 0, removedCount: 1, month: 2 });
        expect(await getCachedMessageMonthCount(team.organizationPublicId)).toBeNull();
      });

      it('leaves what nothing on record explains: 9 stored, 3 sent → 9, and → 8 with 1 refused', async () => {
        await insertMessages({ count: 3 });
        expect(await recountStored(9)).toEqual({ addedCount: 0, removedCount: 0, month: 9 });
        team = await createTeam();
        await insertMessages({ count: 3 });
        await endedMessage();
        expect(await recountStored(9)).toEqual({ addedCount: 0, removedCount: 1, month: 8 });
      });

      it('never goes under the DMs found: 1 stored, 4 sent, 1 refused → 4; 3 stored, 2 sent, 5 refused → 2', async () => {
        await insertMessages({ count: 4 });
        await endedMessage();
        expect(await recountStored(1)).toEqual({ addedCount: 3, removedCount: 0, month: 4 });
        team = await createTeam();
        await insertMessages({ count: 2 });
        for (let index = 0; index < 5; index += 1) await endedMessage();
        expect(await recountStored(3)).toEqual({ addedCount: 0, removedCount: 1, month: 2 });
      });

      it.each([
        ['refused by this release, which gave its count back', { isMonthCountReturned: true }],
        [
          'sent, by the answer that it already was',
          { status: 'sent', reason: null, groups: ['try_later', 'already_sent_first'] },
        ],
        [
          'sent by such an answer, asked again and skipped while it waited',
          { reason: 'window_closed', groups: ['try_later', 'already_sent_first'] },
        ],
        [
          'put back, then cancelled',
          { status: 'cancelled', reason: 'cancelled_by_owner', groups: ['too_fast'] },
        ],
        [
          'put back, then expired while it waited',
          { status: 'expired', reason: 'expired', groups: ['try_later'] },
        ],
        ['skipped before its call', { reason: 'window_closed', groups: ['never_connected'] }],
        [
          'its file refused',
          { status: 'failed', reason: 'attachment_failed', groups: ['attachment'] },
        ],
        ['never claimed', { reason: 'window_closed', groups: [] }],
        ['claimed before the month', { startedAt: new Date(Date.now() - 40 * DAY) }],
      ])('is not one %s: its count went back, or was never there', async (_label, message) => {
        await insertMessages({ count: 2 });
        await endedMessage(message);
        expect(await recountStored(3)).toEqual({ addedCount: 0, removedCount: 0, month: 3 });
      });

      it('is one after a put-back, or as its last try-later', async () => {
        await insertMessages({ count: 2 });
        await endedMessage({ groups: ['too_fast', 'person'] });
        await endedMessage({ status: 'failed', reason: 'tries_used_up', groups: ['try_later'] });
        expect(await recountStored(4)).toEqual({ addedCount: 0, removedCount: 2, month: 2 });
      });

      it('is one for each claim refused, whatever the owner’s retry of it ended in', async () => {
        await insertMessages({ count: 1 });
        const sent = { status: 'sent', reason: null, ownerRetryAfter: 1 };
        await endedMessage({ ...sent, groups: ['bad_text', 'sent'] });
        // Its last try-later before the press failed it; the ones before had put it back.
        await endedMessage({
          ...sent,
          ownerRetryAfter: 2,
          groups: ['try_later', 'try_later', 'sent'],
        });
        await endedMessage({ groups: ['wrong_permission', 'person'], ownerRetryAfter: 1 });
        // Stored: 3 sent, and the 1, 1 and 2 claims refused.
        expect(await recountStored(7)).toEqual({ addedCount: 0, removedCount: 4, month: 3 });
      });

      it('is one as "already sent" to another answer than ours', async () => {
        await insertMessages({ count: 2 });
        await endedMessage({ reason: 'duplicate', groups: ['already_sent_first'] });
        expect(await recountStored(3)).toEqual({ addedCount: 0, removedCount: 1, month: 2 });
      });

      it('is looked for once: a recount for the other way of counting takes nothing out', async () => {
        await insertMessages({ count: 2 });
        await endedMessage();
        await recountStored(3);
        env.BILLING_PERIOD_COUNTERS_ENABLED = !isByBillingPeriod;
        await storeCount({ periodStart: currentRow(), count: 3 });
        expect(await recountBoth()).toEqual({
          addedCount: 0,
          removedCount: 0,
        });
        expect(await shown()).toBe(3);
      });
    },
  );

  it('takes a refused DM out of the count a paid period carries in', async () => {
    // Refused in the Free window; the paid period has no row yet and takes the Free one's count.
    await insertMessages({ count: 2, sent_at: new Date(team.periodStartsAt.getTime() + HOUR) });
    const [refused] = await insertMessages({
      count: 1,
      status: 'skipped',
      reason: 'person_error',
      sent_at: null,
    });
    await insertAttempt({
      message: refused!,
      startedAt: new Date(Date.now() - 5 * DAY),
      resultGroup: 'person',
    });
    const freeRow = currentRow();
    await storeCount({ periodStart: freeRow, count: 3 });
    const paidSince = new Date(Date.now() - DAY);
    await subscribe({ createdAt: paidSince, periodStart: paidSince });

    expect(await recountBoth()).toEqual({ addedCount: 2, removedCount: 0 });
    expect(await shown()).toBe(2);
  });

  it('keeps two organizations apart', async () => {
    const other = await createTeam();
    await insertMessages({ count: 7 });
    await insertMessages({ of: other, count: 3 });
    await storeCount({ periodStart: currentRow(), count: 2 });
    await storeCount({ of: other, periodStart: currentRow(other), count: 1 });

    expect(await recount()).toBe(5);
    expect(await shown()).toBe(7);
    expect(await shown(other)).toBe(1);
    expect(await recount(other)).toBe(2);
    expect(await shown(other)).toBe(3);
  });

  it('takes no DM of the last billing month, whatever the old worker left in the calendar row', async () => {
    // Paid for months: this period follows the last one, and the calendar row was counted into last.
    const lastStart = new Date(team.periodStartsAt);
    // A 29th to 31st may not exist in the month before.
    lastStart.setUTCDate(Math.min(lastStart.getUTCDate(), 28));
    lastStart.setUTCMonth(lastStart.getUTCMonth() - 1);
    await createOrganizationAt(new Date(lastStart.getTime() - 100 * DAY));
    await subscribe({ createdAt: lastStart, periodStart: team.periodStartsAt });
    await storeCount({
      periodStart: dateOf(lastStart),
      count: 6,
      updatedAt: new Date(team.periodStartsAt.getTime() - DAY),
    });
    await storeCount({ periodStart: `${dateOf(team.periodStartsAt).slice(0, 7)}-01`, count: 8 });
    await storeCount({
      periodStart: dateOf(team.periodStartsAt),
      count: 1,
      updatedAt: new Date(team.periodStartsAt.getTime() + HOUR),
    });
    await insertMessages({ count: 6, sent_at: new Date(team.periodStartsAt.getTime() - HOUR) });
    await insertMessages({ count: 2 });
    expect(await recount()).toBe(1);
    expect(await shown()).toBe(2);
  });

  /** Moves the team's sign-up. */
  async function createOrganizationAt(createdAt: Date): Promise<void> {
    await operatorQuery`
      UPDATE tenancy.organizations SET created_at = ${createdAt.toISOString()}::timestamptz
      WHERE id = ${team.organizationId}`;
  }

  /** One subscription row of the team, as Stripe's webhooks leave it. */
  async function subscribe({
    createdAt,
    periodStart = createdAt,
    trialEnd = null,
    endedAt = null,
  }: {
    createdAt: Date;
    periodStart?: Date;
    trialEnd?: Date | null;
    endedAt?: Date | null;
  }): Promise<void> {
    const plan = await createTestPlan();
    const subscription = await createTestSubscription({
      organizationId: team.organizationId,
      planId: plan.id,
      status: endedAt === null ? 'ACTIVE' : 'CANCELED',
    });
    await getOperatorDatabase()
      .update(subscriptions)
      .set({
        created_at: createdAt,
        current_period_start: periodStart,
        current_period_end: new Date(periodStart.getTime() + 30 * DAY),
        trial_end: trialEnd,
        canceled_at: endedAt,
        last_stripe_event_created_at: endedAt,
      })
      .where(eq(subscriptions.id, subscription.id));
  }

  describe('a billing month that carried others in', () => {
    /** Days back, all moved one day further when one of them would be a 1st. */
    let shiftDays: number;
    const daysAgo = (days: number) => new Date(Date.now() - (days + shiftDays) * DAY);
    /** `count` DMs sent `days` ago, a bit after that day's change. */
    const sendAt = (days: number, count: number) =>
      insertMessages({ count, sent_at: new Date(daysAgo(days).getTime() + HOUR) });
    const store = (days: number, count: number, updatedDaysAgo: number) =>
      storeCount({
        periodStart: dateOf(daysAgo(days)),
        count,
        updatedAt: new Date(daysAgo(updatedDaysAgo).getTime() + 2 * HOUR),
      });

    beforeEach(() => {
      shiftDays = 0;
      while ([12, 10, 8, 6, 4, 3].some((days) => daysAgo(days).getUTCDate() === 1)) shiftDays += 1;
    });

    /** Free from 12 days ago (5 DMs), a trial from 8 (7 DMs), paid from 4 (3 DMs): 15 in all. */
    async function signUpTryAndPay(): Promise<void> {
      // Signed up a month before: the first Free window's DMs belong to no later month.
      const signUp = addMonths({ base: daysAgo(12), months: -1 });
      await createOrganizationAt(signUp);
      await insertMessages({ count: 9, sent_at: new Date(signUp.getTime() + DAY) });
      await subscribe({ createdAt: daysAgo(8), trialEnd: daysAgo(4), periodStart: daysAgo(4) });
      await sendAt(12, 5);
      await sendAt(8, 7);
      await sendAt(4, 3);
    }

    it.each([
      { stoppedDuring: 'Free', free: 2, trial: 9, paid: 12 },
      { stoppedDuring: 'the trial', free: 5, trial: 7, paid: 10 },
      { stoppedDuring: 'paid', free: 5, trial: 12, paid: 13 },
      { stoppedDuring: 'nothing', free: 5, trial: 12, paid: 15 },
    ])(
      'Free, then a trial, then paid, stopped during $stoppedDuring: shows all 15',
      async ({ free, trial, paid }) => {
        await signUpTryAndPay();
        await store(12, free, 12);
        await store(8, trial, 8);
        await store(4, paid, 4);
        expect(await recount()).toBe(15 - paid);
        expect(await shown()).toBe(15);
      },
    );

    it('the same path with only the calendar row the old worker counted into', async () => {
      await signUpTryAndPay();
      await storeCount({ periodStart: thisMonth(), count: 24 });
      expect(await recount()).toBe(15);
      expect(await shown()).toBe(15);
    });

    /** Free from 12 days ago (5 DMs), paid from 10 (4 DMs), cancelled at once 6 days ago. */
    async function cancelAtOnce(): Promise<void> {
      await createOrganizationAt(daysAgo(12));
      await subscribe({ createdAt: daysAgo(10), endedAt: daysAgo(6) });
      await sendAt(12, 5);
      await sendAt(10, 4);
      await store(12, 5, 12);
      await store(10, 9, 10);
    }

    it('cancelled at once and back on Free: none of the paid DMs', async () => {
      await cancelAtOnce();
      await sendAt(6, 3);
      expect(await recount()).toBe(3);
      expect(await shown()).toBe(8);
    });

    it('cancelled, then subscribed again: the Free DMs in between carry, the cancelled ones do not', async () => {
      await cancelAtOnce();
      await sendAt(6, 3);
      await operatorQuery`
        UPDATE app.message_month_counts SET count = 8, updated_at = ${daysAgo(5).toISOString()}::timestamptz
        WHERE organization_id = ${team.organizationId} AND period_start = ${dateOf(daysAgo(12))}`;
      await subscribe({ createdAt: daysAgo(3) });
      await sendAt(3, 6);
      await store(3, 10, 3);
      expect(await recount()).toBe(4);
      expect(await shown()).toBe(14);
    });

    it('cancelled, then subscribed again with no DM in between: the cancelled month carries', async () => {
      await cancelAtOnce();
      await subscribe({ createdAt: daysAgo(3) });
      await sendAt(3, 6);
      await store(3, 11, 3);
      expect(await recount()).toBe(4);
      expect(await shown()).toBe(15);
    });
  });

  it('starts the next billing month at 0', async () => {
    await insertMessages({ count: 22 });
    // The old worker's row, then the number that stopped.
    await storeCount({ periodStart: thisMonth(), count: 22 });
    await storeCount({
      periodStart: currentRow(),
      count: 10,
      updatedAt: new Date(Date.now() - DAY),
    });
    await recount();
    expect(await shown()).toBe(22);

    const current = (await counts.readMonthPeriod({ scope: team.scope }))!;
    for (const carry of ['calendar_month', 'previous_period'] as const) {
      const next: MessageQuotaPeriodKey = {
        startDate: current.endDate,
        endDate: '2099-01-01',
        carry,
      };
      const month = await inScope(() =>
        new MessageMonthCountRepository().readMonth(team.organizationId, next),
      );
      expect(month?.used).toBe(0);
    }
  });

  it('recounts once more after the way of counting is switched, back and forth', async () => {
    await insertMessages({ count: 5 });
    await storeCount({ periodStart: thisMonth(), count: 5 });
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    expect(await recount()).toBe(0);
    expect(await shown()).toBe(5);

    // On: the period row (carried from the calendar month's when it holds the period's start).
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    expect(await recount()).not.toBeNull();
    expect(await shown()).toBe(5);
    await insertMessages({ count: 3 });
    await storeAdd(3);
    expect(await shown()).toBe(8);

    // Off again: the calendar row missed those 3; on again: the period row missed the next 2.
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    expect(await shown()).toBe(5);
    expect(await recount()).toBe(3);
    expect(await shown()).toBe(8);
    await insertMessages({ count: 2 });
    await storeAdd(2);
    env.BILLING_PERIOD_COUNTERS_ENABLED = true;
    expect(await recount()).toBe(2);
    expect(await shown()).toBe(10);
  });

  /** Counts `count` DMs as the claim does, into the current row. */
  async function storeAdd(count: number): Promise<void> {
    await counts.addMessages({
      scope: team.scope,
      organizationId: team.organizationId,
      channelAccountId: team.channelAccountId,
      count,
    });
  }

  it('neither loses nor doubles a claim that commits while the recount runs', async () => {
    await insertMessages({ count: 22 });
    await storeCount({ periodStart: currentRow(), count: 10 });
    const [waiting] = await insertMessages({ count: 1, status: 'waiting', sent_at: null });
    const period = await counts.readMonthPeriod({ scope: team.scope });
    let commitClaim: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      commitClaim = resolve;
    });
    let claimWritten: () => void = () => undefined;
    const written = new Promise<void>((resolve) => {
      claimWritten = resolve;
    });
    // The claim's two writes, its commit held back.
    const claimUnit = getOperatorDatabase().transaction(async (transaction) => {
      await transaction.execute(sql`
        UPDATE app.instagram_outgoing_messages SET status = 'sending', sending_at = now(), updated_at = now()
        WHERE organization_id = ${team.organizationId} AND id = ${waiting!.id}`);
      await new MessageMonthCountRepository(
        transaction as unknown as RequestScopedPostgresDatabase,
      ).addToMonth({
        organizationId: team.organizationId,
        channelAccountId: team.channelAccountId,
        count: 1,
        period,
      });
      claimWritten();
      await held;
    });
    await written;
    const recounted = recount();
    await waitForLockWait({
      tableName: 'message_month_counts',
      failureMessage: 'the recount never waited for the claim',
    });
    commitClaim();
    await claimUnit;

    expect(await recounted).toBe(12);
    expect(await shown()).toBe(23);
  });

  /** A recount that runs `beforeRead` in its unit right before it reads the DMs. */
  async function recountWith(beforeRead: () => Promise<unknown>): Promise<number | null> {
    class ObservedRepository extends MessageMonthCountRepository {
      override async readRecount(
        options: Parameters<MessageMonthCountRepository['readRecount']>[0],
      ) {
        await beforeRead();
        return super.readRecount(options);
      }
    }
    const service = new MessageMonthCountService(
      new ObservedRepository(),
      createWorkerContainers().billingDomain.subscriptionService,
    );
    return addedBy(
      await service.recountMonth({
        scope: team.scope,
        organizationId: team.organizationId,
        runInDatabaseSlot: (callback) => callback(),
      }),
    );
  }

  /** The recount's own unit runs `query`. */
  const inRecountUnit = (query: ReturnType<typeof sql>) =>
    withAppDatabaseContext({
      scope: team.scope,
      callback: (databaseHandle) => databaseHandle.execute(query),
    });

  it('gives its statements 30 s at most, not the 5 minutes of a worker', async () => {
    await insertMessages({ count: 3 });
    await storeCount({ periodStart: currentRow(), count: 1 });
    let limit: unknown;
    const added = await recountWith(async () => {
      limit = (await inRecountUnit(sql`SELECT current_setting('statement_timeout') AS value`))
        .rows[0]?.value;
    });
    expect(added).toBe(2);
    expect(limit).toBe('30s');
  });

  it('ends within 2 s a recount that holds the rows of a period it opened, and leaves none of them', async () => {
    await insertMessages({ count: 3 });
    const error = await recountWith(() => inRecountUnit(sql`SELECT pg_sleep(4)`)).catch(
      (reason: unknown) => reason,
    );
    expect(getPostgresErrorCode(error)).toBe('57014');
    expect(await storedCounts()).toEqual({});

    // Still due: the next recount brings the DMs in.
    expect(await recount()).toBe(3);
  });

  it('is exact with real claims and a second recount running beside it', async () => {
    await insertMessages({ count: 12 });
    await storeCount({ periodStart: currentRow(), count: 4 });
    const waiting = await insertMessages({
      count: 8,
      status: 'waiting',
      sent_at: null,
      lane: 'slow',
      channel: 'private_reply',
    });
    const monthPeriod = await counts.readMonthPeriod({ scope: team.scope });
    const gate = new InstagramSendGateService({ redis: null });
    const [first, second, ...claims] = await Promise.all([
      recount(),
      recount(),
      ...waiting.map((message) =>
        gate.claimSend({
          scope: team.scope,
          key: {
            organizationId: team.organizationId,
            publicId: message.public_id,
            automationRunStartedAt: message.automation_run_started_at,
          },
          lane: 'slow',
          channel: 'private_reply',
          countGroup: 'open',
          hourLimit: 10_000,
          personHourLimit: null,
          monthPeriod,
        }),
      ),
    ]);
    expect([first, second].filter((added) => added !== null)).toEqual([8]);
    expect(claims.map((answer) => (answer as { kind: string }).kind)).toEqual(
      waiting.map(() => 'claimed'),
    );
    expect(await shown()).toBe(20);
  });

  describe('a period with no row yet, its carry still to come', () => {
    /** A promise and what fulfils it. */
    function signal() {
      let fire: () => void = () => undefined;
      const fired = new Promise<void>((resolve) => {
        fire = resolve;
      });
      return { fire, fired };
    }

    /** 10 DMs on Free (stored, in the slot of `sentFrom`), then a plan bought today; no row for it. */
    async function boughtToday(sentFrom = team.channelAccountId): Promise<void> {
      const boughtAt = new Date(Date.now() - HOUR);
      await subscribe({ createdAt: boughtAt });
      await insertMessages({
        count: 10,
        channel_account_id: sentFrom,
        sent_at: new Date(boughtAt.getTime() - HOUR),
      });
      await storeCount({
        of: { ...team, channelAccountId: sentFrom },
        periodStart: dateOf(team.periodStartsAt),
        count: 10,
        updatedAt: new Date(boughtAt.getTime() - HOUR),
      });
    }

    /** One unit open until told to commit, after `write` (and `more`, when asked) ran in it. */
    async function openUnit({
      write,
      more = () => Promise.resolve(),
    }: {
      write: (repository: MessageMonthCountRepository, unit: SqlRunner) => Promise<unknown>;
      more?: (repository: MessageMonthCountRepository) => Promise<unknown>;
    }) {
      const written = signal();
      const goOn = signal();
      const commit = signal();
      const wroteMore = signal();
      const committed = getOperatorDatabase().transaction(async (transaction) => {
        const repository = new MessageMonthCountRepository(
          transaction as unknown as RequestScopedPostgresDatabase,
        );
        await write(repository, transaction);
        written.fire();
        await goOn.fired;
        await more(repository);
        wroteMore.fire();
        await commit.fired;
      });
      await Promise.race([written.fired, committed]);
      return {
        committed,
        commit: () => {
          goOn.fire();
          commit.fire();
        },
        goOn: goOn.fire,
        wroteMore: wroteMore.fired,
      };
    }
    type SqlRunner = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

    /** The claim's own write of its message. */
    const claimMessage = (unit: SqlRunner, messageId: number) =>
      unit.execute(sql`
        UPDATE app.instagram_outgoing_messages
        SET status = 'sending', sending_at = now(), updated_at = now()
        WHERE organization_id = ${team.organizationId} AND id = ${messageId}`);

    /** The recount again until it is done, as the duty's next minutes do. */
    async function recountUntilDone(): Promise<number> {
      for (let round = 0; round < 5; round += 1) {
        const added = await recount();
        if (added !== null) return added;
      }
      throw new Error('the recount never finished');
    }

    it('a claim that already carried and is still open: the carried DMs count once', async () => {
      await boughtToday();
      const [waiting] = await insertMessages({ count: 1, status: 'waiting', sent_at: null });
      const period = await counts.readMonthPeriod({ scope: team.scope });
      const claimUnit = await openUnit({
        write: async (repository, unit) => {
          await claimMessage(unit, waiting!.id);
          await repository.addToMonth({
            organizationId: team.organizationId,
            channelAccountId: team.channelAccountId,
            count: 1,
            period,
          });
        },
      });
      const recounted = recount();
      await waitForLockWait({
        tableName: 'message_month_counts',
        failureMessage: 'the recount never waited for the claim',
      });
      claimUnit.commit();
      await claimUnit.committed;
      if ((await recounted) === null) await recountUntilDone();
      expect(await shown()).toBe(11);
    });

    it("gives way to a claim that wants a row of the recount's while it holds its carry", async () => {
      // The carry's row is the last slot, the claim's own the first: the recount holds the first.
      await boughtToday(15);
      const [waiting] = await insertMessages({
        count: 1,
        status: 'waiting',
        sent_at: null,
        channel_account_id: 16,
      });
      const period = (await counts.readMonthPeriod({ scope: team.scope }))!;
      const claimUnit = await openUnit({
        write: async (repository, unit) => {
          await unit.execute(sql`SELECT set_config('lock_timeout', '1s', true)`);
          await claimMessage(unit, waiting!.id);
          await repository.carryPreviousPeriodInto({
            organizationId: team.organizationId,
            period,
          });
        },
        more: (repository) =>
          repository.addToMonth({
            organizationId: team.organizationId,
            channelAccountId: 16,
            count: 1,
            period,
          }),
      });
      const recounted = recount();
      await waitForLockWait({
        tableName: 'message_month_counts',
        failureMessage: 'the recount never waited for the claim',
      });
      claimUnit.goOn();
      await claimUnit.wroteMore;
      claimUnit.commit();
      await claimUnit.committed;
      expect(await recounted).toBeNull();
      await recountUntilDone();
      expect(await shown()).toBe(11);
    });

    it('a meter read that carried and is still open: the carried DMs count once', async () => {
      await boughtToday();
      const period = await counts.readMonthPeriod({ scope: team.scope });
      const reading = await openUnit({
        write: (repository) => repository.readMonth(team.organizationId, period),
      });
      const recounted = recount();
      await waitForLockWait({
        tableName: 'message_month_counts',
        failureMessage: 'the recount never waited for the read',
      });
      reading.commit();
      await reading.committed;
      if ((await recounted) === null) await recountUntilDone();
      expect(await shown()).toBe(10);
    });

    /** A recount whose commit waits: every write made, nothing visible yet. */
    async function openRecount() {
      const written = signal();
      const commit = signal();
      class HeldRepository extends MessageMonthCountRepository {
        override async markRecounted(
          options: Parameters<MessageMonthCountRepository['markRecounted']>[0],
        ): Promise<void> {
          await super.markRecounted(options);
          written.fire();
          await commit.fired;
        }
      }
      const service = new MessageMonthCountService(
        new HeldRepository(),
        createWorkerContainers().billingDomain.subscriptionService,
      );
      const recounted = service
        .recountMonth({
          scope: team.scope,
          organizationId: team.organizationId,
          runInDatabaseSlot: (callback) => callback(),
        })
        .then(addedBy);
      await Promise.race([written.fired, recounted]);
      return { recounted, commit: commit.fire };
    }

    it.each(['a meter read', 'a claim'] as const)(
      '%s that comes while the recount is open, or after it, carries nothing again',
      async (comer) => {
        // Paid for months: nothing carries. The old worker's calendar row would be taken for a carry.
        await createOrganizationAt(new Date(Date.now() - 200 * DAY));
        const paidSince = new Date(team.periodStartsAt);
        paidSince.setUTCDate(Math.min(paidSince.getUTCDate(), 28));
        paidSince.setUTCMonth(paidSince.getUTCMonth() - 1);
        await subscribe({ createdAt: paidSince, periodStart: team.periodStartsAt });
        await storeCount({
          periodStart: dateOf(paidSince),
          count: 6,
          updatedAt: new Date(team.periodStartsAt.getTime() - DAY),
        });
        await storeCount({ periodStart: calendarRowBefore(team.periodStartsAt), count: 8 });
        await insertMessages({ count: 2 });
        // In another slot than the calendar row's: nothing of the recount's own rows is in its way.
        await operatorQuery`
          UPDATE app.message_month_counts SET slot = (slot + 1) % 16
          WHERE organization_id = ${team.organizationId}`;
        const come = () => (comer === 'a claim' ? storeAdd(1) : shown());

        const open = await openRecount();
        const coming = come();
        try {
          await waitForLockWait({
            tableName: 'message_month_counts',
            failureMessage: `${comer} never waited for the recount`,
          });
        } finally {
          open.commit();
        }
        expect(await open.recounted).toBe(2);
        await coming;
        await come();
        expect(await shown()).toBe(comer === 'a claim' ? 4 : 2);
      },
    );

    it('the switch-on cutover: the calendar month counts once beside an open claim', async () => {
      const { cutoverMonth } = await cutOverToday();
      const [waiting] = await insertMessages({ count: 1, status: 'waiting', sent_at: null });
      const period = await counts.readMonthPeriod({ scope: team.scope });
      expect(period?.carry).toBe('calendar_month');
      const claimUnit = await openUnit({
        write: async (repository, unit) => {
          await claimMessage(unit, waiting!.id);
          await repository.addToMonth({
            organizationId: team.organizationId,
            channelAccountId: team.channelAccountId,
            count: 1,
            period,
          });
        },
      });
      const recounted = recount();
      await waitForLockWait({
        tableName: 'message_month_counts',
        failureMessage: 'the recount never waited for the claim',
      });
      claimUnit.commit();
      await claimUnit.committed;
      if ((await recounted) === null) await recountUntilDone();
      expect(await shown()).toBe(11);
      expect((await storedCounts())[`${cutoverMonth}:${team.channelAccountId % 16}`]).toBe(10);
    });

    /** The calendar month's row of the time before the switch, 10 DMs of this period in it. */
    async function cutOverToday(): Promise<{ cutoverMonth: string }> {
      const cutoverMonth = calendarRowBefore(team.periodStartsAt);
      await insertMessages({ count: 10, sent_at: new Date(team.periodStartsAt.getTime() + HOUR) });
      await storeCount({ periodStart: cutoverMonth, count: 10 });
      return { cutoverMonth };
    }

    it('the calendar month, with no row yet, beside an open claim', async () => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = false;
      await insertMessages({ count: 10 });
      const [waiting] = await insertMessages({ count: 1, status: 'waiting', sent_at: null });
      const claimUnit = await openUnit({
        write: async (repository, unit) => {
          await claimMessage(unit, waiting!.id);
          await repository.addToMonth({
            organizationId: team.organizationId,
            channelAccountId: team.channelAccountId,
            count: 1,
          });
        },
      });
      const recounted = recount();
      await waitForLockWait({
        tableName: 'message_month_counts',
        failureMessage: 'the recount never waited for the claim',
      });
      claimUnit.commit();
      await claimUnit.committed;
      expect(await recounted).toBe(10);
      expect(await shown()).toBe(11);
    });
  });

  it("counts a DM in the month of its claim, whichever side of the month's edge it was sent on", async () => {
    // A billing month that began two days ago: its first sends still have their attempts.
    const startsAt = new Date(Date.now() - 2 * DAY);
    if (startsAt.getUTCDate() === 1) startsAt.setTime(startsAt.getTime() - DAY);
    // A month without that day (31 December less one month is 30 November) would move the start.
    const oneMonthBefore = addMonths({ base: startsAt, months: -1 });
    await createOrganizationAt(
      oneMonthBefore.getUTCDate() === startsAt.getUTCDate()
        ? oneMonthBefore
        : addMonths({ base: startsAt, months: -2 }),
    );
    team.periodStartsAt = startsAt;
    await storeCount({ periodStart: dateOf(startsAt), count: 0 });
    const justAfter = new Date(startsAt.getTime() + 1_000);
    const conversation = await insertInstagramConversation({
      organizationId: team.organizationId,
      channelAccountId: team.channelAccountId,
      contactId: team.contactId,
    });
    const messages = await insertMessages({ count: 3, sent_at: justAfter });
    const claimedAt = [
      new Date(startsAt.getTime() - 1_000),
      new Date(startsAt.getTime() + 500),
      // Put back before the edge, claimed again and sent after it.
      new Date(startsAt.getTime() - 2_000),
    ];
    for (const [index, message] of messages.entries()) {
      await insertInstagramConversationMessage({
        conversation,
        sentAt: justAfter,
        senderType: 'automation',
        overrides: { instagram_outgoing_message_id: message.id },
      });
      await insertAttempt({ message, startedAt: claimedAt[index]! });
    }
    await insertAttempt({ message: messages[2]!, startedAt: new Date(startsAt.getTime() + 700) });

    expect(await recount()).toBe(2);
  });

  /** One send attempt of a message, as its claim starts it. */
  async function insertAttempt({
    message,
    startedAt,
    resultGroup = 'sent',
    isMonthCountReturned = false,
  }: {
    message: InstagramOutgoingMessageFixtureRow;
    startedAt: Date;
    resultGroup?: string;
    isMonthCountReturned?: boolean;
  }): Promise<void> {
    await operatorQuery`
      INSERT INTO app.instagram_send_attempts
        (organization_id, channel_account_id, instagram_message_id, contact_id, lane, count_group,
         started_at, result_group, is_month_count_returned)
      VALUES (${team.organizationId}, ${team.channelAccountId}, ${message.id}, ${message.contact_id},
        'fast', 'fast', ${startedAt.toISOString()}::timestamptz, ${resultGroup}, ${isMonthCountReturned})`;
  }

  /** Runs `callback` as the team's job does. */
  function inScope<T>(callback: () => Promise<T>): Promise<T> {
    return withAppDatabaseContext({ scope: team.scope, callback: () => callback() });
  }

  describe('the repair duty that runs it (repair-counts)', () => {
    const context = ({
      isBudgetSpent = () => false,
      now = new Date(),
    }: Partial<RepairDutyContext> = {}): RepairDutyContext => ({ now, isBudgetSpent });
    const upLongEnough = INSTAGRAM_SENDING_REPAIR_SETTINGS.monthRecountMinimumUptimeMilliseconds;

    function repairService({
      uptimeMilliseconds = upLongEnough,
      recountMonth = (input) => counts.recountMonth(input),
    }: {
      uptimeMilliseconds?: number;
      recountMonth?: MessageMonthCountService['recountMonth'];
    } = {}): InstagramSendingRepairService {
      return new InstagramSendingRepairService({
        jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
        messageService: new InstagramOutgoingMessageService({
          recordRunMessageResult: async () => undefined,
          recordBroadcastMessageResult: async () => undefined,
        }),
        gateService: { readGateOneCount: async () => 0 },
        addLaneTurns: async () => ({ added: 0 }),
        addFastMessages: async () => ({ added: 0 }),
        runInDatabaseSlot: (callback) => callback(),
        processUptimeMilliseconds: () => uptimeMilliseconds,
        monthCountService: {
          get mode() {
            return counts.mode;
          },
          recountMonth,
        },
      });
    }
    const runDuty = (service: InstagramSendingRepairService, isBudgetSpent = () => false) =>
      service.keepSendCounts({ ...context({ isBudgetSpent }), isDailyCheck: false });

    async function twoStoppedTeams(): Promise<Team> {
      const other = await createTeam();
      for (const of of [team, other]) {
        await insertMessages({ of, count: 6 });
        await storeCount({ of, periodStart: currentRow(of), count: 2 });
      }
      return other;
    }

    it('recounts every team once, whichever worker runs it', async () => {
      const other = await twoStoppedTeams();
      const service = repairService();
      expect((await runDuty(service)).done).toBe(2);
      expect([await shown(), await shown(other)]).toEqual([6, 6]);
      const stored = [await storedCounts(), await storedCounts(other)];
      expect((await runDuty(service)).done).toBe(0);
      expect((await runDuty(repairService())).done).toBe(0);
      expect([await storedCounts(), await storedCounts(other)]).toEqual(stored);
    });

    it('takes out a refused DM still counted, whenever it was refused, and logs it', async () => {
      await insertMessages({ count: 2 });
      const processStartedAt = Date.now() - upLongEnough;
      for (const [startedAt, isMonthCountReturned] of [
        [processStartedAt - 60_000, true],
        // By the release before, whose worker was still up.
        [processStartedAt + 60_000, false],
      ] as const) {
        const [message] = await insertMessages({
          count: 1,
          status: 'skipped',
          reason: 'person_error',
          sent_at: null,
        });
        await insertAttempt({
          message: message!,
          startedAt: new Date(startedAt),
          resultGroup: 'person',
          isMonthCountReturned,
        });
      }
      await storeCount({ periodStart: currentRow(), count: 9 });
      const info = vi.spyOn(logger, 'info');

      expect((await runDuty(repairService())).done).toBe(1);
      expect(await shown()).toBe(8);
      expect(info).toHaveBeenCalledWith(
        { organizationPublicId: team.organizationPublicId, addedCount: 0, removedCount: 1 },
        'app.instagram_sending.month_recounted',
      );
      info.mockRestore();
    });

    it("waits until the previous release's worker is gone", async () => {
      await twoStoppedTeams();
      expect((await runDuty(repairService({ uptimeMilliseconds: upLongEnough - 1 }))).done).toBe(0);
      expect(await shown()).toBe(2);
    });

    it('goes on with the teams left after a spent budget and after a failure', async () => {
      const other = await twoStoppedTeams();
      let looks = 0;
      // Spent from the second look on: after the first team's recount.
      const first = await runDuty(repairService(), () => {
        looks += 1;
        return looks > 1;
      });
      expect(first).toEqual({ done: 1, backlog: 1 });
      expect([await shown(), await shown(other)]).toEqual([6, 2]);

      const failing = repairService({ recountMonth: () => Promise.reject(new Error('crash')) });
      expect((await runDuty(failing)).done).toBe(0);
      expect(await shown(other)).toBe(2);
      expect((await runDuty(repairService())).done).toBe(1);
      expect(await shown(other)).toBe(6);
    });

    it('leaves a team whose recount failed alone for a growing time, then tries it again', async () => {
      const other = await twoStoppedTeams();
      const tried: number[] = [];
      let isFailing = true;
      const service = repairService({
        recountMonth: (input) => {
          tried.push(input.organizationId);
          return isFailing && input.organizationId === team.organizationId
            ? Promise.reject(new Error('canceling statement due to statement timeout'))
            : counts.recountMonth(input);
        },
      });
      const startedAt = Date.now();
      /** The teams the duty tried in its round `minutes` after the first. */
      const triedAt = async (minutes: number) => {
        tried.length = 0;
        await service.keepSendCounts({
          ...context({ now: new Date(startedAt + minutes * 60_000) }),
          isDailyCheck: false,
        });
        return [...tried];
      };

      // The failure stops nobody else.
      expect(await triedAt(0)).toEqual([team.organizationId, other.organizationId]);
      expect(await shown(other)).toBe(6);
      // 5 minutes, then 10.
      expect(await triedAt(1)).toEqual([]);
      expect(await triedAt(4)).toEqual([]);
      expect(await triedAt(5)).toEqual([team.organizationId]);
      expect(await triedAt(10)).toEqual([]);
      isFailing = false;
      expect(await triedAt(15)).toEqual([team.organizationId]);
      expect(await shown()).toBe(6);
    });
  });
});
