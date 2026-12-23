import { beforeEach, describe, expect, it } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { HealthProblemService } from '@/domains/app/sub-domains/health-problem/health-problem.service.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The health evaluation against the database (feat-automation-health routes-final § 2, HP3–HP6,
 * HPC6): an episode opens once and alerts once, refreshes, resolves when its cause is gone, and a
 * return opens a new one that alerts again; a problem an existing notice covers sends none; the
 * automation's health never bumps `updated_at`; Meta's outage opens no delivery problem; a
 * conversation owned by another app opens `conversation_routing` until a send gets through
 * (feat-never-silent RG4); a gone targeted post opens `post_unavailable`, degrading, for a `specific`
 * or linked `next` target only (feat-instagram-collabs-and-media HL1–HL4).
 */
describe('HealthProblemService.evaluateOrganization (database)', () => {
  let organization: { id: number; public_id: string };
  let channelAccountId: number;
  let instagramAccountId: number;
  let automation: { id: number; public_id: string; updated_at: Date };
  let notices: Array<{ type: string; dedupeKey: string; actionPath?: string | undefined }>;
  let allStopReason: string | null;

  const service = () =>
    new HealthProblemService({
      organizationService: {
        requireOrganizationByPublicId: async () => organization as never,
      },
      sendingStateService: {
        readSendingState: async () => ({ all_stop_reason: allStopReason }) as never,
      },
      notify: async (input) => {
        notices.push({
          type: input.type,
          dedupeKey: input.dedupeKey,
          actionPath: input.actionPath,
        });
        return { createdCount: 1, failedCount: 0, deduplicated: false, recipientCount: 1 };
      },
    });

  const evaluate = () =>
    service().evaluateOrganization({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
    });

  async function problems() {
    return operatorQuery<
      {
        kind: string;
        resolved_at: Date | null;
        notified_at: Date | null;
        notified_by_existing_notice: boolean;
      }[]
    >`SELECT kind, resolved_at, notified_at, notified_by_existing_notice FROM app.health_problems
      WHERE organization_id = ${organization.id} ORDER BY id`;
  }

  async function automationRow() {
    const [row] = await operatorQuery<
      { health_status: string | null; health_reason: string | null; updated_at: Date }[]
    >`SELECT health_status, health_reason, updated_at FROM app.automations WHERE id = ${automation.id}`;
    return row;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    notices = [];
    allStopReason = null;
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    await operatorQuery`UPDATE app.channel_connections
      SET scopes = ARRAY['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments']
      WHERE organization_id = ${organization.id}`;
    automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId,
      status: 'live',
    });
  });

  /** A run of a new person: one person has one open run per automation. */
  async function insertStartedRun(started_at = new Date(Date.now() - 60 * 60 * 1000)) {
    const contact = await insertContact({ organizationId: organization.id, instagramAccountId });
    return insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      started_at,
    });
  }

  /** The three runs that make an automation that reaches nobody read as stopped (#28). */
  async function insertStartedRuns() {
    return [await insertStartedRun(), await insertStartedRun(), await insertStartedRun()] as const;
  }

  async function problemDetails() {
    return operatorQuery<
      { kind: string; detail: { reasons?: { reason: string; count: number }[] } }[]
    >`SELECT kind, detail FROM app.health_problems
      WHERE organization_id = ${organization.id} AND resolved_at IS NULL ORDER BY id`;
  }

  it('opens delivery_stopped once, alerts once, refreshes it, and stops the automation without touching updated_at', async () => {
    await insertStartedRuns();

    const first = await evaluate();
    const second = await evaluate();

    expect(first).toMatchObject({ openedCount: 1, notifiedCount: 1 });
    expect(second).toMatchObject({ openedCount: 0, notifiedCount: 0 });
    expect((await problems()).map((row) => row.kind)).toEqual(['delivery_stopped']);
    expect(notices.map((notice) => notice.type)).toEqual(['automation.delivery_stopped']);
    expect(notices[0]?.dedupeKey).toMatch(/^health_problem:hlpr_[a-z0-9]{21}$/);
    // The automation itself, where the reason is shown (fix-lane-fifteen-edge-cases #29).
    expect(notices[0]?.actionPath).toBe(`/automations/${automation.public_id}`);
    const row = await automationRow();
    expect(row).toMatchObject({ health_status: 'stopped', health_reason: 'delivery_stopped' });
    expect(row?.updated_at.getTime()).toBe(automation.updated_at.getTime());
  });

  it('opens no delivery_stopped for a run whose message waits on a planned time, and opens it once that time has passed', async () => {
    const [run] = await insertStartedRuns();
    const waiting = await insertInstagramOutgoingMessage({
      run,
      channelAccountId,
      status: 'waiting',
      reason: null,
      not_before: new Date(Date.now() + 20 * 60 * 60 * 1000),
    });

    await evaluate();
    expect(await problems()).toEqual([]);
    expect((await automationRow())?.health_status).toBe('healthy');

    await operatorQuery`UPDATE app.instagram_outgoing_messages
      SET not_before = now() - interval '10 minutes' WHERE id = ${waiting.id}`;
    await evaluate();
    expect((await problems()).map((row) => row.kind)).toEqual(['delivery_stopped']);
  });

  it('leaves out runs that ended because of the person, and heals a stop they made (#28)', async () => {
    // What the old rule left behind: one such person had stopped the automation.
    const runs = await insertStartedRuns();
    await evaluate();
    expect((await automationRow())?.health_status).toBe('stopped');

    for (const [index, run] of runs.entries()) {
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId,
        status: 'skipped',
        reason: (['person_error', 'opted_out', 'window_closed'] as const)[index] ?? 'person_error',
      });
    }
    await evaluate();

    expect((await problems()).map((row) => row.resolved_at !== null)).toEqual([true]);
    expect((await automationRow())?.health_status).toBe('healthy');
    expect(notices).toHaveLength(1);
  });

  it('counts a run whose person could not get the message when another of its messages failed (#28)', async () => {
    for (const run of await insertStartedRuns()) {
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId,
        status: 'skipped',
        reason: 'person_error',
      });
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId,
        message_number: 2,
        status: 'failed',
        reason: 'wrong_permission',
      });
    }

    await evaluate();

    expect((await automationRow())?.health_status).toBe('stopped');
  });

  it('says why, most frequent first, leaving out what is about the person (#29)', async () => {
    const [first, second, third] = await insertStartedRuns();
    const fail = (
      run: typeof first,
      reason: 'wrong_permission' | 'tries_used_up',
      message_number: number,
    ) =>
      insertInstagramOutgoingMessage({
        run,
        channelAccountId,
        message_number,
        status: 'failed',
        reason,
      });
    await fail(first, 'tries_used_up', 1);
    await fail(second, 'wrong_permission', 1);
    await fail(third, 'wrong_permission', 1);
    await insertInstagramOutgoingMessage({
      run: third,
      channelAccountId,
      message_number: 2,
      status: 'skipped',
      reason: 'person_error',
    });

    await evaluate();

    expect((await problemDetails()).map((row) => [row.kind, row.detail.reasons])).toEqual([
      [
        'delivery_stopped',
        [
          { reason: 'wrong_permission', count: 2 },
          { reason: 'tries_used_up', count: 1 },
        ],
      ],
    ]);
  });

  it('stops an automation another app silences: that is about the account, not one person (#28)', async () => {
    const [first, second, third] = await insertStartedRuns();
    const skip = (
      run: typeof first,
      ended: Pick<
        Parameters<typeof insertInstagramOutgoingMessage>[0],
        'reason' | 'error_code' | 'error_subcode'
      >,
    ) => insertInstagramOutgoingMessage({ run, channelAccountId, status: 'skipped', ...ended });
    await skip(first, { reason: 'conversation_owned_elsewhere' });
    await skip(second, { reason: 'conversation_owned_elsewhere' });
    // The older form of the same refusal is stored as a person's.
    await skip(third, { reason: 'person_error', error_code: 10, error_subcode: 2_018_300 });

    await evaluate();

    expect((await problemDetails()).map((row) => [row.kind, row.detail.reasons])).toEqual([
      ['delivery_stopped', [{ reason: 'conversation_owned_elsewhere', count: 3 }]],
    ]);
  });

  it('gathers the runs of a quiet automation over days, and only since its last sent message (#28)', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const oldest = await insertStartedRun(daysAgo(4));
    await insertStartedRun(daysAgo(2));
    await insertStartedRun();
    await evaluate();
    expect((await problemDetails()).map((row) => row.kind)).toEqual(['delivery_stopped']);

    // The oldest one did reach someone, after it: two are left.
    await insertInstagramOutgoingMessage({
      run: oldest,
      channelAccountId,
      status: 'sent',
      reason: null,
      sent_at: daysAgo(3),
    });
    await evaluate();
    expect(await problemDetails()).toEqual([]);
  });

  it('names an unclear send as no answer, never as nothing ended (#29)', async () => {
    for (const run of await insertStartedRuns()) {
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId,
        status: 'unknown',
        reason: null,
      });
    }
    await evaluate();
    expect((await problemDetails()).map((row) => row.detail.reasons)).toEqual([
      [{ reason: 'no_answer', count: 3 }],
    ]);
  });

  it('answers no reasons while nothing has ended yet (#29)', async () => {
    await insertStartedRuns();
    await evaluate();
    expect((await problemDetails()).map((row) => row.detail.reasons)).toEqual([[]]);
  });

  it('opens nothing for a refused-text stop, nor for its old refusals once the text is edited (#25)', async () => {
    for (const run of await insertStartedRuns()) {
      await insertInstagramOutgoingMessage({ run, channelAccountId });
    }
    await operatorQuery`UPDATE app.automations
      SET stopped_reason = 'bad_text', stopped_at = now(), updated_at = now() WHERE id = ${automation.id}`;
    await evaluate();
    expect(await problems()).toEqual([]);

    // The owner's edit: the stop is cleared and the automation saved, after the refusals.
    await operatorQuery`UPDATE app.automations
      SET stopped_reason = NULL, stopped_at = NULL, updated_at = clock_timestamp() WHERE id = ${automation.id}`;
    await evaluate();
    expect(await problems()).toEqual([]);
    expect((await automationRow())?.health_status).toBe('healthy');

    // A refusal of the new text counts again.
    for (const run of await insertStartedRuns()) {
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId,
        updated_at: new Date(Date.now() + 1000),
      });
    }
    await evaluate();
    expect((await problems()).map((row) => row.kind)).toEqual(['delivery_stopped']);
  });

  it('resolves when the cause is gone, and a return is a new episode that alerts again', async () => {
    const [run] = await insertStartedRuns();
    await evaluate();
    const sent = await insertInstagramOutgoingMessage({
      run,
      channelAccountId,
      status: 'sent',
      reason: null,
      sent_at: new Date(),
    });

    await evaluate();
    expect((await problems()).map((row) => row.resolved_at !== null)).toEqual([true]);
    expect((await automationRow())?.health_status).toBe('healthy');

    await operatorQuery`DELETE FROM app.instagram_outgoing_messages WHERE id = ${sent.id}`;
    await evaluate();
    expect((await problems()).map((row) => [row.kind, row.resolved_at === null])).toEqual([
      ['delivery_stopped', false],
      ['delivery_stopped', true],
    ]);
    expect(notices).toHaveLength(2);
  });

  it('sends no second notice where an existing notice covers the problem (the reconnect notice)', async () => {
    await operatorQuery`UPDATE app.channel_accounts SET connection_status = 'error'
      WHERE id = ${channelAccountId}`;

    await evaluate();

    expect(await problems()).toEqual([
      expect.objectContaining({
        kind: 'account_disconnected',
        notified_at: null,
        notified_by_existing_notice: true,
      }),
    ]);
    expect(notices).toEqual([]);
    expect((await automationRow())?.health_reason).toBe('account_disconnected');
  });

  it('opens conversation_routing after Instagram said another app owns her chat, alerts once, holds it 24 hours, and resolves after a send gets through (feat-never-silent RG4)', async () => {
    await operatorQuery`UPDATE app.instagram_accounts
      SET routing_owned_elsewhere_at = now() - interval '10 minutes', last_handoff_reason = 'human_requested'
      WHERE channel_account_id = ${channelAccountId}`;

    await evaluate();
    expect(await problems()).toEqual([
      expect.objectContaining({ kind: 'conversation_routing', resolved_at: null }),
    ]);
    expect(notices.map((notice) => notice.type)).toEqual(['instagram.conversation_routing']);

    const contact = await insertContact({ organizationId: organization.id, instagramAccountId });
    await operatorQuery`
      INSERT INTO app.instagram_send_attempts
        (organization_id, channel_account_id, instagram_message_id, contact_id, lane, count_group,
         started_at, result_group)
      VALUES (${organization.id}, ${channelAccountId}, 1, ${contact.id}, 'slow', 'open', now(), 'sent')`;
    // Within the 24-hour hold a send that got through keeps the episode (no flapping).
    await evaluate();
    expect(await problems()).toEqual([
      expect.objectContaining({ kind: 'conversation_routing', resolved_at: null }),
    ]);
    // Past the hold, with the send after the mark, it resolves; one notice in all.
    await operatorQuery`UPDATE app.instagram_accounts
      SET routing_owned_elsewhere_at = now() - interval '25 hours'
      WHERE channel_account_id = ${channelAccountId}`;
    await evaluate();
    expect(await problems()).toEqual([
      expect.objectContaining({ kind: 'conversation_routing', resolved_at: expect.any(Date) }),
    ]);
    expect(notices).toHaveLength(1);
  });

  it('opens no conversation_routing for a fact older than the kept send attempts', async () => {
    await operatorQuery`UPDATE app.instagram_accounts
      SET routing_owned_elsewhere_at = now() - interval '9 days'
      WHERE channel_account_id = ${channelAccountId}`;

    await evaluate();

    expect(await problems()).toEqual([]);
  });

  it('opens no delivery problem while Meta is down, and keeps an open one open', async () => {
    await insertStartedRuns();
    allStopReason = 'instagram_down';
    await evaluate();
    expect(await problems()).toEqual([]);

    allStopReason = null;
    await evaluate();
    allStopReason = 'instagram_down';
    await operatorQuery`DELETE FROM app.automation_runs WHERE organization_id = ${organization.id}`;
    await evaluate();
    expect((await problems()).map((row) => row.resolved_at)).toEqual([null]);
  });

  describe('post_unavailable (feat-instagram-collabs-and-media HL1–HL4)', () => {
    const MEDIA_ID = '17900000000000042';

    async function storePost(unavailableAt: Date | null) {
      await operatorQuery`
        INSERT INTO app.instagram_media
          (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at, unavailable_at)
        VALUES (${organization.id}, ${channelAccountId}, ${MEDIA_ID}, 'feed', now() - interval '2 days', ${unavailableAt})`;
    }

    async function targetPost(scope: 'specific' | 'next' | 'from_post') {
      await operatorQuery`UPDATE app.automations
        SET target_scope = ${scope}, target_instagram_media_id = ${MEDIA_ID},
            next_post_status = ${scope === 'next' ? 'linked' : null},
            next_post_linked_at = ${scope === 'next' ? new Date() : null},
            target_starts_at = ${scope === 'specific' ? null : new Date()}
        WHERE id = ${automation.id}`;
    }

    it('opens it once for a specific target, alerts once, degrades the automation, and resolves when the post reads again', async () => {
      await storePost(new Date(Date.now() - 10 * 60 * 1000));
      await targetPost('specific');

      await evaluate();
      await evaluate();
      expect((await problems()).map((row) => [row.kind, row.resolved_at === null])).toEqual([
        ['post_unavailable', true],
      ]);
      expect(notices.map((notice) => notice.type)).toEqual(['automation.post_unavailable']);
      expect(await automationRow()).toMatchObject({
        health_status: 'degraded',
        health_reason: 'post_unavailable',
      });
      const [detail] = await operatorQuery<{ detail: Record<string, unknown> }[]>`
        SELECT detail FROM app.health_problems WHERE organization_id = ${organization.id}`;
      expect(detail?.detail).toMatchObject({ instagram_media_id: MEDIA_ID });

      await operatorQuery`UPDATE app.instagram_media SET unavailable_at = NULL
        WHERE organization_id = ${organization.id}`;
      await evaluate();
      expect((await problems()).map((row) => row.resolved_at !== null)).toEqual([true]);
      expect((await automationRow())?.health_status).toBe('healthy');
    });

    it('opens it for a linked next post, and keeps it open while Meta is down', async () => {
      await storePost(new Date());
      await targetPost('next');
      allStopReason = 'instagram_down';
      await evaluate();
      expect((await problems()).map((row) => row.kind)).toEqual(['post_unavailable']);
    });

    it('opens nothing for a from_post start or a post that still reads', async () => {
      await storePost(new Date());
      await targetPost('from_post');
      await evaluate();
      expect(await problems()).toEqual([]);

      await targetPost('specific');
      await operatorQuery`UPDATE app.instagram_media SET unavailable_at = NULL
        WHERE organization_id = ${organization.id}`;
      await evaluate();
      expect(await problems()).toEqual([]);
    });
  });
});
