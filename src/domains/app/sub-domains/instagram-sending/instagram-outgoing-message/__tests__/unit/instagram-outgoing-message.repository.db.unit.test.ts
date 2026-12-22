import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  type AutomationRunFixtureRow,
  insertAutomationRun,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  type InstagramOutgoingMessageFixtureRow,
  insertInstagramOutgoingMessage,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import {
  type InstagramOutgoingMessageKey,
  InstagramOutgoingMessageRepository,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * `app.instagram_outgoing_messages` against the database (routes-final § 6.B.3, SN16): the guarded moves —
 * only a `waiting` row of the claimed lane and channel is claimed, only a `sending` row takes a
 * result or goes back to `waiting` (a repeat does nothing), cancel / skip and a lane move touch
 * `waiting` rows only — and the reads the sender and route 63 use (her sent messages of the last
 * hour, the waiting count per lane, the own-echo lookup, the waiting fast list's order). Every statement runs in the organization's
 * job scope (`pnpm test:rls-role` safe).
 */
describe('InstagramOutgoingMessageRepository (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let contactId: number;
  let run: AutomationRunFixtureRow;

  function inUnit<T>(
    callback: (repository: InstagramOutgoingMessageRepository) => Promise<T>,
  ): Promise<T> {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      callback: (databaseHandle) =>
        callback(
          new InstagramOutgoingMessageRepository(databaseHandle as RequestScopedPostgresDatabase),
        ),
    });
  }

  function keyOf(row: InstagramOutgoingMessageFixtureRow): InstagramOutgoingMessageKey {
    return {
      organizationId,
      publicId: row.public_id,
      automationRunStartedAt: row.automation_run_started_at,
    };
  }

  function waitingMessage(
    overrides: Partial<Parameters<typeof insertInstagramOutgoingMessage>[0]> = {},
  ): Promise<InstagramOutgoingMessageFixtureRow> {
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId,
      status: 'waiting',
      reason: null,
      ...overrides,
    });
  }

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({
      ownerUserId: (await createTestUser({ email: 'message-repository@example.com' })).id,
    });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    const contact = await insertContact({ organizationId, instagramAccountId: account.id });
    contactId = contact.id;
    const automation = await insertAutomation({ organizationId, channelAccountId });
    run = await insertAutomationRun({ organizationId, automationId: automation.id, contactId });
  });

  it('stores a skip with the reason replied (feat-automation-messages ASC1)', async () => {
    const skipped = await waitingMessage({ status: 'skipped', reason: 'replied' });
    expect(skipped.reason).toBe('replied');
  });

  it("tells a text's picture row from an image message of its own (feat-automation-messages AS8)", async () => {
    const picture = await waitingMessage({ message_number: 2, message_kind: 'image' });
    expect(await inUnit((repository) => repository.hasTextBeside(picture))).toBe(false);
    await waitingMessage({ message_number: 2, message_kind: 'text' });
    expect(await inUnit((repository) => repository.hasTextBeside(picture))).toBe(true);
    // Another message number's text is not its text.
    const ownImage = await waitingMessage({ message_number: 3, message_kind: 'image' });
    expect(await inUnit((repository) => repository.hasTextBeside(ownImage))).toBe(false);
  });

  describe('the fast message a bulk lane gives way to (fix-send-live-taps-first A, fix-automation-delivery-and-builder #23)', () => {
    /** Whether the account's bulk lanes give way now. */
    function isFastDue(): Promise<boolean> {
      return inUnit((repository) =>
        repository.hasLiveFastMessageDue({
          organizationId,
          channelAccountId,
          now: new Date(),
          windowMinutes: 2,
        }),
      );
    }

    /** Her waiting fast DM, due a second ago. */
    function dueFastMessage(
      overrides: Parameters<typeof waitingMessage>[0] = {},
    ): Promise<InstagramOutgoingMessageFixtureRow> {
      return waitingMessage({
        lane: 'fast',
        channel: 'direct',
        not_before: new Date(Date.now() - 1_000),
        ...overrides,
      });
    }

    beforeEach(async () => {
      await insertLanes({ organizationId, channelAccountId });
      await operatorQuery`
        UPDATE app.automations SET status = 'live' WHERE id = ${run.automation_id}`;
    });

    it('counts a DM the fast lane could send now', async () => {
      expect(await isFastDue()).toBe(false);
      const message = await dueFastMessage();
      expect(await isFastDue()).toBe(true);
      // Due by its `created_at` when it has no `not_before`.
      await operatorQuery`
        UPDATE app.instagram_outgoing_messages SET not_before = NULL WHERE id = ${message.id}`;
      expect(await isFastDue()).toBe(true);
      // A stop whose time is over: the fast lane tests with it.
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET stop_reason = 'too_fast', stop_count = 1,
          stop_until = now() - interval '1 second'
        WHERE channel_account_id = ${channelAccountId} AND lane = 'fast'`;
      expect(await isFastDue()).toBe(true);
      // Another lane's stop is not the fast lane's.
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET stop_reason = 'too_fast', stop_count = 1,
          stop_until = now() + interval '5 minutes'
        WHERE channel_account_id = ${channelAccountId} AND lane = 'slow'`;
      expect(await isFastDue()).toBe(true);
    });

    it("counts a deleted automation's DM, and one saved after a cancel", async () => {
      await dueFastMessage();
      await operatorQuery`
        UPDATE app.automations SET cancelled_before_at = now() - interval '1 hour'
        WHERE id = ${run.automation_id}`;
      expect(await isFastDue()).toBe(true);
      await operatorQuery`
        UPDATE app.automations SET status = 'paused', deleted_at = now()
        WHERE id = ${run.automation_id}`;
      expect(await isFastDue()).toBe(true);
      await operatorQuery`
        UPDATE app.automations SET deleted_at = NULL WHERE id = ${run.automation_id}`;
      expect(await isFastDue()).toBe(false);
    });

    for (const { title, hold } of [
      {
        title: 'the fast lane is stopped for a time',
        hold: () => operatorQuery`
          UPDATE app.instagram_send_lanes SET stop_reason = 'too_fast', stop_count = 1,
            stop_until = now() + interval '5 minutes'
          WHERE channel_account_id = ${channelAccountId} AND lane = 'fast'`,
      },
      {
        title: 'the fast lane is stopped until someone acts',
        hold: () => operatorQuery`
          UPDATE app.instagram_send_lanes SET stop_reason = 'access_off', stop_count = 1
          WHERE channel_account_id = ${channelAccountId} AND lane = 'fast'`,
      },
      {
        title: 'its automation is paused and keeps its messages',
        hold: () => operatorQuery`
          UPDATE app.automations SET status = 'paused' WHERE id = ${run.automation_id}`,
      },
      {
        title: 'its automation was paused with cancel after it was saved',
        hold: () => operatorQuery`
          UPDATE app.automations SET cancelled_before_at = now() + interval '1 second'
          WHERE id = ${run.automation_id}`,
      },
      {
        title: 'the team took her conversation',
        hold: () =>
          insertInstagramConversation({
            organizationId,
            channelAccountId,
            contactId,
            taken_by: 'instagram_app',
          }),
      },
      {
        title: 'the plan limit holds the fast lane, not the reply lane',
        hold: () => operatorQuery`
          UPDATE app.channel_accounts SET plan_stop_reason = 'plan_limit', plan_stopped_at = now()
          WHERE id = ${channelAccountId}`,
      },
    ]) {
      it(`counts none while ${title}`, async () => {
        await dueFastMessage();
        expect(await isFastDue()).toBe(true);
        await hold();
        expect(await isFastDue()).toBe(false);
      });
    }
  });

  it('claims a waiting row of the asked lane and channel only, once', async () => {
    const message = await waitingMessage();
    const key = keyOf(message);
    expect(
      await inUnit((repository) =>
        repository.claimWaiting({ key, lane: 'slow', channel: 'direct' }),
      ),
    ).toBeNull();
    expect(
      await inUnit((repository) =>
        repository.claimWaiting({ key, lane: 'fast', channel: 'private_reply' }),
      ),
    ).toBeNull();
    const claimed = await inUnit((repository) =>
      repository.claimWaiting({ key, lane: 'fast', channel: 'direct' }),
    );
    expect(claimed).toMatchObject({ status: 'sending', sending_at: expect.any(Date) });
    expect(
      await inUnit((repository) =>
        repository.claimWaiting({ key, lane: 'fast', channel: 'direct' }),
      ),
    ).toBeNull();
  });

  it('a sending row takes its result once; a repeat save changes nothing', async () => {
    const message = await waitingMessage({ status: 'sending', sending_at: new Date() });
    const key = keyOf(message);
    const result = {
      key,
      status: 'sent' as const,
      reason: null,
      instagramMessageId: 'aWdfZAG1faWQ6MTIz',
      errorCode: null,
      errorSubcode: null,
    };
    const finished = await inUnit((repository) => repository.finishSending(result));
    expect(finished).toMatchObject({
      status: 'sent',
      instagram_message_id: 'aWdfZAG1faWQ6MTIz',
      sending_at: null,
      sent_at: expect.any(Date),
    });
    expect(
      await inUnit((repository) => repository.finishSending({ ...result, status: 'failed' })),
    ).toBeNull();
    expect(await inUnit((repository) => repository.findByKey(key))).toMatchObject({
      status: 'sent',
    });
  });

  it("saves Meta's real-length message id (167 characters) as sent", async () => {
    // Meta's real `mid`s run past the 128 characters first assumed; that limit failed every save.
    const realLengthMessageId = `aWdfZAG1faWQ6${'A'.repeat(154)}`;
    expect(realLengthMessageId).toHaveLength(167);
    const message = await waitingMessage({ status: 'sending', sending_at: new Date() });
    const finished = await inUnit((repository) =>
      repository.finishSending({
        key: keyOf(message),
        status: 'sent',
        reason: null,
        instagramMessageId: realLengthMessageId,
        errorCode: null,
        errorSubcode: null,
      }),
    );
    expect(finished).toMatchObject({ status: 'sent', instagram_message_id: realLengthMessageId });
  });

  it('puts a sending row back to waiting, counting the try only when asked', async () => {
    const message = await waitingMessage({ status: 'sending', sending_at: new Date(), tries: 1 });
    const key = keyOf(message);
    const notBefore = new Date(Date.now() + 60_000);
    const back = await inUnit((repository) =>
      repository.putBackWaiting({
        key,
        isTryUsed: true,
        notBefore,
        errorCode: 2,
        errorSubcode: null,
      }),
    );
    expect(back).toMatchObject({ status: 'waiting', tries: 2, sending_at: null, error_code: 2 });
    expect(back?.not_before?.getTime()).toBe(notBefore.getTime());
    expect(
      await inUnit((repository) =>
        repository.putBackWaiting({
          key,
          isTryUsed: false,
          notBefore,
          errorCode: null,
          errorSubcode: null,
        }),
      ),
    ).toBeNull();
  });

  it('cancels and moves waiting rows only', async () => {
    const waiting = await waitingMessage();
    const sent = await waitingMessage({
      message_number: 2,
      status: 'sent',
      sent_at: new Date(),
      instagram_message_id: 'mid-sent',
    });
    expect(
      await inUnit((repository) =>
        repository.moveLane({ key: keyOf(sent), lane: 'slow', channel: 'private_reply' }),
      ),
    ).toBe(false);
    expect(
      await inUnit((repository) =>
        repository.moveLane({ key: keyOf(waiting), lane: 'slow', channel: 'private_reply' }),
      ),
    ).toBe(true);
    expect(
      await inUnit((repository) =>
        repository.endWaiting({
          selection: { organizationId, by: 'run', id: run.id },
          status: 'cancelled',
          reason: 'cancelled_by_owner',
        }),
      ),
    ).toBe(1);
    expect(await inUnit((repository) => repository.findByKey(keyOf(waiting)))).toMatchObject({
      status: 'cancelled',
      lane: 'slow',
    });
    expect(await inUnit((repository) => repository.findByKey(keyOf(sent)))).toMatchObject({
      status: 'sent',
    });
  });

  it('lists the waiting fast messages with a null not_before first, then the oldest (N1)', async () => {
    const later = await waitingMessage({ not_before: new Date(Date.now() - 60_000) });
    const earlier = await waitingMessage({
      message_number: 2,
      not_before: new Date(Date.now() - 120_000),
    });
    const dueNow = await waitingMessage({ message_number: 3, not_before: null });
    const listed = await inUnit((repository) =>
      repository.listWaitingFastMessages({ organizationId, channelAccountId, limit: 2 }),
    );
    expect(listed.map((row) => row.public_id)).toEqual([dueNow.public_id, earlier.public_id]);
    const all = await inUnit((repository) =>
      repository.listWaitingFastMessages({
        organizationId,
        channelAccountId,
        dueBy: new Date(),
        limit: 10,
      }),
    );
    expect(all.map((row) => row.public_id)).toEqual([
      dueNow.public_id,
      earlier.public_id,
      later.public_id,
    ]);
  });

  it("reads her sent messages of the last hour, the waiting count per lane and the account's own ids", async () => {
    await waitingMessage();
    await waitingMessage({ message_number: 2, lane: 'slow', channel: 'private_reply' });
    await waitingMessage({
      message_number: 3,
      status: 'sent',
      sent_at: new Date(),
      instagram_message_id: 'mid-recent',
    });
    await waitingMessage({
      message_number: 4,
      status: 'sent',
      sent_at: new Date(Date.now() - 2 * 60 * 60_000),
      instagram_message_id: 'mid-old',
    });
    expect(
      await inUnit((repository) =>
        repository.countSentToContactInLastHour({ organizationId, contactId }),
      ),
    ).toBe(1);
    const byLane = await inUnit((repository) =>
      repository.countWaitingByLane({ organizationId, channelAccountId }),
    );
    expect(byLane.sort((left, right) => left.lane.localeCompare(right.lane))).toEqual([
      { lane: 'fast', count: 1 },
      { lane: 'slow', count: 1 },
    ]);
    const own = await inUnit((repository) =>
      repository.findOwnSentMessageIds({
        organizationId,
        channelAccountId,
        messageIds: ['mid-recent', 'mid-old', 'mid-someone-else'],
      }),
    );
    expect(own.sort()).toEqual(['mid-old', 'mid-recent']);
    expect(
      await inUnit((repository) =>
        repository.findOwnSentMessageIds({ organizationId, channelAccountId, messageIds: [] }),
      ),
    ).toEqual([]);
  });
});
