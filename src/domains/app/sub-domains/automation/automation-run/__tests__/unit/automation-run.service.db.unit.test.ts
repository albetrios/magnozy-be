import { eq, sql } from 'drizzle-orm';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { automation_counts } from '@/domains/app/sub-domains/automation/automation-count.schema.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { AUTOMATION_TRIGGER_TYPES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { hasAutomationHelloStep } from '@/domains/app/sub-domains/automation/automation-hello.util.js';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import { automation_runs } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { AutomationBackfillRepository } from '@/domains/app/sub-domains/automation/automation-backfill/automation-backfill.repository.js';
import {
  type AutomationBackfillAutomationReader,
  AutomationBackfillService,
} from '@/domains/app/sub-domains/automation/automation-backfill/automation-backfill.service.js';
import {
  AUTOMATION_HIDE_SKIP_REASONS,
  AUTOMATION_PUBLIC_REPLY_SKIP_REASONS,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { InstagramCommentRepository } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import {
  InstagramCommentService,
  type InstagramCommentServiceDependencies,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import type { AutomationRunEvent } from '@/domains/app/sub-domains/automation/automation-run/automation-run.types.js';
import {
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
  readContactRow,
  updateContactActivity,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type AutomationFixtureRow,
  insertAutomation,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationRun,
  nextInstagramObjectId,
  readCommentLogRows,
  readOpenRunKeys,
  readRunEventTrail,
  readRunRow,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  RecordingSendingPort,
  reportMessageResult,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import {
  entitlementSnapshotOf,
  planFeaturesWithSwitches,
} from '@/domains/app/__tests__/factories/entitlement.factory.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The run engine against the database, behind a recording sending port (feat-instagram-dm-sending
 * routes-final § 4.B — AUC10, AUC14, AUC15; AC-6.22): it decides and never sends — every step a
 * waiting message through `ChannelSendingPort`, every result back through `recordMessageResult`.
 * Covers a comment's whole run (hello, public reply and hide, the tap, follow, email, the list, tags),
 * the once key, a comment replacing her open run in one commit (P35), `run_in_progress`, an `unknown`
 * result never sent again by itself, a move down skipping email and phone, a closed window, the
 * counts per hello version, the open keys and the month parts. Every unit runs in the organization's
 * own job scope (`pnpm test:rls-role` safe).
 */

const POST = '17900000000000001';

const OTHER_POST = '17900000000000002';

/** A hello with a "sends your next step" button, one text message, the given extras. */
function stepsWith(extra: Partial<AutomationSteps> = {}): AutomationSteps {
  return {
    hello: {
      on: true,
      versions: [{ text: 'Hey! Want the guide?', buttons: [{ title: 'Send it', action: 'next' }] }],
    },
    messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
    ...extra,
  };
}

describe('AutomationRunService (database, recording sending port)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let contact: ContactFixtureRow;
  let port: RecordingSendingPort;
  let accountRules: { isCommentReplyTriggerEnabled: boolean; isOncePerPersonPerPost: boolean };
  let planSwitches: Record<string, boolean> | null;
  let draws: number[];
  let service: AutomationRunService;

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'jordan.lee',
    });
    port = new RecordingSendingPort();
    accountRules = { isCommentReplyTriggerEnabled: true, isOncePerPersonPerPost: true };
    planSwitches = {
      email_ask: true,
      phone_ask: true,
      message_versions: true,
      reply_like_person: true,
    };
    draws = [];
    const runAccount = (): AutomationRunChannelAccount => ({
      organizationId: organization.id,
      id: account.channel_account_id,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: accountRules.isCommentReplyTriggerEnabled,
      is_once_per_person_per_post_enabled: accountRules.isOncePerPersonPerPost,
    });
    service = new AutomationRunService({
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
      entitlementService: {
        resolve: async () =>
          entitlementSnapshotOf({
            features: planSwitches === null ? null : planFeaturesWithSwitches(planSwitches),
          }),
      },
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: port },
      drawInteger: (maxExclusive) => Math.min(draws.shift() ?? 0, maxExclusive - 1),
      // fix-instagram-automation-test-run AR6: the comment inbox's hide.
      commentHidePorts: {
        instagram: new InstagramCommentService({} as InstagramCommentServiceDependencies),
      },
    });
  });

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  function event(
    eventKey: string,
    eventId = eventKey.split(':')[1] ?? eventKey,
  ): AutomationRunEvent {
    return { eventKey, eventId, occurredAt: new Date(), isLastAttempt: false };
  }

  async function freshContact(): Promise<ContactFixtureRow> {
    const row = await readContactRow(contact.id);
    if (row === undefined) throw new Error('contact vanished');
    return row;
  }

  function liveAutomation(
    overrides: Parameters<typeof insertAutomation>[0] extends infer T
      ? Omit<T, 'organizationId' | 'channelAccountId'>
      : never,
  ): Promise<AutomationFixtureRow> {
    return insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: stepsWith(),
      ...overrides,
    });
  }

  async function comment({
    mediaId = POST,
    commentId = nextInstagramObjectId(),
    text = 'guide please',
    parentCommentId = null,
  }: {
    mediaId?: string;
    commentId?: string;
    text?: string;
    parentCommentId?: string | null;
  } = {}) {
    const result = await service.startCommentRun({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`comment:${commentId}`),
      kind: 'comment',
      commentId,
      mediaId,
      parentCommentId,
      text,
      commenterUsername: 'jordan.lee',
    });
    return { result, commentId };
  }

  async function directMessage(
    text: string,
    kind: 'message' | 'story_reply' | 'story_mention' | 'shared_post' = 'message',
    storyId?: string,
  ) {
    return service.handleDirectMessage({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`message:m_${nextInstagramObjectId()}`),
      kind,
      text,
      quickReplyPayload: null,
      attachmentEmail: null,
      ...(storyId === undefined ? {} : { storyId }),
    });
  }

  async function tap(
    runPublicId: string,
    automationPublicId: string,
    tappedStep?: 'hello' | 'follow' | null,
  ) {
    return service.handleButtonClick({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`postback:p_${nextInstagramObjectId()}`),
      kind: 'postback',
      automationPublicId,
      runPublicId,
      ...(tappedStep === undefined ? {} : { tappedStep }),
    });
  }

  /**
   * Her tap on an automation's quick reply: her `text` with the tap the channel read from its
   * payload (fix-lane-eight-edge-cases D25) — `isSendProved` when the tap just proved its message.
   */
  async function quickReplyTap({
    run,
    automation,
    text,
    isSendProved = false,
  }: {
    run: { public_id: string };
    automation: { public_id: string };
    text: string;
    isSendProved?: boolean;
  }) {
    return service.handleDirectMessage({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`message:m_${nextInstagramObjectId()}`),
      kind: 'message',
      text,
      quickReplyPayload: null,
      attachmentEmail: null,
      quickReplyTap: {
        automationPublicId: automation.public_id,
        runPublicId: run.public_id,
        tappedStep: 'messages',
        isSendProved,
      },
    });
  }

  function report(
    step: Parameters<RecordingSendingPort['last']>[0],
    result: 'sent' | 'failed' | 'skipped' | 'unknown',
    reason: string | null = null,
    text?: string | null,
  ) {
    return reportMessageResult({
      service,
      scope: scope(),
      organizationId: organization.id,
      message: port.last(step),
      result,
      reason,
      ...(text === undefined ? {} : { text }),
    });
  }

  async function countsOf(automationId: number) {
    const rows = await getOperatorDatabase()
      .select()
      .from(automation_counts)
      .where(eq(automation_counts.automation_id, automationId));
    const sum = (
      key: 'runs_started' | 'taps' | 'typed_answers' | 'followers_gained' | 'messages_sent',
    ) => rows.reduce((total, row) => total + Number(row[key]), 0);
    const byVersion = (key: 'runs_by_version' | 'taps_by_version' | 'typed_by_version') =>
      rows.reduce<Record<string, number>>((all, row) => {
        for (const [version, value] of Object.entries(row[key])) {
          all[version] = (all[version] ?? 0) + Number(value);
        }
        return all;
      }, {});
    return {
      runsStarted: sum('runs_started'),
      taps: sum('taps'),
      typedAnswers: sum('typed_answers'),
      followersGained: sum('followers_gained'),
      messagesSent: sum('messages_sent'),
      runsByVersion: byVersion('runs_by_version'),
      tapsByVersion: byVersion('taps_by_version'),
      typedByVersion: byVersion('typed_by_version'),
    };
  }

  it('runs a comment end to end through waiting messages — it never sends (AU24, AU35)', async () => {
    const automation = await liveAutomation({
      keywords: ['guide'],
      is_public_reply_enabled: true,
      public_reply_texts: ['Sent you a DM!'],
      is_hide_comment_after_direct_message_enabled: true,
      steps: stepsWith({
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
        email: { on: true, wordings: ['Your email?', 'Drop your email'] },
        tags: { on: true, list: ['lead'] },
      }),
    });
    const { result, commentId } = await comment();
    expect(result.outcome).toBe('run_started');
    const [run] = await readRunRows(organization.id);
    expect(run).toMatchObject({
      status: 'running',
      current_step: 'comment_reply',
      trigger_type: 'comment',
      once_key: POST,
      version_numbers: { hello: 1, follow: 1 },
    });
    expect(port.steps()).toEqual(['hello']);
    expect(port.last('hello')).toMatchObject({
      answersEventId: commentId,
      content: { stepPath: 'steps.hello.versions.0', uploadPublicIds: [] },
      triggerOccurredAt: expect.any(Date),
      // A comment's opening DM is timed by the box, never her answer's delay (§30.12 rule 3, R44).
      scope: expect.objectContaining({ organizationPublicId: organization.public_id }),
      answerDelay: 'next',
    });
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${run!.id}`,
    ]);
    expect((await freshContact()).first_automation_id).toBe(automation.id);

    // The hello went: public reply and hide after the first DM, then the run waits for her tap.
    await report('hello', 'sent');
    expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
    expect(await readRunRow(run!.id)).toMatchObject({
      status: 'waiting',
      waiting_for: 'opening_message_button',
      direct_message_sent_at: expect.any(Date),
    });
    const [log] = await readCommentLogRows(organization.id);
    expect(log).toMatchObject({
      opening_dm_status: 'sent',
      public_reply_status: 'waiting',
      hide_status: 'waiting',
      automation_run_id: run!.id,
    });

    // Her tap: the follow check (a read), not following → the ask; her "I'm following" tap → read.
    await tap(run!.public_id, automation.public_id);
    expect(port.steps().at(-1)).toBe('follow_check');
    // The first answer to her tap waits its delay (with the PRO extra delay), R44.
    expect(port.last('follow_check')).toMatchObject({ answerDelay: 'answer' });
    await report('follow_check', 'sent', 'not_following');
    expect(port.steps().at(-1)).toBe('follow');
    await report('follow', 'sent');
    expect((await readRunRow(run!.id))?.waiting_for).toBe('follow');
    await tap(run!.public_id, automation.public_id);
    await report('follow_check', 'sent', 'following');

    // Email: a wrong answer asks again with the other wording; a right one moves on. After the
    // check the next step goes at once — the check sent her nothing (§30.2 step 13, R44).
    expect(port.last('email')).toMatchObject({ wordingNumber: 1, answerDelay: 'none' });
    await report('email', 'sent');
    expect((await directMessage('not an email')).outcome).toBe('answer_invalid');
    expect(port.last('email')).toMatchObject({ wordingNumber: 2 });
    await report('email', 'sent');
    expect((await directMessage('a..b@example.com')).outcome).toBe('answer_invalid');
    expect(port.steps().at(-1)).toBe('email');
    await report('email', 'sent');
    expect((await directMessage(' Jordan.Lee+Shop@Example.COM ')).outcome).toBe('run_continued');
    expect((await freshContact()).email).toBe('jordan.lee+shop@example.com');
    // The report shows the email as it was saved, not as she typed it (bug #46).
    expect((await readCommentLogRows(organization.id))[0]).toMatchObject({
      email_status: 'done',
      email_received: 'jordan.lee+shop@example.com',
    });

    // The list: message 1, then the tags and `completed`; its open key goes in that commit.
    expect(port.last('messages')).toMatchObject({ messageNumber: 1, messageKind: 'text' });
    await report('messages', 'sent');
    expect(await readRunRow(run!.id)).toMatchObject({
      status: 'completed',
      last_message_number: 1,
    });
    expect(await readOpenRunKeys(organization.id)).toEqual([]);
    expect((await freshContact()).tags).toEqual(['lead']);
    expect(await readRunEventTrail(run!.id)).toEqual([
      'status_changed:running',
      'status_changed:waiting',
      'hello_tapped:-',
      'status_changed:running',
      'status_changed:waiting',
      'follow_tapped:-',
      'status_changed:running',
      'status_changed:waiting',
      'status_changed:running',
      'status_changed:waiting',
      'status_changed:running',
      'status_changed:waiting',
      'email_received:-',
      'status_changed:running',
      'status_changed:completed',
    ]);
  });

  it('records her phone in the comment report as her contact saved it, not as typed (bug #46)', async () => {
    const automation = await liveAutomation({
      keywords: ['guide'],
      steps: stepsWith({ phone: { on: true, wordings: ['Your phone?'] } }),
    });
    await comment();
    const [run] = await readRunRows(organization.id);
    await report('hello', 'sent');
    await tap(run!.public_id, automation.public_id);
    expect(port.steps().at(-1)).toBe('phone');
    await report('phone', 'sent');

    expect((await directMessage('+44 20 7946 0958')).outcome).toBe('run_continued');

    expect((await freshContact()).phone).toBe('+442079460958');
    expect((await readCommentLogRows(organization.id))[0]).toMatchObject({
      phone_status: 'done',
      phone_received: '+442079460958',
    });
  });

  it('asks again for an email whose domain cannot get mail and saves a punycode one as the report shows it (Round 1 #46)', async () => {
    const automation = await liveAutomation({
      keywords: ['guide'],
      steps: stepsWith({ email: { on: true, wordings: ['Your email?', 'Drop your email'] } }),
    });
    await comment();
    const [run] = await readRunRows(organization.id);
    await report('hello', 'sent');
    await tap(run!.public_id, automation.public_id);
    expect(port.steps().at(-1)).toBe('email');
    await report('email', 'sent');

    // A hyphen at a label's edge or an underscore in the domain: refused, asked again, nothing saved.
    expect((await directMessage('qa@-example.com')).outcome).toBe('answer_invalid');
    await report('email', 'sent');
    expect((await directMessage('qa@exa_mple.com')).outcome).toBe('answer_invalid');
    await report('email', 'sent');
    expect((await freshContact()).email).toBeNull();

    // A punycode ending passes the code and the database check alike; the report shows it as saved.
    expect((await directMessage(' QA@Mail.My-Shop.XN--P1AI ')).outcome).toBe('run_continued');
    expect((await freshContact()).email).toBe('qa@mail.my-shop.xn--p1ai');
    expect((await readCommentLogRows(organization.id))[0]).toMatchObject({
      email_status: 'done',
      email_received: 'qa@mail.my-shop.xn--p1ai',
    });
  });

  describe('a tap that overtakes its message’s send result (fix-loose-ends R5, P264)', () => {
    /** A comment run with the follow step whose hello went and was tapped: the first check waits. */
    async function runAtFollowCheck() {
      const automation = await liveAutomation({
        keywords: ['early'],
        steps: stepsWith({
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
        }),
      });
      await comment({ text: 'early please' });
      const [run] = await readRunRows(organization.id);
      await report('hello', 'sent');
      await tap(run!.public_id, automation.public_id);
      expect(port.steps().at(-1)).toBe('follow_check');
      return { automation, run: run! };
    }

    it('keeps an early follow tap and applies it once when the ask’s result lands — no wait', async () => {
      const { automation, run } = await runAtFollowCheck();
      // A tap while the first check is pending: no ask is out, so there is nothing to keep.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'run_not_waiting',
      });
      await report('follow_check', 'sent', 'not_following');
      expect(port.steps().at(-1)).toBe('follow');

      // Her "I'm following" tap overtakes the ask's send result: kept, the run does not move yet.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'tap_kept',
        runPublicIds: [run.public_id],
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'follow_check',
        version_numbers: expect.objectContaining({ follow_asks: 1, follow_tapped_ask: 1 }),
      });
      expect(port.steps().at(-1)).toBe('follow');
      // A second early tap keeps nothing more.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_already_kept',
      });

      // The late result: the check goes at once, never waiting for a tap she already gave.
      await report('follow', 'sent');
      expect(port.steps().slice(-2)).toEqual(['follow', 'follow_check']);
      expect(await readRunRow(run.id)).toMatchObject({ status: 'running', waiting_for: null });
      const [log] = await readCommentLogRows(organization.id);
      expect(log?.follow_confirmed_at).toEqual(expect.any(Date));

      // A tap while that check is pending is a repeat — kept already.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_already_kept',
      });
      await report('follow_check', 'sent', 'following');
      expect(port.steps().filter((step) => step === 'follow_check')).toHaveLength(2);
      expect(
        (await readRunEventTrail(run.id)).filter((entry) => entry === 'follow_tapped:-'),
      ).toHaveLength(1);
    });

    it('a follow ask asked again after her tap waits for a new tap — the old tap is not reused', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      expect((await readRunRow(run.id))?.waiting_for).toBe('follow');
      await tap(run.public_id, automation.public_id);
      await report('follow_check', 'sent', 'not_following');
      expect(port.steps().at(-1)).toBe('follow');
      expect((await readRunRow(run.id))?.version_numbers).toMatchObject({
        follow_asks: 2,
        follow_tapped_ask: 1,
      });
      await report('follow', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'follow' });
    });

    it('an `unknown` result with a kept tap goes on as `sent` — the tap proves the message arrived', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await tap(run.public_id, automation.public_id);
      await report('follow', 'unknown');
      expect(port.steps().at(-1)).toBe('follow_check');
      expect((await readRunRow(run.id))?.waiting_for).toBeNull();
    });

    it('an early hello tap and an `unknown` hello result: the run goes on from the tap, not waiting for `any`', async () => {
      const automation = await liveAutomation({ keywords: ['hello'] });
      await comment({ text: 'hello there' });
      const [run] = await readRunRows(organization.id);
      expect(await tap(run!.public_id, automation.public_id)).toMatchObject({
        outcome: 'tap_kept',
      });
      await report('hello', 'unknown');
      const moved = await readRunRow(run!.id);
      expect(moved?.waiting_for).not.toBe('any');
      expect(moved?.waiting_for).toBeNull();
      expect(port.steps().some((step) => step.startsWith('messages'))).toBe(true);
    });

    it('a late hello tap never answers the follow ask — waiting or with the ask’s result pending; the follow button does (S-PERSON-26)', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      // The ask's result is pending: a late hello tap keeps nothing.
      expect(await tap(run.public_id, automation.public_id, 'hello')).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_not_awaited',
      });
      await report('follow', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'follow' });
      const checksBefore = port.steps().filter((step) => step === 'follow_check').length;

      // Waiting for her follow tap: the late hello tap is ignored — no follow tap, no new check.
      expect(await tap(run.public_id, automation.public_id, 'hello')).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_not_awaited',
      });
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'follow' });
      expect(port.steps().filter((step) => step === 'follow_check')).toHaveLength(checksBefore);
      expect(await readRunEventTrail(run.id)).not.toContain('follow_tapped:-');

      // The follow ask's button counts as "I'm following".
      expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
        outcome: 'run_continued',
      });
      expect(port.steps().at(-1)).toBe('follow_check');
      expect(await readRunEventTrail(run.id)).toContain('follow_tapped:-');
    });

    it('without a kept tap an `unknown` result still waits for `any` (D17)', async () => {
      const { run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
    });

    const followAsks = () => port.steps().filter((step) => step === 'follow').length;
    const followChecks = () => port.steps().filter((step) => step === 'follow_check').length;

    it('asks again while `follow_asks` is at most 3, then waits for her tap with no new ask — a later tap still checks and a late follow goes on (#47)', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      // `follow_asks` 1, 2, 3 + "not following" → one more ask each: 4 asks in all.
      for (let tapNumber = 1; tapNumber <= 3; tapNumber += 1) {
        await tap(run.public_id, automation.public_id, 'follow');
        await report('follow_check', 'sent', 'not_following');
        expect(followAsks()).toBe(tapNumber + 1);
        await report('follow', 'sent');
      }
      expect((await readRunRow(run.id))?.version_numbers).toMatchObject({ follow_asks: 4 });

      // `follow_asks` 4 + "not following": no new message — the run waits for her follow tap.
      expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
        outcome: 'run_continued',
      });
      expect(followChecks()).toBe(5);
      await report('follow_check', 'sent', 'not_following');
      expect(followAsks()).toBe(4);
      expect(port.steps().at(-1)).toBe('follow_check');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'waiting',
        waiting_for: 'follow',
        version_numbers: expect.objectContaining({ follow_asks: 4 }),
      });
      const [waitingLog] = await readCommentLogRows(organization.id);
      expect(waitingLog).toMatchObject({ follow_status: 'waiting', waiting_for: 'follow' });

      // A later tap is still taken: a check is saved again.
      expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
        outcome: 'run_continued',
      });
      expect(followChecks()).toBe(6);
      expect(port.steps().at(-1)).toBe('follow_check');

      // She followed late: the run goes on, the follower counted.
      await report('follow_check', 'sent', 'following');
      expect(followAsks()).toBe(4);
      expect(port.steps().at(-1)).toBe('messages#1');
      expect((await countsOf(automation.id)).followersGained).toBe(1);
    });

    it('past the cap, a tap again while the check after her tap is pending runs one more check — that tap is not lost (#47)', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      for (let tapNumber = 1; tapNumber <= 3; tapNumber += 1) {
        await tap(run.public_id, automation.public_id, 'follow');
        await report('follow_check', 'sent', 'not_following');
        await report('follow', 'sent');
      }
      expect(followAsks()).toBe(4);

      // Her tap on the 4th ask: its check is pending.
      expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
        outcome: 'run_continued',
      });
      const checksAfterTap = followChecks();
      // She follows and taps again before that check answers: a repeat, but noted past the cap.
      expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_already_kept',
      });
      expect((await readRunRow(run.id))?.version_numbers).toMatchObject({
        follow_asks: 4,
        follow_tapped_ask: 4,
        follow_check_tapped_ask: 4,
      });

      // Meta read her before she followed: one more check at once — no new ask, no wait.
      await report('follow_check', 'sent', 'not_following');
      expect(followChecks()).toBe(checksAfterTap + 1);
      expect(followAsks()).toBe(4);
      const rechecking = await readRunRow(run.id);
      expect(rechecking).toMatchObject({ status: 'running', current_step: 'follow_check' });
      expect(rechecking?.version_numbers).not.toHaveProperty('follow_check_tapped_ask');

      // A "not following" from that check with no tap again waits — one check per tap, no loop.
      await report('follow_check', 'sent', 'not_following');
      expect(followChecks()).toBe(checksAfterTap + 1);
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'follow' });

      // Her next tap checks again; she follows: the run goes on.
      await tap(run.public_id, automation.public_id, 'follow');
      await report('follow_check', 'sent', 'following');
      expect(followAsks()).toBe(4);
      expect(port.steps().at(-1)).toBe('messages#1');
    });

    it('below the cap a tap again while the check is pending notes nothing — a new ask follows a "not following" (#47)', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      await tap(run.public_id, automation.public_id, 'follow');
      expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_already_kept',
      });
      expect((await readRunRow(run.id))?.version_numbers).not.toHaveProperty(
        'follow_check_tapped_ask',
      );
      await report('follow_check', 'sent', 'not_following');
      expect(followAsks()).toBe(2);
      expect(port.steps().at(-1)).toBe('follow');
    });

    it('six "I\'m following" taps while not following send exactly 4 follow asks, not 7 (#47)', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      for (let tapNumber = 1; tapNumber <= 6; tapNumber += 1) {
        const asksBefore = followAsks();
        expect(await tap(run.public_id, automation.public_id, 'follow')).toMatchObject({
          outcome: 'run_continued',
        });
        await report('follow_check', 'sent', 'not_following');
        if (followAsks() > asksBefore) await report('follow', 'sent');
      }
      expect(followAsks()).toBe(4);
      expect(followChecks()).toBe(7);
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'follow' });
      expect(
        (await readRunEventTrail(run.id)).filter((entry) => entry === 'follow_tapped:-'),
      ).toHaveLength(6);
    });
  });

  describeWithHardeningFlags({
    title:
      'the follow check’s answer saved on her contact, Meta asked every run (fix-instagram-automation-test-run AR5)',
    body: () => {
      const followStep = {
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
      } satisfies Partial<AutomationSteps>;

      /** A keyword DM run with the follow step, its hello sent and tapped: the follow check waits. */
      async function followCheckOf(keyword: string) {
        const automation = await liveAutomation({
          trigger_type: 'dm_keyword',
          keywords: [keyword],
          steps: stepsWith(followStep),
        });
        expect((await directMessage(keyword)).outcome).toBe('run_started');
        await report('hello', 'sent');
        const run = (await readRunRows(organization.id)).find(
          (row) => row.automation_id === automation.id,
        )!;
        await tap(run.public_id, automation.public_id);
        expect(port.steps().at(-1)).toBe('follow_check');
        return { automation, run };
      }

      function reportFollow(reason: 'following' | 'not_following', occurredAt: Date) {
        return reportMessageResult({
          service,
          scope: scope(),
          organizationId: organization.id,
          message: port.last('follow_check'),
          result: 'sent',
          reason,
          occurredAt,
        });
      }

      it('DK02: not following → following saves false, then true, each with the result’s time', async () => {
        const { automation, run } = await followCheckOf('dk02');
        const firstCheckAt = new Date(Date.now() - 60_000);
        await reportFollow('not_following', firstCheckAt);
        expect(await freshContact()).toMatchObject({
          is_following_account: false,
          follow_checked_at: firstCheckAt,
        });
        expect(port.steps().at(-1)).toBe('follow');

        await report('follow', 'sent');
        await tap(run.public_id, automation.public_id);
        const secondCheckAt = new Date();
        await reportFollow('following', secondCheckAt);
        expect(await freshContact()).toMatchObject({
          is_following_account: true,
          follow_checked_at: secondCheckAt,
        });
        expect(port.steps().at(-1)).toBe('messages#1');
      });

      it('a run for a contact saved following still checks Meta', async () => {
        await followCheckOf('first');
        await reportFollow('following', new Date());
        expect((await freshContact()).is_following_account).toBe(true);

        await followCheckOf('second');
        expect(port.steps().filter((step) => step === 'follow_check')).toHaveLength(2);
      });

      it('a check that could not read the follow saves nothing', async () => {
        await followCheckOf('dk02');
        await report('follow_check', 'failed', 'instagram_api:2/0');
        expect(await freshContact()).toMatchObject({
          is_following_account: null,
          follow_checked_at: null,
        });
      });

      it('the flip not following → following counts one follower gained for the automation (feat-launch-ui-api-gaps D11, 12-D2, A-9)', async () => {
        const { automation, run } = await followCheckOf('flip');
        await reportFollow('not_following', new Date(Date.now() - 60_000));
        expect((await countsOf(automation.id)).followersGained).toBe(0);

        await report('follow', 'sent');
        await tap(run.public_id, automation.public_id);
        await reportFollow('following', new Date());

        expect(await countsOf(automation.id)).toMatchObject({
          followersGained: 1,
          messagesSent: 0,
        });
      });

      it('a first check that finds her following already gains no follower (12-D2)', async () => {
        const { automation } = await followCheckOf('already');
        await reportFollow('following', new Date());

        expect(port.steps().at(-1)).toBe('messages#1');
        expect((await countsOf(automation.id)).followersGained).toBe(0);
      });

      it('a check that could not read the follow gains no follower (12-D2)', async () => {
        const { automation } = await followCheckOf('unread');
        await report('follow_check', 'failed', 'instagram_api:2/0');

        expect((await countsOf(automation.id)).followersGained).toBe(0);
      });
    },
  });

  describeWithHardeningFlags({
    title:
      'a public reply’s and a hide’s result whatever the run’s state (fix-instagram-automation-test-run AR1–AR3)',
    body: () => {
      /** A comment run with its public reply and hide waiting after its hello went. */
      async function replyingRun() {
        const automation = await liveAutomation({
          keywords: ['guide'],
          is_public_reply_enabled: true,
          public_reply_texts: ['Sent you a DM!'],
          is_hide_comment_after_direct_message_enabled: true,
        });
        const { commentId } = await comment();
        await report('hello', 'sent');
        expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
        const [run] = await readRunRows(organization.id);
        return { automation, commentId, run: run! };
      }

      async function onlyLog() {
        const [log] = await readCommentLogRows(organization.id);
        if (log === undefined) throw new Error('no comment log');
        return log;
      }

      it('C03: a reply sent after the run completed fills the text and time; the hide after it is written; the run never moves; the inbox shows the text', async () => {
        const { automation, commentId, run } = await replyingRun();
        await tap(run.public_id, automation.public_id);
        await report('messages', 'sent');
        expect((await readRunRow(run.id))?.status).toBe('completed');
        // fix-comment-log-run-cancel AC-10: a completed run leaves its reply and hide waiting to go out.
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'waiting',
          hide_status: 'waiting',
        });
        const trail = await readRunEventTrail(run.id);

        await report('public_reply', 'sent', null, '@jordan.lee Sent you a DM!');
        await report('hide_comment', 'sent');

        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'sent',
          public_reply_text: '@jordan.lee Sent you a DM!',
          public_reply_at: expect.any(Date),
          public_reply_skip_reason: null,
          hide_status: 'sent',
          hidden_at: expect.any(Date),
          hide_skip_reason: null,
        });
        expect(await readRunRow(run.id)).toMatchObject({ status: 'completed' });
        expect(await readRunEventTrail(run.id)).toEqual(trail);

        // The comment inbox's read (route 175, IC2) shows the automation's reply text.
        await getOperatorDatabase().execute(sql`
          INSERT INTO app.instagram_comments
            (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
             contact_id, commenter_username, text, commented_at)
          VALUES (${generatePublicId('instagramComment')}, ${organization.id},
                  ${account.channel_account_id}, ${POST}, ${commentId}, ${contact.id}, 'jordan.lee',
                  'guide please', now())`);
        const page = await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            new InstagramCommentRepository(databaseHandle).list({
              organizationId: organization.id,
              channelAccountId: account.channel_account_id,
              instagramMediaId: undefined,
              answered: 'any',
              limit: 10,
              after: undefined,
            }),
        });
        expect(page.items[0]?.automation_reply).toMatchObject({
          text: '@jordan.lee Sent you a DM!',
        });
      });

      it('AR6: a sent hide marks her stored comment hidden in the result’s commit (an open run, never moved); a skipped or failed one does not', async () => {
        /** Her comment as the inbox stored it (WC-1). */
        async function storeComment(commentId: string): Promise<string> {
          const publicId = generatePublicId('instagramComment');
          await getOperatorDatabase().execute(sql`
            INSERT INTO app.instagram_comments
              (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
               contact_id, commenter_username, text, commented_at)
            VALUES (${publicId}, ${organization.id}, ${account.channel_account_id}, ${POST},
                    ${commentId}, ${contact.id}, 'jordan.lee', 'guide please', now())`);
          return publicId;
        }
        async function hiddenOf(publicId: string) {
          const rows = await getOperatorDatabase().execute<{
            is_hidden: boolean;
            hidden_at: string | null;
          }>(
            sql`SELECT is_hidden, hidden_at FROM app.instagram_comments WHERE public_id = ${publicId}`,
          );
          return rows.rows[0];
        }

        // Open run: the hide is still waiting; a failed hide leaves the comment shown.
        const { commentId, run } = await replyingRun();
        const publicId = await storeComment(commentId);
        await report('hide_comment', 'failed', 'rejected');
        await report('hide_comment', 'skipped', 'deleted_comment');
        expect(await hiddenOf(publicId)).toMatchObject({ is_hidden: false, hidden_at: null });
        expect((await readRunRow(run.id))?.status).toBe('waiting');
        await report('hide_comment', 'sent');
        const hidden = await hiddenOf(publicId);
        expect(hidden?.is_hidden).toBe(true);
        expect(hidden?.hidden_at).not.toBeNull();
        expect((await readRunRow(run.id))?.status).toBe('waiting');
      });

      it('AR6: a hide sent after the run was cancelled still marks the comment hidden', async () => {
        const { commentId, run } = await replyingRun();
        const publicId = generatePublicId('instagramComment');
        await getOperatorDatabase().execute(sql`
          INSERT INTO app.instagram_comments
            (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
             contact_id, commenter_username, text, commented_at)
          VALUES (${publicId}, ${organization.id}, ${account.channel_account_id}, ${POST},
                  ${commentId}, ${contact.id}, 'jordan.lee', 'guide please', now())`);
        await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason: 'contact_excluded',
              databaseHandle,
            }),
        });
        await report('hide_comment', 'sent');
        const rows = await getOperatorDatabase().execute<{ is_hidden: boolean }>(
          sql`SELECT is_hidden FROM app.instagram_comments WHERE public_id = ${publicId}`,
        );
        expect(rows.rows[0]?.is_hidden).toBe(true);
        expect((await readRunRow(run.id))?.status).toBe('cancelled');
        expect(await onlyLog()).toMatchObject({ hide_status: 'sent', hide_skip_reason: null });
      });

      it('a cancelled run: the reply and hide skipped after it ended keep their reasons; the run stays cancelled', async () => {
        const { run } = await replyingRun();
        await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason: 'contact_excluded',
              databaseHandle,
            }),
        });

        await report('public_reply', 'skipped', 'contact_excluded');
        await report('hide_comment', 'skipped', 'contact_excluded');

        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_excluded',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_excluded',
        });
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'contact_excluded',
        });
      });

      /** Runs one bulk cancel of the open comment run in the organization's job unit. */
      function cancelBulk(
        cancel: (
          databaseHandle: Parameters<Parameters<typeof withAppDatabaseContext>[0]['callback']>[0],
        ) => Promise<unknown>,
      ) {
        return withAppDatabaseContext({ scope: scope(), callback: cancel });
      }

      it.each([
        ['contact_excluded', 'the owner pauses her (re-test 7a)'],
        ['opted_out', 'she says "stop" (re-test 7c)'],
      ] as const)(
        'fix-comment-log-run-cancel AC-1/AC-2: a cancel with %s (%s) ends the waiting reply and hide with that reason, nothing reported back',
        async (reason, _way) => {
          const { run } = await replyingRun();
          const stepsBefore = port.steps();
          await cancelBulk((databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason,
              databaseHandle,
            }),
          );
          // The cancel alone ends them — no message result is saved or reported.
          expect(port.steps()).toEqual(stepsBefore);
          expect(await onlyLog()).toMatchObject({
            overall_status: 'cancelled',
            waiting_for: null,
            public_reply_status: 'skipped',
            public_reply_skip_reason: reason,
            hide_status: 'skipped',
            hide_skip_reason: reason,
          });
          expect(await readRunRow(run.id)).toMatchObject({
            status: 'cancelled',
            cancel_reason: reason,
          });
        },
      );

      it('fix-comment-log-run-cancel AC-3: her erase ends the waiting reply and hide `contact_deleted`', async () => {
        await replyingRun();
        await cancelBulk(() =>
          service.eraseContactRunCopies({
            organizationId: organization.id,
            contactId: contact.id,
            instagramUserId: contact.instagram_user_id ?? '',
          }),
        );
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_deleted',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_deleted',
        });
      });

      it('feat-launch-ui-api-gaps 7-D2: a team reply under hand-over cancels her open run `hand_over`, its key gone; the waiting reply and hide stay as they are (7-D5)', async () => {
        const { run } = await replyingRun();
        const stepsBefore = port.steps();

        const cancelled = await cancelBulk((databaseHandle) =>
          service.cancelContactRunsForHandOver({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
          }),
        );

        expect(cancelled).toBe(1);
        expect(port.steps()).toEqual(stepsBefore);
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'hand_over',
        });
        const keys = await getOperatorDatabase().execute<{ count: string }>(
          sql`SELECT count(*)::text AS count FROM app.automation_run_open_keys
              WHERE automation_run_id = ${run.id}`,
        );
        expect(keys.rows[0]?.count).toBe('0');
        // `hand_over` is in no comment step's skip list: the waiting steps are left (F-D3).
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'waiting',
          hide_status: 'waiting',
        });
      });

      it('feat-launch-ui-api-gaps 7-D2: the hand-over stop of an erased contact cancels nothing', async () => {
        const { run } = await replyingRun();
        // Her row as route 23's erase leaves it: `deleted_at` set, every personal column empty.
        await getOperatorDatabase().execute(sql`
          UPDATE app.contacts SET deleted_at = now(), instagram_user_id = NULL, username = NULL,
            full_name = NULL, profile_picture_url = NULL, followers_count = NULL,
            is_following_account = NULL, follow_checked_at = NULL, is_followed_by_account = NULL,
            email = NULL, email_collected_at = NULL, phone = NULL, phone_collected_at = NULL,
            note = NULL, opted_out_at = NULL, automations_off_at = NULL,
            automations_off_by_user_id = NULL, came_in_ref = NULL, tags = '{}'
          WHERE id = ${contact.id}`);

        const cancelled = await cancelBulk((databaseHandle) =>
          service.cancelContactRunsForHandOver({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
          }),
        );

        expect(cancelled).toBe(0);
        expect((await readRunRow(run.id))?.status).not.toBe('cancelled');
      });

      it('fix-comment-log-run-cancel AC-4: the automation delete ends them `automation_deleted`', async () => {
        const { automation } = await replyingRun();
        await cancelBulk((databaseHandle) =>
          service.cancelAutomationOpenRuns({
            scope: scope(),
            organizationId: organization.id,
            automationId: automation.id,
            databaseHandle,
          }),
        );
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'automation_deleted',
          hide_status: 'skipped',
          hide_skip_reason: 'automation_deleted',
        });
      });

      it('S-OFF-16: the pause with cancel ends the run `cancelled_by_owner`, its key gone; the reply skipped with it, the hide left as it is', async () => {
        const { automation, run } = await replyingRun();
        await cancelBulk((databaseHandle) =>
          service.cancelAutomationOpenRuns({
            scope: scope(),
            organizationId: organization.id,
            automationId: automation.id,
            databaseHandle,
            reason: 'cancelled_by_owner',
          }),
        );
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'cancelled_by_owner',
        });
        expect(await readOpenRunKeys(organization.id)).toEqual([]);
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'cancelled_by_owner',
          hide_status: 'waiting',
        });
      });

      it('fix-comment-log-run-cancel AC-5: the hourly 7-day cancel ends them `expired`, no reason', async () => {
        const { run } = await replyingRun();
        await cancelBulk((databaseHandle) =>
          service.cancelExpiredWaitingRuns({
            scope: scope(),
            databaseHandle,
            organizationId: organization.id,
            runIds: [run.id],
            waitingSinceBefore: new Date(Date.now() + 60_000),
          }),
        );
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'wait_expired' });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'expired',
          public_reply_skip_reason: null,
          hide_status: 'expired',
          hide_skip_reason: null,
        });
      });

      it.each([
        [
          'skipped',
          'duplicate',
          { public_reply_status: 'skipped', public_reply_skip_reason: 'duplicate' },
        ],
        ['failed', 'rejected', { public_reply_status: 'failed', public_reply_skip_reason: null }],
      ] as const)(
        'fix-comment-log-run-cancel AC-9: a reply already %s (%s) and a hide never planned (`off`) are unchanged by a cancel',
        async (result, reason, replyAfter) => {
          await liveAutomation({
            keywords: ['guide'],
            is_public_reply_enabled: true,
            public_reply_texts: ['Sent you a DM!'],
            is_hide_comment_after_direct_message_enabled: false,
          });
          await comment();
          await report('hello', 'sent');
          expect(port.steps()).toEqual(['hello', 'public_reply']);
          await report('public_reply', result, reason);
          await cancelBulk((databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason: 'contact_excluded',
              databaseHandle,
            }),
          );
          expect(await onlyLog()).toMatchObject({
            overall_status: 'cancelled',
            ...replyAfter,
            hide_status: 'off',
            hide_skip_reason: null,
          });
        },
      );

      it('fix-comment-log-run-cancel AC-12: a cancel of a DM run beside a comment run writes only the comment run’s log', async () => {
        // The DM run first: a keyword while her comment run waits would answer that run instead.
        const dmAutomation = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['dk'] });
        expect((await directMessage('dk')).outcome).toBe('run_started');
        const commentAutomation = await liveAutomation({
          keywords: ['guide'],
          is_public_reply_enabled: true,
          public_reply_texts: ['Sent you a DM!'],
        });
        expect((await comment()).result.outcome).toBe('run_started');
        await report('hello', 'sent'); // the comment run's hello: its public reply now waits
        expect(port.steps().at(-1)).toBe('public_reply');
        const commentRun = (await readRunRows(organization.id)).find(
          (row) => row.automation_id === commentAutomation.id,
        )!;
        expect(
          (await readRunRows(organization.id)).some((row) => row.automation_id === dmAutomation.id),
        ).toBe(true);
        await cancelBulk((databaseHandle) =>
          service.cancelContactOpenRuns({
            organizationId: organization.id,
            contactId: contact.id,
            reason: 'contact_excluded',
            databaseHandle,
          }),
        );
        const runs = await readRunRows(organization.id);
        expect(runs.map((row) => row.status)).toEqual(['cancelled', 'cancelled']);
        const logs = await readCommentLogRows(organization.id);
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({
          automation_run_id: commentRun.id,
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_excluded',
        });
      });

      it('fix-comment-log-run-cancel AC-9/AC-11: a step already ended keeps its result; a late `sent` after the cancel still writes `sent`', async () => {
        await replyingRun();
        await report('public_reply', 'sent', null, '@jordan.lee Sent you a DM!');
        await cancelBulk((databaseHandle) =>
          service.cancelContactOpenRuns({
            organizationId: organization.id,
            contactId: contact.id,
            reason: 'contact_excluded',
            databaseHandle,
          }),
        );
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'sent',
          public_reply_skip_reason: null,
          public_reply_text: '@jordan.lee Sent you a DM!',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_excluded',
        });

        // The hide was already in flight: Meta's late `sent` overwrites the cancel's skip (AR1).
        await report('hide_comment', 'sent');
        expect(await onlyLog()).toMatchObject({
          hide_status: 'sent',
          hide_skip_reason: null,
          hidden_at: expect.any(Date),
        });
      });

      /** The comment log of one run (a test with two runs). */
      async function logOfRun(runId: number) {
        const log = (await readCommentLogRows(organization.id)).find(
          (row) => row.automation_run_id === runId,
        );
        if (log === undefined) throw new Error(`no comment log for run ${runId}`);
        return log;
      }

      it('fix-comment-log-run-cancel AC-6: a comment that replaces her open run ends the old run’s waiting reply and hide `replaced`', async () => {
        const { run } = await replyingRun();
        const { result } = await comment({ mediaId: OTHER_POST });
        expect(result.outcome).toBe('run_replaced');
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'replaced' });
        expect(await logOfRun(run.id)).toMatchObject({
          overall_status: 'cancelled',
          waiting_for: null,
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'replaced',
          hide_status: 'skipped',
          hide_skip_reason: 'replaced',
        });
      });

      it('fix-comment-log-run-cancel AC-6: one run’s 7-day expiry ends them `expired`, no reason', async () => {
        const { run } = await replyingRun();
        const expired = await service.expireContactWaitingRuns({
          scope: scope(),
          organizationId: organization.id,
          contactId: contact.id,
          waitLimitMilliseconds: 0,
        });
        expect(expired).toBe(1);
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'wait_expired' });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'expired',
          public_reply_skip_reason: null,
          hide_status: 'expired',
          hide_skip_reason: null,
        });
      });

      it('fix-comment-log-run-cancel AC-6: a DM step skipped `paused_by_owner` cancels the run `contact_excluded` and ends them with it', async () => {
        const { automation, run } = await replyingRun();
        await tap(run.public_id, automation.public_id);
        await report('messages', 'skipped', 'paused_by_owner');
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'contact_excluded',
        });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_excluded',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_excluded',
        });
      });

      it('fix-comment-log-run-cancel AC-8: `window_closed` ends the waiting reply with it and leaves the hide (not in its list)', async () => {
        const { automation, run } = await replyingRun();
        await tap(run.public_id, automation.public_id);
        await report('messages', 'skipped', 'window_closed');
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'window_closed',
        });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'window_closed',
          hide_status: 'waiting',
          hide_skip_reason: null,
        });
      });

      it('fix-comment-log-run-cancel AC-7: her unsend (`unsent`) leaves a waiting reply and hide as they are (F-D3)', async () => {
        const { commentId, run } = await replyingRun();
        const ended = await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            service.endUnsentMessageRuns({
              databaseHandle,
              scope: scope(),
              organizationId: organization.id,
              contactId: contact.id,
              eventKey: `comment:${commentId}`,
            }),
        });
        expect(ended).toBe(1);
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'unsent' });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          waiting_for: null,
          public_reply_status: 'waiting',
          public_reply_skip_reason: null,
          hide_status: 'waiting',
          hide_skip_reason: null,
        });
      });

      it('stores every listed skip reason; an expiry is expired; a real failure or an unlisted reason stays failed', async () => {
        await replyingRun();
        for (const reason of AUTOMATION_PUBLIC_REPLY_SKIP_REASONS) {
          await report('public_reply', 'skipped', reason);
          expect(await onlyLog()).toMatchObject({
            public_reply_status: 'skipped',
            public_reply_skip_reason: reason,
          });
        }
        for (const reason of AUTOMATION_HIDE_SKIP_REASONS) {
          await report('hide_comment', 'skipped', reason);
          expect(await onlyLog()).toMatchObject({
            hide_status: 'skipped',
            hide_skip_reason: reason,
          });
        }
        for (const reason of ['expired', 'plan_downgrade', 'reply_too_old']) {
          await report('public_reply', 'skipped', reason);
          await report('hide_comment', 'skipped', reason);
          expect(await onlyLog()).toMatchObject({
            public_reply_status: 'expired',
            public_reply_skip_reason: null,
            hide_status: 'expired',
            hide_skip_reason: null,
          });
        }
        await report('public_reply', 'failed', 'rejected');
        await report('hide_comment', 'failed', 'rejected');
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'failed',
          public_reply_skip_reason: null,
          hide_status: 'failed',
          hide_skip_reason: null,
        });
        // A reason outside the step's list (a hide never ends `window_closed`) is a failure.
        await report('hide_comment', 'skipped', 'window_closed');
        await report('public_reply', 'skipped', 'too_fast');
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'failed',
          public_reply_skip_reason: null,
          hide_status: 'failed',
          hide_skip_reason: null,
        });
      });
    },
  });

  it('counts runs, hello taps and typed answers per hello version in the event commit, and keeps them after the run is gone (AC-6.22)', async () => {
    const automation = await liveAutomation({
      steps: stepsWith({
        hello: {
          on: true,
          versions: [
            { text: 'A', buttons: [{ title: 'Go', action: 'next' }] },
            { text: 'B', buttons: [{ title: 'Go', action: 'next' }] },
          ],
        },
      }),
    });
    draws.push(1);
    await comment();
    const [run] = await readRunRows(organization.id);
    expect(run?.version_numbers).toMatchObject({ hello: 2 });
    await report('hello', 'sent');
    // Her first text while the run waits for the hello's tap is a typed answer.
    await directMessage('yes please');
    await report('messages', 'sent');
    expect(await countsOf(automation.id)).toMatchObject({
      runsStarted: 1,
      typedAnswers: 1,
      taps: 0,
      runsByVersion: { 'hello.2': 1 },
      typedByVersion: { 'hello.2': 1 },
    });
    // A second person taps the button: counted once, as a tap.
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'riya',
    });
    draws.push(0);
    await comment();
    const second = (await readRunRows(organization.id)).find(
      (row) => row.contact_id === contact.id,
    );
    await report('hello', 'sent');
    await tap(second!.public_id, automation.public_id);
    await tap(second!.public_id, automation.public_id);
    const counts = await countsOf(automation.id);
    expect(counts).toMatchObject({ runsStarted: 2, taps: 1, tapsByVersion: { 'hello.1': 1 } });
    // The counts have no key to the runs: a part drop (here a delete) leaves them.
    await getOperatorDatabase().execute(
      sql`DELETE FROM app.automation_runs WHERE organization_id = ${organization.id}`,
    );
    expect(await countsOf(automation.id)).toEqual(counts);
  });

  it('draws one version per list message with versions, keeps it on the run and saves it on the row (feat-automation-messages AM7, AS4)', async () => {
    const automation = await liveAutomation({
      steps: stepsWith({
        messages: [
          { kind: 'text', wait_minutes: 0, text: 'Plain' },
          { kind: 'text', wait_minutes: 0, versions: [{ text: 'A' }, { text: 'B' }] },
        ],
      }),
    });
    draws.push(1);
    await comment();
    const [run] = await readRunRows(organization.id);
    // Message 1 has one body: no draw. The hello has one version: no draw.
    expect(run?.version_numbers).toMatchObject({ hello: 1, messages: { '2': 2 } });
    await report('hello', 'sent');
    await tap(run!.public_id, automation.public_id);
    await report('messages', 'sent');
    expect(port.steps()).toContain('messages#2');
    expect(port.last('messages')).toMatchObject({ messageNumber: 2, versionNumber: 2 });
  });

  describe('a no_reply message skipped `replied` moves the run on (feat-automation-messages AS7)', () => {
    /** A comment run whose hello was tapped and whose message 1 went: message 2 (`no_reply`) waits. */
    async function runAtNoReplyMessage(messages: NonNullable<AutomationSteps['messages']>) {
      const automation = await liveAutomation({ steps: stepsWith({ messages }) });
      await comment();
      const [run] = await readRunRows(organization.id);
      await report('hello', 'sent');
      await tap(run!.public_id, automation.public_id);
      await report('messages', 'sent');
      expect(port.last('messages')).toMatchObject({ messageNumber: 2 });
      return run!;
    }

    it('counts the skipped message and saves the next one — the run stays running', async () => {
      const run = await runAtNoReplyMessage([
        { kind: 'text', wait_minutes: 0, text: 'Here it is' },
        { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
        { kind: 'text', wait_minutes: 0, text: 'Last one' },
      ]);
      await report('messages', 'skipped', 'replied');
      expect(port.last('messages')).toMatchObject({ messageNumber: 3 });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
        last_message_number: 2,
      });
      await report('messages', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'completed',
        last_message_number: 3,
      });
    });

    it('completes the run when the skipped message was the last — never a failure', async () => {
      const run = await runAtNoReplyMessage([
        { kind: 'text', wait_minutes: 0, text: 'Here it is' },
        { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
      ]);
      await report('messages', 'skipped', 'replied');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'completed',
        last_message_number: 2,
        cancel_reason: null,
      });
    });

    it('another skip reason still ends the run (AS7 changes only `replied`)', async () => {
      const run = await runAtNoReplyMessage([
        { kind: 'text', wait_minutes: 0, text: 'Here it is' },
        { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
      ]);
      await report('messages', 'skipped', 'window_closed');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'window_closed',
      });
    });
  });
  it.each([
    // `human`: 30 s + the engine's draw (15 of 0–60) = 45 s.
    { wait: 'human' as const, waitMilliseconds: 45_000 },
    { wait: 'slow' as const, waitMilliseconds: 300_000 },
    { wait: 'now' as const, waitMilliseconds: undefined },
    { wait: undefined, waitMilliseconds: undefined },
  ])(
    'saves the hello with its own wait $wait on top of the answer delay (feat-automation-messages AM6, M-D10, A-5)',
    async ({ wait, waitMilliseconds }) => {
      const hello = stepsWith().hello!;
      await liveAutomation({
        steps: stepsWith({ hello: { ...hello, ...(wait === undefined ? {} : { wait }) } }),
      });
      draws.push(15);
      await comment();
      expect(port.steps()).toEqual(['hello']);
      // The channel adds the wait to her answer delay — `notBefore` stays empty, so the account's
      // extra delay still applies on top; `now` or no wait saves the hello as before (K4).
      expect(port.last('hello')).toMatchObject({ notBefore: null });
      expect(port.last('hello').waitMilliseconds).toBe(waitMilliseconds);
    },
  );
  it('a Live comment locks a waiting next_live to its Live in the match unit; a later Live never matches (feat-automation-messages AM9, A-7)', async () => {
    const liveX = '17900000000000101';
    const liveY = '17900000000000102';
    const nextLive = await liveAutomation({
      trigger_type: 'live_comment',
      target_scope: 'next_live',
      target_starts_at: new Date(Date.now() - 60_000),
      next_post_status: 'waiting',
    });
    const liveComment = async (mediaId: string) => {
      const commentId = nextInstagramObjectId();
      return service.startCommentRun({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(`live_comment:${commentId}`),
        kind: 'live_comment',
        commentId,
        mediaId,
        text: 'link',
        commenterUsername: 'jordan.lee',
      });
    };
    expect((await liveComment(liveX)).outcome).not.toBe('nothing_matched');
    expect(await readAutomationRow(nextLive.public_id)).toMatchObject({
      next_post_status: 'linked',
      target_instagram_media_id: liveX,
    });
    const [run] = await readRunRows(organization.id);
    expect(run?.automation_id).toBe(nextLive.id);
    expect((await liveComment(liveY)).outcome).toBe('nothing_matched');
    expect((await readAutomationRow(nextLive.public_id))?.target_instagram_media_id).toBe(liveX);
  });

  it('a comment only ever logged nothing_matched is matched again once an automation for it is live (the past-comments re-check); then it is already_handled', async () => {
    await liveAutomation({ keywords: ['price'] });
    const { result: missed, commentId } = await comment({ text: 'guide please' });
    expect(missed.outcome).toBe('nothing_matched');
    const backfills = new AutomationBackfillService(
      new AutomationBackfillRepository(),
      new AutomationRepository() as AutomationBackfillAutomationReader,
      { canChannelAccountUseFeature: async () => ({ isAllowed: true }) },
      {} as OrganizationService,
    );
    const recheckable = (commentIds: readonly string[]) =>
      backfills.listRecheckableComments({
        scope: scope(),
        organizationId: organization.id,
        commentIds,
        now: new Date(),
      });
    expect(await recheckable([])).toEqual({ nothingMatchedCommentIds: [], unloggedCommentIds: [] });
    expect(await recheckable([commentId, 'never-seen'])).toEqual({
      nothingMatchedCommentIds: [commentId],
      unloggedCommentIds: ['never-seen'],
    });
    await liveAutomation({ keywords: ['guide'] });
    const recheck = () =>
      service.startCommentRun({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: contact,
        event: event(`comment:${commentId}:recheck:7`, commentId),
        kind: 'comment',
        commentId,
        mediaId: POST,
        parentCommentId: null,
        text: 'guide please',
        commenterUsername: 'jordan.lee',
      });
    expect((await recheck()).outcome).toBe('run_started');
    expect((await recheck()).outcome).toBe('already_handled');
    expect(await recheckable([commentId])).toEqual({
      nothingMatchedCommentIds: [],
      unloggedCommentIds: [],
    });
  });

  it('a comment taken in while no comment automation was live has no log: listed unlogged, then matched by its re-check once one is live (#16, NA2)', async () => {
    const { result: quiet, commentId } = await comment({ text: 'guide please' });
    expect(quiet.outcome).toBe('nothing_matched');
    expect(await readCommentLogRows(organization.id)).toEqual([]);
    const backfills = new AutomationBackfillService(
      new AutomationBackfillRepository(),
      new AutomationRepository() as AutomationBackfillAutomationReader,
      { canChannelAccountUseFeature: async () => ({ isAllowed: true }) },
      {} as OrganizationService,
    );
    expect(
      await backfills.listRecheckableComments({
        scope: scope(),
        organizationId: organization.id,
        commentIds: [commentId],
        now: new Date(),
      }),
    ).toEqual({ nothingMatchedCommentIds: [], unloggedCommentIds: [commentId] });

    await liveAutomation({ keywords: ['guide'] });
    const recheck = await service.startCommentRun({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: contact,
      event: event(`comment:${commentId}:recheck:9`, commentId),
      kind: 'comment',
      commentId,
      mediaId: POST,
      parentCommentId: null,
      text: 'guide please',
      commenterUsername: 'jordan.lee',
    });
    expect(recheck.outcome).toBe('run_started');
    expect(port.steps()).toEqual(['hello']);
  });

  it('the once key: a second comment on the same post is ignored once_per_post, open or done (AU22)', async () => {
    await liveAutomation({ keywords: ['guide'] });
    await comment();
    const { result: whileOpen } = await comment();
    expect(whileOpen.outcome).toBe('comment_logged');
    await report('hello', 'sent');
    const { result: afterDm } = await comment();
    expect(afterDm.outcome).toBe('comment_logged');
    const logs = await readCommentLogRows(organization.id);
    expect(logs.map((log) => log.ignored_reason)).toEqual([null, 'once_per_post', 'once_per_post']);
    expect(await readRunRows(organization.id)).toHaveLength(1);
  });

  it('a comment on another post replaces her open run in one commit (P35, AU23, AU37)', async () => {
    const automation = await liveAutomation({ keywords: ['guide'] });
    await comment({ mediaId: POST });
    const [first] = await readRunRows(organization.id);
    const { result } = await comment({ mediaId: OTHER_POST });
    expect(result.outcome).toBe('run_replaced');
    const [old, replacement] = await readRunRows(organization.id);
    expect(old).toMatchObject({ id: first!.id, status: 'cancelled', cancel_reason: 'replaced' });
    expect(replacement).toMatchObject({ status: 'running', once_key: OTHER_POST });
    expect(port.skipped).toEqual([
      { organizationId: organization.id, by: 'run', id: first!.id, reason: 'replaced' },
    ]);
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${replacement!.id}`,
    ]);
    expect((await readCommentLogRows(organization.id)).map((log) => log.overall_status)).toEqual([
      'cancelled',
      'started',
    ]);
  });

  it('asks the channel whether the new opening DM can go now, and holds the comment when it cannot (#15, D11)', async () => {
    const automation = await liveAutomation({ keywords: ['guide'] });
    await comment({ mediaId: POST });
    const [first] = await readRunRows(organization.id);
    const canOpeningMessageGoNow = vi.fn().mockResolvedValue(false);
    Object.assign(port, { canOpeningMessageGoNow });

    // Her once rule is read first: the same post is never asked about.
    await comment({ mediaId: POST });
    expect(canOpeningMessageGoNow).not.toHaveBeenCalled();

    expect((await comment({ mediaId: OTHER_POST })).result.outcome).toBe('comment_logged');
    expect(canOpeningMessageGoNow).toHaveBeenCalledExactlyOnceWith({
      databaseHandle: expect.anything(),
      organizationId: organization.id,
      contactId: contact.id,
      triggerType: 'comment',
      answersEventId: expect.any(String),
      replacedRunId: first!.id,
    });
    expect(port.skipped).toEqual([]);
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${first!.id}`,
    ]);

    canOpeningMessageGoNow.mockResolvedValue(true);
    expect((await comment({ mediaId: OTHER_POST })).result.outcome).toBe('run_replaced');
  });

  /**
   * fix-automation-delivery-and-builder #21 (D10), its review: a stuck run is freed before the once
   * rule is asked, so a person whose first DM never went is not refused the same start for ever. A DM
   * that went holds her by the runs' own record, whatever became of the run.
   */
  describe('a stuck run and the once rule (#21 review)', () => {
    /** The channel's answer for every open run from here on: does it still hold the run's message? */
    function channelHoldsRunMessage(isHeld: boolean) {
      Object.assign(port, { hasUnsettledRunMessage: async () => isHeld });
    }

    async function commentAutomation() {
      return liveAutomation({
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!'],
        is_hide_comment_after_direct_message_enabled: true,
      });
    }

    async function firstLog() {
      const [log] = await readCommentLogRows(organization.id);
      return log;
    }

    it('the same post, no DM went: the stuck run ends and a new one starts', async () => {
      const automation = await commentAutomation();
      port.nextHeldCount = 1;
      await comment();
      const [stuck] = await readRunRows(organization.id);
      expect(stuck).toMatchObject({ status: 'running', direct_message_sent_at: null });
      expect(await firstLog()).toMatchObject({ public_reply_status: 'waiting' });
      channelHoldsRunMessage(false);

      expect((await comment()).result.outcome).toBe('run_started');

      const [old, started] = await readRunRows(organization.id);
      expect(old).toMatchObject({ status: 'cancelled', cancel_reason: 'cancelled_by_owner' });
      expect(started).toMatchObject({ status: 'running', once_key: POST });
      expect(await readOpenRunKeys(organization.id)).toEqual([
        `${automation.id}:${contact.id}:${started!.id}`,
      ]);
      // No DM went, so the reply that would name one goes with the run.
      expect(await firstLog()).toMatchObject({
        overall_status: 'cancelled',
        public_reply_status: 'skipped',
        public_reply_skip_reason: 'cancelled_by_owner',
      });
      expect(port.cancelled).toEqual([
        {
          organizationId: organization.id,
          by: 'run',
          id: stuck!.id,
          reason: 'cancelled_by_owner',
        },
      ]);
    });

    it('the same post, its message still to come: `once_per_post`, the run untouched', async () => {
      await commentAutomation();
      await comment();
      channelHoldsRunMessage(true);
      expect((await comment()).result.outcome).toBe('comment_logged');
      const runs = await readRunRows(organization.id);
      expect(runs.map((run) => run.status)).toEqual(['running']);
      const logs = await readCommentLogRows(organization.id);
      expect(logs.map((log) => log.ignored_reason)).toEqual([null, 'once_per_post']);
    });

    /** Her comment's run whose hello went and that is stuck at its list message. */
    async function stuckAfterDirectMessage() {
      const automation = await commentAutomation();
      await comment();
      await report('hello', 'sent');
      const [run] = await readRunRows(organization.id);
      await tap(run!.public_id, automation.public_id);
      const stuck = await readRunRow(run!.id);
      expect(stuck).toMatchObject({
        status: 'running',
        current_step: 'messages',
        direct_message_sent_at: expect.any(Date),
      });
      channelHoldsRunMessage(false);
      return stuck!;
    }

    it('the same post, its DM went: still `once_per_post`', async () => {
      await stuckAfterDirectMessage();
      expect((await comment()).result.outcome).toBe('comment_logged');
      expect(await readRunRows(organization.id)).toHaveLength(1);
      const logs = await readCommentLogRows(organization.id);
      expect(logs.map((log) => log.ignored_reason)).toEqual([null, 'once_per_post']);
    });

    it('a freed run whose DM went keeps its waiting public reply and hide (D41, D43)', async () => {
      const stuck = await stuckAfterDirectMessage();
      port.cancelled.length = 0;

      expect((await comment({ mediaId: OTHER_POST })).result.outcome).toBe('run_started');

      expect(await readRunRow(stuck.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'cancelled_by_owner',
      });
      expect(await firstLog()).toMatchObject({
        overall_status: 'cancelled',
        public_reply_status: 'waiting',
        hide_status: 'waiting',
      });
      expect(port.cancelled).toEqual([]);
    });

    it('a first message (key `first`), no DM went: the stuck run ends and a new one starts', async () => {
      await liveAutomation({ trigger_type: 'first_message', keywords: [] });
      const firstMessage = async (text: string) =>
        service.handleDirectMessage({
          scope: scope(),
          channelAccountPublicId: account.public_id,
          contact: await freshContact(),
          event: event(`message:m_${nextInstagramObjectId()}`),
          kind: 'message',
          text,
          quickReplyPayload: null,
          attachmentEmail: null,
          isFirstMessage: true,
        });
      expect((await firstMessage('hello there')).outcome).toBe('run_started');
      const [stuck] = await readRunRows(organization.id);
      expect(stuck).toMatchObject({ once_key: 'first', direct_message_sent_at: null });
      channelHoldsRunMessage(false);

      expect((await firstMessage('anyone there?')).outcome).toBe('run_started');

      const runs = await readRunRows(organization.id);
      expect(runs.map((run) => [run.status, run.cancel_reason, run.once_key])).toEqual([
        ['cancelled', 'cancelled_by_owner', 'first'],
        ['running', null, 'first'],
      ]);
    });
  });

  it('an opted-out person’s message no automation takes is ignored `opted_out`; she stays opted out (S-PDM-15)', async () => {
    await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
    await getOperatorDatabase().execute(
      sql`UPDATE app.contacts SET opted_out_at = now() WHERE id = ${contact.id}`,
    );

    expect(await directMessage('hi')).toMatchObject({
      outcome: 'ignored',
      ignoredReason: 'opted_out',
    });
    expect(await readRunRows(organization.id)).toEqual([]);
    expect((await freshContact()).opted_out_at).toEqual(expect.any(Date));
  });

  it('a keyword comment written before her stop word leaves her opted out and starts no run (#15, NA1)', async () => {
    await liveAutomation({ keywords: ['guide'] });
    // Her stop word came after the comment the re-check now reads again.
    await getOperatorDatabase().execute(
      sql`UPDATE app.contacts SET opted_out_at = now() + interval '1 hour' WHERE id = ${contact.id}`,
    );

    const { result } = await comment();

    expect(result).toMatchObject({ outcome: 'ignored', ignoredReason: 'opted_out' });
    expect(await readRunRows(organization.id)).toEqual([]);
    expect(port.steps()).toEqual([]);
    expect((await freshContact()).opted_out_at).toEqual(expect.any(Date));
  });

  // Review of #15: STOP, a keyword comment while no comment automation was live (unlogged), STOP
  // again, then go-live — the re-check reads the comment again. Her last word was STOP.
  it('a keyword comment between two stop words leaves her opted out at the re-check (#15 review)', async () => {
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
    const stop = (optedOutAt: Date) =>
      withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          contactService.recordContactOptOut({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
            optedOutAt,
          }),
      });
    const contactService = new ContactService(
      new ContactRepository(),
      {} as OrganizationService,
      [],
      async () => null,
    );
    await stop(at(120));
    const commentId = nextInstagramObjectId();
    const commentAt = at(60);
    const secondStop = at(30);
    await stop(secondStop);
    await liveAutomation({ keywords: ['guide'] });

    const recheck = await service.startCommentRun({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: {
        eventKey: `comment:${commentId}:recheck:9`,
        eventId: commentId,
        occurredAt: commentAt,
        isLastAttempt: false,
      },
      kind: 'comment',
      commentId,
      mediaId: POST,
      parentCommentId: null,
      text: 'guide please',
      commenterUsername: 'jordan.lee',
    });

    expect(recheck).toMatchObject({ outcome: 'ignored', ignoredReason: 'opted_out' });
    expect(await readRunRows(organization.id)).toEqual([]);
    expect(port.steps()).toEqual([]);
    expect((await freshContact()).opted_out_at).toEqual(secondStop);
  });

  it('a keyword comment written after her stop word still restarts her (D49, #15)', async () => {
    await liveAutomation({ keywords: ['guide'] });
    await getOperatorDatabase().execute(
      sql`UPDATE app.contacts SET opted_out_at = now() - interval '1 hour' WHERE id = ${contact.id}`,
    );

    expect((await comment()).result.outcome).toBe('run_started');
    expect((await freshContact()).opted_out_at).toBeNull();
    expect(port.steps()).toEqual(['hello']);
  });

  it('any other start while her run is open is ignored run_in_progress (AU23)', async () => {
    await liveAutomation({ trigger_type: 'story_reply', keywords: [] });
    expect((await directMessage('love it', 'story_reply', '17910000000000001')).outcome).toBe(
      'run_started',
    );
    expect((await directMessage('and this', 'story_reply', '17910000000000002')).outcome).toBe(
      'ignored',
    );
    expect(await readRunRows(organization.id)).toHaveLength(1);
  });

  // fix-automation-delivery-and-builder #21: a step turned off while her run waits at it (the edit
  // ends only the runs held by a waiting message) neither keeps her there nor asks her again.
  describe('a run that waits at a step a live edit turned off (#21)', () => {
    const question = { on: true, wordings: ['Tell me?'] };
    const everyStep = () =>
      stepsWith({
        hello: undefined,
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
        email: question,
        phone: question,
      });

    async function turnOff({
      automation,
      parts,
    }: {
      automation: AutomationFixtureRow;
      parts: ReadonlyArray<'follow' | 'email' | 'phone'>;
    }) {
      const steps = everyStep();
      for (const part of parts) steps[part] = { ...steps[part], on: false } as never;
      await getOperatorDatabase()
        .update(automations)
        .set({ steps })
        .where(eq(automations.id, automation.id));
    }

    async function runAtFollowCheck() {
      const automation = await liveAutomation({
        trigger_type: 'story_reply',
        keywords: [],
        steps: everyStep(),
      });
      await directMessage('love it', 'story_reply', '17910000000000001');
      const [run] = await readRunRows(organization.id);
      return { automation, run: run! };
    }

    it('her follow tap goes on to the next step, with no check and no new ask', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      await turnOff({ automation, parts: ['follow'] });
      const result = await tap(run.public_id, automation.public_id, 'follow');
      expect(result.outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['follow_check', 'follow', 'email']);
    });

    it('a check already out that answers "not following" asks nothing and goes on', async () => {
      const { automation } = await runAtFollowCheck();
      await turnOff({ automation, parts: ['follow'] });
      await report('follow_check', 'sent', 'not_following');
      expect(port.steps()).toEqual(['follow_check', 'email']);
    });

    it.each([
      ['follow', ['follow'], ['follow_check', 'follow', 'email']],
      ['email', ['email'], ['follow_check', 'email', 'phone']],
      ['phone', ['email', 'phone'], ['follow_check', 'phone', 'messages#1']],
    ] as const)(
      'an unclear %s ask is not sent again on her next message: the run goes on',
      async (step, parts, steps) => {
        const { automation } = await runAtFollowCheck();
        if (step === 'phone') await turnOff({ automation, parts: ['email'] });
        await report('follow_check', 'sent', step === 'follow' ? 'not_following' : 'following');
        await report(step, 'unknown');
        await turnOff({ automation, parts });
        expect((await directMessage('hello?')).outcome).toBe('run_continued');
        expect(port.steps()).toEqual(steps);
      },
    );
  });

  it('an unknown result is never sent again by itself: the run waits for any message of hers (D17, AU25)', async () => {
    await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
    await directMessage('price?');
    const [run] = await readRunRows(organization.id);
    await report('hello', 'unknown');
    expect(await readRunRow(run!.id)).toMatchObject({
      status: 'waiting',
      waiting_for: 'any',
      direct_message_sent_at: expect.any(Date),
    });
    expect(port.steps()).toEqual(['hello']);
    expect((await directMessage('hello?')).outcome).toBe('run_continued');
    expect(port.steps()).toEqual(['hello', 'hello']);
    expect((await readRunRow(run!.id))?.status).toBe('running');
  });

  it('a run waiting on a paused automation (keep) leaves her DM to the live ones; the run stays waiting (fix-lane-eight-edge-cases AR1, #36)', async () => {
    const paused = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['alpha'] });
    expect((await directMessage('alpha')).outcome).toBe('run_started');
    const [heldRun] = await readRunRows(organization.id);
    await report('hello', 'sent');
    await getOperatorDatabase().execute(
      sql`UPDATE app.automations SET status = 'paused' WHERE id = ${paused.id}`,
    );
    const live = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['beta'] });

    expect((await directMessage('beta')).outcome).toBe('run_started');
    expect(port.steps()).toEqual(['hello', 'hello']);
    const runs = await readRunRows(organization.id);
    expect(runs.find((run) => run.automation_id === live.id)).toMatchObject({ status: 'running' });
    expect(await readRunRow(heldRun!.id)).toMatchObject({
      status: 'waiting',
      waiting_for: 'opening_message_button',
    });
    expect(await readRunEventTrail(heldRun!.id)).not.toContain('hello_tapped:-');
  });

  it('each story mention or repost with no story id starts its own run; the same event again is kept once (fix-lane-eight-edge-cases AR3, #45)', async () => {
    const thanks: AutomationSteps = {
      messages: [{ kind: 'text', wait_minutes: 0, text: 'Thanks for sharing!' }],
    };
    const storyEvent = async ({ isRepost, eventKey }: { isRepost: boolean; eventKey: string }) =>
      service.handleDirectMessage({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(eventKey),
        kind: isRepost ? 'message' : 'story_mention',
        text: null,
        quickReplyPayload: null,
        attachmentEmail: null,
        ...(isRepost ? { isStoryShare: true } : {}),
      });
    for (const isRepost of [false, true]) {
      const automation = await liveAutomation({
        trigger_type: isRepost ? 'story_repost' : 'story_mention',
        keywords: [],
        steps: thanks,
      });
      const [first, second] = [nextInstagramObjectId(), nextInstagramObjectId()];
      for (const mid of [first, second]) {
        expect((await storyEvent({ isRepost, eventKey: `message:${mid}` })).outcome).toBe(
          'run_started',
        );
        await report('messages', 'sent');
      }
      expect((await storyEvent({ isRepost, eventKey: `message:${first}` })).outcome).toBe(
        'already_handled',
      );
      const prefix = isRepost ? 'repost' : 'mention';
      const runs = (await readRunRows(organization.id)).filter(
        (run) => run.automation_id === automation.id,
      );
      expect(runs.map((run) => [run.status, run.once_key])).toEqual([
        ['completed', `${prefix}:${first}`],
        ['completed', `${prefix}:${second}`],
      ]);
    }
  });

  describe('no hidden hello on a start whose builder shows no hello step (bug 35)', () => {
    /** The steps saved before 22 Dec 2026: the hello on, though the builder shows no hello step. */
    const hiddenHello = stepsWith();

    /** Her DM to the account: plain words, a shared post, a story event or her very first message. */
    async function writes({
      kind = 'message',
      storyId,
      isFirstMessage = false,
      isStoryShare = false,
      isOwnSharedPost = false,
    }: {
      kind?: 'message' | 'story_reply' | 'story_mention' | 'shared_post';
      isOwnSharedPost?: boolean;
      storyId?: string;
      isFirstMessage?: boolean;
      isStoryShare?: boolean;
    } = {}) {
      return service.handleDirectMessage({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(`message:m_${nextInstagramObjectId()}`),
        kind,
        text: 'love this',
        quickReplyPayload: null,
        attachmentEmail: null,
        isFirstMessage,
        isStoryShare,
        isOwnSharedPost,
        ...(storyId === undefined ? {} : { storyId }),
      });
    }

    /** Her tap that opens the chat: an ig.me link, a conversation starter or an ad's "Send message". */
    async function opens(
      input:
        | { kind: 'ref_link'; refCode: string }
        | { kind: 'starter_question'; starterQuestion: string }
        | { kind: 'ad_message'; adId: string },
    ) {
      return service.handleButtonClick({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(`referral:${nextInstagramObjectId()}`),
        ...input,
      });
    }

    /** The "vip" tag added to or removed from her while her chat window is open. */
    async function tagged(change: 'added' | 'removed') {
      await updateContactActivity({
        contactId: contact.id,
        values: { last_direct_message_received_at: new Date() },
      });
      return service.startTagRun({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event('tag:101'),
        change,
        tag: 'vip',
        tagEventId: 101,
        chainNumber: 0,
        sourceAutomationId: null,
      });
    }

    /** Every start without a hello step: the columns it needs and the event that starts it. */
    const STARTS_WITHOUT_HELLO: Record<
      string,
      { columns: Record<string, unknown>; start: () => Promise<{ outcome: string }> }
    > = {
      ref_link: {
        columns: { ref_code: 'spring' },
        start: () => opens({ kind: 'ref_link', refCode: 'spring' }),
      },
      starter_question: {
        columns: { starter_questions: ['Where is my order?'] },
        start: () => opens({ kind: 'starter_question', starterQuestion: 'Where is my order?' }),
      },
      story_reply: {
        columns: {},
        start: () => writes({ kind: 'story_reply', storyId: nextInstagramObjectId() }),
      },
      story_mention: { columns: {}, start: () => writes({ kind: 'story_mention' }) },
      story_repost: { columns: {}, start: () => writes({ isStoryShare: true }) },
      shared_post: {
        columns: {},
        start: () => writes({ kind: 'shared_post', isOwnSharedPost: true }),
      },
      first_message: { columns: {}, start: () => writes({ isFirstMessage: true }) },
      default_reply: {
        columns: { default_reply_mode: 'every_time' },
        start: () => writes(),
      },
      tag_added: { columns: { trigger_tag: 'vip' }, start: () => tagged('added') },
      tag_removed: { columns: { trigger_tag: 'vip' }, start: () => tagged('removed') },
      ad_message: {
        columns: { ad_id: '1203' },
        start: () => opens({ kind: 'ad_message', adId: '1203' }),
      },
    };

    it('covers every way to start without a hello step', () => {
      expect(Object.keys(STARTS_WITHOUT_HELLO).sort()).toEqual(
        AUTOMATION_TRIGGER_TYPES.filter((type) => !hasAutomationHelloStep(type)).sort(),
      );
    });

    it.each(Object.keys(STARTS_WITHOUT_HELLO))(
      "a live %s automation with a stored hello on sends only the owner's message and never waits",
      async (triggerType) => {
        const { columns, start } = STARTS_WITHOUT_HELLO[triggerType]!;
        await liveAutomation({
          trigger_type: triggerType,
          keywords: [],
          steps: hiddenHello,
          ...columns,
        });

        expect((await start()).outcome).toBe('run_started');

        expect(port.steps()).toEqual(['messages#1']);
        expect(port.last('messages')).toMatchObject({ messageNumber: 1, messageKind: 'text' });
        const [run] = await readRunRows(organization.id);
        expect(run?.version_numbers).not.toHaveProperty('hello');
        await report('messages', 'sent');
        expect(await readRunRow(run!.id)).toMatchObject({ status: 'completed', waiting_for: null });
        expect(port.steps()).toEqual(['messages#1']);
      },
    );

    it('a comment and an @mention with the hello on still send it and go on after her tap', async () => {
      const guide = await liveAutomation({ keywords: ['guide'], steps: hiddenHello });
      await comment();
      const mentioned = await liveAutomation({
        trigger_type: 'mention',
        keywords: [],
        steps: hiddenHello,
      });
      for (const automation of [guide, mentioned]) {
        if (automation === mentioned) {
          await service.startMentionRun({
            scope: scope(),
            channelAccountPublicId: account.public_id,
            contact: await freshContact(),
            event: event(`mention:${OTHER_POST}:1`, 'igmn_aaaaaaaaaaaaaaaaaaaaa'),
            source: 'comment',
            mediaId: OTHER_POST,
            commentId: nextInstagramObjectId(),
          });
        }
        expect(port.steps().at(-1)).toBe('hello');
        await report('hello', 'sent');
        const run = (await readRunRows(organization.id)).at(-1);
        expect(run).toMatchObject({
          automation_id: automation.id,
          status: 'waiting',
          waiting_for: 'opening_message_button',
        });
        expect((await tap(run!.public_id, automation.public_id)).outcome).toBe('run_continued');
        expect(port.steps().at(-1)).toBe('messages#1');
        await report('messages', 'sent');
        expect(await readRunRow(run!.id)).toMatchObject({ status: 'completed' });
      }
    });

    it('a keyword DM automation with the hello on still sends its hello first', async () => {
      await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['guide'], steps: hiddenHello });
      const result = await directMessage('guide please');
      expect(result.outcome).toBe('run_started');
      expect(port.steps()).toEqual(['hello']);
    });

    it("the automation's own way to start decides: a keyword DM started by a story reply keeps its hello (D8)", async () => {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['guide'],
        also_start_from: ['story_reply'],
        steps: hiddenHello,
      });
      const result = await directMessage('guide please', 'story_reply', nextInstagramObjectId());
      expect(result.outcome).toBe('run_started');
      expect(port.steps()).toEqual(['hello']);
    });

    it('a hidden hello still waiting when the fix lands is skipped, and the run goes on with the message of the owner', async () => {
      const automation = await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['love'],
        steps: hiddenHello,
      });
      await directMessage('love this');
      expect(port.steps()).toEqual(['hello']);
      await getOperatorDatabase().execute(
        sql`UPDATE app.automations SET trigger_type = 'story_reply', keywords = '{}'::text[]
            WHERE id = ${automation.id}`,
      );

      await report('hello', 'skipped', 'cancelled_by_owner');

      expect(port.steps()).toEqual(['hello', 'messages#1']);
      await report('messages', 'sent');
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'completed' });
    });

    it('a hidden hello already on its way when the fix lands makes no nudge: the run waits for her tap', async () => {
      const automation = await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['love'],
        steps: stepsWith({ hello: { ...hiddenHello.hello!, nudge: true } }),
      });
      await directMessage('love this');
      await getOperatorDatabase().execute(
        sql`UPDATE app.automations SET trigger_type = 'story_reply', keywords = '{}'::text[]
            WHERE id = ${automation.id}`,
      );

      await report('hello', 'sent');

      expect(port.steps()).toEqual(['hello']);
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'waiting', waiting_for: 'opening_message_button' });
    });

    it('a story run already waiting on a hello sent before the fix carries on at her tap (D9)', async () => {
      // The run started while its hello was still sent; the automation is then the story start
      // an automation saved before 22 Dec 2026 is.
      const automation = await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['love'],
        steps: hiddenHello,
      });
      await directMessage('love this');
      await report('hello', 'sent');
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'waiting', waiting_for: 'opening_message_button' });
      // … and with its stored hello switched off, as the data fix leaves it.
      await getOperatorDatabase().execute(
        sql`UPDATE app.automations SET trigger_type = 'story_reply', keywords = '{}'::text[],
              steps = jsonb_set(steps, '{hello,on}', 'false'::jsonb)
            WHERE id = ${automation.id}`,
      );

      const result = await tap(run!.public_id, automation.public_id);

      expect(result.outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['hello', 'messages#1']);
      expect((await countsOf(automation.id)).tapsByVersion).toEqual({ 'hello.1': 1 });
    });
  });

  describe('a paused automation’s waiting run (fix-lane-eight-edge-cases AR1, D21)', () => {
    const pauseAutomation = (automationId: number) =>
      getOperatorDatabase().execute(
        sql`UPDATE app.automations SET status = 'paused' WHERE id = ${automationId}`,
      );

    /** Each question's step, its valid answer and where her contact keeps it. */
    const QUESTIONS: Record<
      'email' | 'phone',
      { steps: Partial<AutomationSteps>; answer: string; contactField: 'email' | 'phone' }
    > = {
      email: {
        steps: { email: { on: true, wordings: ['Your email?'] } },
        answer: 'jordan@example.com',
        contactField: 'email',
      },
      phone: {
        steps: { phone: { on: true, wordings: ['Your phone?'] } },
        answer: '+14155550123',
        contactField: 'phone',
      },
    };

    /** A DM run waiting at its question — for the answer (`sent`) or for `any` (`unknown`). */
    async function pausedRunAtQuestion({
      part,
      askResult,
    }: {
      part: 'email' | 'phone';
      askResult: 'sent' | 'unknown';
    }) {
      const paused = await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({ hello: { on: false, versions: [] }, ...QUESTIONS[part].steps }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report(part, askResult);
      expect(await readRunRow(run!.id)).toMatchObject({
        status: 'waiting',
        waiting_for: askResult === 'sent' ? part : 'any',
      });
      await pauseAutomation(paused.id);
      await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['beta'] });
      return run!;
    }

    for (const part of ['email', 'phone'] as const) {
      for (const askResult of ['sent', 'unknown'] as const) {
        it(`its ${part} question (ask ${askResult}) takes only her valid answer: other text goes on to the live automation and nothing is asked again`, async () => {
          const run = await pausedRunAtQuestion({ part, askResult });

          expect((await directMessage('beta')).outcome).toBe('run_started');
          expect(port.steps()).toEqual([part, 'hello']);
          expect(await readRunRow(run.id)).toMatchObject({
            status: 'waiting',
            version_numbers: expect.objectContaining({ [`${part}_asks`]: 1 }),
          });

          const { answer, contactField } = QUESTIONS[part];
          expect(await directMessage(answer)).toMatchObject({
            outcome: 'run_continued',
            runPublicIds: [run.public_id],
          });
          expect((await freshContact())[contactField]).toBe(answer);
          expect(await readRunEventTrail(run.id)).toContain(`${part}_received:-`);
          expect(port.steps()).toEqual([part, 'hello', 'messages#1']);
        });
      }
    }

    it('a tap on its own button still answers it', async () => {
      const paused = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['alpha'] });
      await directMessage('alpha');
      const [run] = await readRunRows(organization.id);
      await report('hello', 'sent');
      await pauseAutomation(paused.id);

      expect((await tap(run!.public_id, paused.public_id)).outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['hello', 'messages#1']);
    });

    it('a tap on its own button at an `any` wait sends the pending hello again — its open run finishes (AU14, D26)', async () => {
      const paused = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['alpha'] });
      await directMessage('alpha');
      const [run] = await readRunRows(organization.id);
      await report('hello', 'unknown');
      await pauseAutomation(paused.id);

      expect((await tap(run!.public_id, paused.public_id)).outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['hello', 'hello']);
    });

    it('a tap on its own quick reply at an `any` wait (no proof) sends the pending message again — as a button tap does (AU14, D26)', async () => {
      const paused = await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['alpha'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          messages: [
            { kind: 'quick_replies', wait_minutes: 0, text: 'Which size?', replies: ['Small'] },
            { kind: 'text', wait_minutes: 0, text: 'Noted!' },
          ],
        }),
      });
      await directMessage('alpha');
      const [run] = await readRunRows(organization.id);
      await report('messages', 'unknown');
      await pauseAutomation(paused.id);

      expect(await quickReplyTap({ run: run!, automation: paused, text: 'Small' })).toMatchObject({
        outcome: 'run_continued',
        runPublicIds: [run!.public_id],
      });
      expect(port.steps()).toEqual(['messages#1', 'messages#1']);
    });
  });

  describe('a story kind while a run of hers waits (fix-lane-eight-edge-cases D22)', () => {
    /** The catch-all that answers every message nothing else takes. */
    const catchAll = () =>
      liveAutomation({
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'We will get back to you' }] },
      });

    for (const kind of ['story_reply', 'story_mention', 'shared_post'] as const) {
      it(`a ${kind} leaves a live automation’s waiting run alone and reaches no catch-all while it waits`, async () => {
        const waitingOn = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['alpha'] });
        await directMessage('alpha');
        const [run] = await readRunRows(organization.id);
        await report('hello', 'sent');
        await catchAll();

        expect((await directMessage('love it', kind, nextInstagramObjectId())).outcome).toBe(
          'nothing_matched',
        );
        expect(port.steps()).toEqual(['hello']);
        expect(await readRunRow(run!.id)).toMatchObject({
          status: 'waiting',
          waiting_for: 'opening_message_button',
        });

        // With no live automation's run waiting on her, the catch-all answers it (AR2).
        await getOperatorDatabase().execute(
          sql`UPDATE app.automations SET status = 'paused' WHERE id = ${waitingOn.id}`,
        );
        expect((await directMessage('love it', kind, nextInstagramObjectId())).outcome).toBe(
          'run_started',
        );
        expect(port.steps()).toEqual(['hello', 'messages#1']);
      });
    }

    for (const holder of ['another account', 'a deleted automation'] as const) {
      it(`a run waiting on ${holder} does not hold a story reply back from the catch-all`, async () => {
        const holderAccount =
          holder === 'another account'
            ? await insertInstagramAccount({ organizationId: organization.id })
            : account;
        const waitingOn = await insertAutomation({
          organizationId: organization.id,
          channelAccountId: holderAccount.channel_account_id,
          status: 'live',
          trigger_type: 'dm_keyword',
          keywords: ['alpha'],
          steps: stepsWith(),
        });
        if (holder === 'a deleted automation') {
          await getOperatorDatabase().execute(
            sql`UPDATE app.automations SET deleted_at = now() WHERE id = ${waitingOn.id}`,
          );
        }
        await insertAutomationRun({
          organizationId: organization.id,
          automationId: waitingOn.id,
          contactId: contact.id,
        });
        await catchAll();

        expect(
          (await directMessage('love it', 'story_reply', nextInstagramObjectId())).outcome,
        ).toBe('run_started');
        expect(port.steps()).toEqual(['messages#1']);
      });
    }
  });

  describe('an email or phone answer that overtakes its question’s send result (fix-early-question-answer)', () => {
    /** A DM run whose first step is the email ask (and, when asked, the phone ask): its result pending. */
    async function runAtEmailQuestion(extra: Partial<AutomationSteps> = {}) {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          email: { on: true, wordings: ['Your email?', 'Drop your email'] },
          ...extra,
        }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'running', current_step: 'email_collect' });
      expect(port.steps()).toEqual(['email']);
      return run!;
    }

    const emailReceivedCount = async (runId: number) =>
      (await readRunEventTrail(runId)).filter((entry) => entry === 'email_received:-').length;

    it('AC-1: her email between the ask’s send and its saved result is kept, then applied once by the `sent` result', async () => {
      const run = await runAtEmailQuestion();

      // TB-38: her answer is taken in before the ask's `sent` result is saved.
      expect(await directMessage('jordan@example.com')).toMatchObject({
        outcome: 'answer_kept',
        runPublicIds: [run.public_id],
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'email_collect',
        version_numbers: expect.objectContaining({ email_asks: 1, email_answered_ask: 1 }),
      });
      expect((await freshContact()).email).toBe('jordan@example.com');
      expect(await emailReceivedCount(run.id)).toBe(1);

      // A second early message for the same ask keeps nothing more.
      expect((await directMessage('other@example.com')).outcome).not.toBe('answer_kept');
      expect((await freshContact()).email).toBe('jordan@example.com');

      // The late result: the run goes on from her answer — no wait for `email`, no second ask.
      await report('email', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
        waiting_for: null,
      });
      expect(port.steps()).toEqual(['email', 'messages#1']);
      // A repeat of the result does nothing more.
      await report('email', 'sent');
      expect(port.steps()).toEqual(['email', 'messages#1']);

      await report('messages', 'sent');
      expect((await readRunRow(run.id))?.status).toBe('completed');
      expect(await emailReceivedCount(run.id)).toBe(1);
    });

    it('AC-1: a retried early answer is `already_handled` — never kept twice', async () => {
      const run = await runAtEmailQuestion();
      const answer = {
        scope: scope(),
        channelAccountPublicId: account.public_id,
        event: event(`message:m_${nextInstagramObjectId()}`),
        kind: 'message' as const,
        text: 'jordan@example.com',
        quickReplyPayload: null,
        attachmentEmail: null,
      };
      expect(
        (await service.handleDirectMessage({ ...answer, contact: await freshContact() })).outcome,
      ).toBe('answer_kept');
      expect(
        (await service.handleDirectMessage({ ...answer, contact: await freshContact() })).outcome,
      ).toBe('already_handled');
      expect(await emailReceivedCount(run.id)).toBe(1);
    });

    it('AC-2: an early phone answer is kept, and an `unknown` ask result goes on as `sent` — her answer proves it arrived', async () => {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          phone: { on: true, wordings: ['Phone?'] },
        }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'running', current_step: 'phone_collect' });

      expect((await directMessage('+14155550123')).outcome).toBe('answer_kept');
      expect((await freshContact()).phone).toBe('+14155550123');

      await report('phone', 'unknown');
      const moved = await readRunRow(run!.id);
      expect(moved?.waiting_for).toBeNull();
      expect(moved?.current_step).toBe('messages');
      expect(port.steps()).toEqual(['phone', 'messages#1']);
      expect(
        (await readRunEventTrail(run!.id)).filter((entry) => entry === 'phone_received:-'),
      ).toHaveLength(1);
    });

    it('AC-3: invalid early text is not kept — the ask’s result then waits for her email as before', async () => {
      const run = await runAtEmailQuestion();
      expect((await directMessage('ok thanks')).outcome).toBe('nothing_matched');
      expect((await readRunRow(run.id))?.version_numbers).not.toHaveProperty('email_answered_ask');

      await report('email', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'email' });
      expect(port.steps()).toEqual(['email']);
      // The waiting path is unchanged.
      expect((await directMessage('jordan@example.com')).outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['email', 'messages#1']);
      expect(await emailReceivedCount(run.id)).toBe(1);
    });

    it('AC-3: after a wrong answer the ask goes again — her email before that ask’s result is kept for the new ask', async () => {
      const run = await runAtEmailQuestion();
      await report('email', 'sent');
      expect((await directMessage('not an email')).outcome).toBe('answer_invalid');
      expect(port.steps()).toEqual(['email', 'email']);

      expect((await directMessage('jordan@example.com')).outcome).toBe('answer_kept');
      expect((await readRunRow(run.id))?.version_numbers).toMatchObject({
        email_asks: 2,
        email_answered_ask: 2,
      });
      await report('email', 'sent');
      expect(port.steps()).toEqual(['email', 'email', 'messages#1']);
      expect(await emailReceivedCount(run.id)).toBe(1);
    });
  });

  describe('a late proof after an `unknown` (fix-late-send-proof)', () => {
    it('B1 (AC-1): the last list message proved `sent` late moves the run waiting for `any` on — it completes', async () => {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({ hello: { on: false, versions: [] } }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report('messages', 'unknown');
      expect(await readRunRow(run!.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });

      // Its echo (or Meta's id, or her tap) proves it went out: the run hears `sent`.
      await report('messages', 'sent');

      expect(await readRunRow(run!.id)).toMatchObject({
        status: 'completed',
        waiting_for: null,
        last_message_number: 1,
      });
      expect(port.steps()).toEqual(['messages#1']);
    });

    it('B1 (AC-1): a late `failed`, or a `sent` for a step the run does not wait at, leaves it waiting for `any`', async () => {
      await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report('hello', 'unknown');

      await report('hello', 'failed', 'person_error');
      await reportMessageResult({
        service,
        scope: scope(),
        organizationId: organization.id,
        message: { ...port.last('hello'), step: 'messages', messageNumber: 1 },
        result: 'sent',
      });

      expect(await readRunRow(run!.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(port.steps()).toEqual(['hello']);
    });

    it('B2 (AC-2): a hello left `unknown`, proved `sent` by her tap and then tapped, is never saved again — the run goes on to message 1', async () => {
      const automation = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report('hello', 'unknown');

      // Her tap's unit: the tapped hello proved `sent` (told to the run), then the tap itself.
      await report('hello', 'sent');
      expect(await tap(run!.public_id, automation.public_id)).toMatchObject({
        outcome: 'run_continued',
      });

      expect(port.steps().filter((step) => step === 'hello')).toHaveLength(1);
      expect(port.steps().at(-1)).toBe('messages#1');
      expect(await readRunRow(run!.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
      });
    });
  });

  describe("her tap on an automation's quick reply (fix-lane-eight-edge-cases AC4, #41, D25)", () => {
    /** SIZE asks "Which size?" with two quick replies, then says "Noted!"; MEDIUM starts on "medium". */
    async function sizeAndMedium() {
      const size = await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['size'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          messages: [
            {
              kind: 'quick_replies',
              wait_minutes: 0,
              text: 'Which size?',
              replies: ['Small', 'Medium'],
            },
            { kind: 'text', wait_minutes: 0, text: 'Noted!' },
          ],
        }),
      });
      const medium = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['medium'] });
      await liveAutomation({
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'We will get back to you' }] },
      });
      await directMessage('size');
      const [run] = await readRunRows(organization.id);
      return { size, medium, run: run! };
    }

    const runsOf = async (automationId: number) =>
      (await readRunRows(organization.id)).filter((row) => row.automation_id === automationId);

    it('its message left `unknown`, proved `sent` by the tap: never sent again, the next message goes, and her text starts nothing on top', async () => {
      const { size, medium, run } = await sizeAndMedium();
      await report('messages', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });

      // Her tap's unit: the tapped message proved `sent` (told to the run), then the tap itself.
      await report('messages', 'sent');
      expect(
        await quickReplyTap({ run, automation: size, text: 'Medium', isSendProved: true }),
      ).toMatchObject({ outcome: 'ignored', ignoredReason: 'run_not_waiting' });

      expect(port.steps()).toEqual(['messages#1', 'messages#2']);
      expect(await runsOf(medium.id)).toEqual([]);
    });

    it('a tap that moves no run is her text up to level 3: a keyword starts its automation, the catch-all never answers', async () => {
      const { size, medium, run } = await sizeAndMedium();
      await report('messages', 'sent');
      await report('messages', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'completed' });

      expect(await quickReplyTap({ run, automation: size, text: 'Medium' })).toMatchObject({
        outcome: 'run_started',
      });
      expect(await runsOf(medium.id)).toHaveLength(1);
      expect(await quickReplyTap({ run, automation: size, text: 'Small' })).toMatchObject({
        outcome: 'nothing_matched',
      });
      expect(port.steps()).toEqual(['messages#1', 'messages#2', 'hello']);
    });
  });

  describe('a comment’s first DM proved `sent` late (fix-late-proof-public-reply B8)', () => {
    /** A comment run with its public reply and hide on; its hello is saved and waits for a result. */
    async function replyingCommentRun() {
      const automation = await liveAutomation({
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!'],
        is_hide_comment_after_direct_message_enabled: true,
      });
      await comment();
      const [run] = await readRunRows(organization.id);
      return { automation, run: run! };
    }

    /** How many public replies and hides the run saved through the port. */
    function replyAndHideCount() {
      const steps = port.steps();
      return {
        publicReplies: steps.filter((step) => step === 'public_reply').length,
        hides: steps.filter((step) => step === 'hide_comment').length,
      };
    }

    async function onlyLog() {
      const [log] = await readCommentLogRows(organization.id);
      if (log === undefined) throw new Error('no comment log');
      return log;
    }

    it('AC-1: a hello `unknown`, then proved `sent` (Meta’s id, the echo or her tap), makes the public reply and the hide once', async () => {
      const { run } = await replyingCommentRun();
      await report('hello', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(replyAndHideCount()).toEqual({ publicReplies: 0, hides: 0 });
      expect(await onlyLog()).toMatchObject({ public_reply_status: 'off', hide_status: 'off' });

      await report('hello', 'sent');

      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
      expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
      expect(await onlyLog()).toMatchObject({
        opening_dm_status: 'sent',
        public_reply_status: 'waiting',
        hide_status: 'waiting',
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'waiting',
        waiting_for: 'opening_message_button',
      });
    });

    it('AC-2: a hello `sent` at once makes the public reply and the hide as before', async () => {
      await replyingCommentRun();
      await report('hello', 'sent');

      expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
      expect(await onlyLog()).toMatchObject({
        public_reply_status: 'waiting',
        hide_status: 'waiting',
      });
    });

    it('AC-3: a hello `unknown`, then a late `failed`, makes neither — the run still waits for `any`', async () => {
      const { run } = await replyingCommentRun();
      await report('hello', 'unknown');

      await report('hello', 'failed', 'person_error');

      expect(replyAndHideCount()).toEqual({ publicReplies: 0, hides: 0 });
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(await onlyLog()).toMatchObject({ public_reply_status: 'off', hide_status: 'off' });
    });

    it('AC-4: a second proof of the same hello makes no second reply or hide', async () => {
      await replyingCommentRun();
      await report('hello', 'unknown');
      await report('hello', 'sent');

      await report('hello', 'sent');

      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
    });

    it('AC-5: a later DM `unknown`, then proved `sent`, makes no reply or hide — they followed the hello already', async () => {
      const { automation, run } = await replyingCommentRun();
      await report('hello', 'sent');
      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
      await tap(run.public_id, automation.public_id);
      await report('messages', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });

      await report('messages', 'sent');

      expect(await readRunRow(run.id)).toMatchObject({ status: 'completed' });
      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
    });
  });

  describe('"Reply like a person" with no hour cap makes every public reply (fix-instagram-flow-tests S-SEND-19, S-SEND-31)', () => {
    /** A comment run of a "Reply like a person" automation; its hello `sent` with a draw of 99. */
    async function likePersonReplyLog(publicReplyHourLimit: number | null) {
      await liveAutomation({
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!', 'Check your inbox', 'Look in your DMs'],
        is_reply_like_person_enabled: true,
        public_reply_hour_limit: publicReplyHourLimit,
      });
      await comment();
      // The skip draw: 99 of 100 — over the 80 % chance, so a capped automation skips its reply.
      draws.push(99, 99, 99);
      await report('hello', 'sent');
      const [log] = await readCommentLogRows(organization.id);
      return log;
    }

    it('limit `0` (no cap): the reply is made whatever the draw', async () => {
      const log = await likePersonReplyLog(0);
      expect(port.steps()).toEqual(['hello', 'public_reply']);
      expect(log).toMatchObject({ public_reply_status: 'waiting', public_reply_skip_reason: null });
    });

    it.each([[60], [null]])(
      'limit %s (a cap): the draw over 80 still skips the reply `random` (S-STEP-14)',
      async (publicReplyHourLimit) => {
        const log = await likePersonReplyLog(publicReplyHourLimit);
        expect(port.steps()).toEqual(['hello']);
        expect(log).toMatchObject({
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'random',
        });
      },
    );
  });

  describe('a first DM the lane holds makes the public reply at once (fix-instagram-flow-tests S-SEND-19, S-SEND-38, S-SEND-45)', () => {
    async function commentRunWithReplyAndHide() {
      await liveAutomation({
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!'],
        is_hide_comment_after_direct_message_enabled: true,
      });
    }

    it('held (a lane stop, quiet hours, replies ahead): the public reply at the save; the hide and no second reply after the DM `sent`', async () => {
      await commentRunWithReplyAndHide();
      port.nextHeldCount = 1;
      await comment();
      expect(port.steps()).toEqual(['hello', 'public_reply']);
      const [held] = await readCommentLogRows(organization.id);
      expect(held).toMatchObject({
        opening_dm_status: 'waiting',
        public_reply_status: 'waiting',
        hide_status: 'off',
      });

      await report('hello', 'sent');
      expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
      const [sent] = await readCommentLogRows(organization.id);
      expect(sent).toMatchObject({
        opening_dm_status: 'sent',
        public_reply_status: 'waiting',
        hide_status: 'waiting',
      });
    });

    it('not held (the lane takes it now): no public reply before the DM `sent` (S-STEP-17)', async () => {
      await commentRunWithReplyAndHide();
      await comment();
      expect(port.steps()).toEqual(['hello']);
      await report('hello', 'sent');
      expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
    });
  });

  describe('her answer while the run waits for `any` after an `unknown` question (fix-unknown-question-reask B6)', () => {
    /** A DM run whose first step is the `part` ask, its send ended `unknown`: the run waits for `any`. */
    async function runWaitingAfterUnknownAsk(part: 'email' | 'phone') {
      const question = { on: true, wordings: ['Your answer?', 'Drop your answer'] };
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          ...(part === 'email' ? { email: question } : { phone: question }),
        }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report(part, 'unknown');
      expect(await readRunRow(run!.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(port.steps()).toEqual([part]);
      return run!;
    }

    const receivedCount = async (runId: number, part: 'email' | 'phone') =>
      (await readRunEventTrail(runId)).filter((entry) => entry === `${part}_received:-`).length;

    it('AC-1 (TB-39): her valid phone is taken as the answer — the question is not asked again; its late `sent` changes nothing', async () => {
      const run = await runWaitingAfterUnknownAsk('phone');

      // The question reached her after all: her answer comes before its echo.
      expect(await directMessage('+14155550123')).toMatchObject({
        outcome: 'run_continued',
        runPublicIds: [run.public_id],
      });
      expect((await freshContact()).phone).toBe('+14155550123');
      expect(await receivedCount(run.id, 'phone')).toBe(1);
      expect(port.steps()).toEqual(['phone', 'messages#1']);
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
        waiting_for: null,
        version_numbers: expect.objectContaining({ phone_asks: 1 }),
      });

      // Its echo then proves the question `sent`: the run, already past it, does not move.
      await report('phone', 'sent');
      expect(port.steps()).toEqual(['phone', 'messages#1']);
      expect((await readRunRow(run.id))?.current_step).toBe('messages');

      await report('messages', 'sent');
      expect((await readRunRow(run.id))?.status).toBe('completed');
      expect(await receivedCount(run.id, 'phone')).toBe(1);
    });

    it('AC-1: her valid email is taken the same way', async () => {
      const run = await runWaitingAfterUnknownAsk('email');

      expect((await directMessage('jordan@example.com')).outcome).toBe('run_continued');
      expect((await freshContact()).email).toBe('jordan@example.com');
      expect(await receivedCount(run.id, 'email')).toBe(1);
      expect(port.steps()).toEqual(['email', 'messages#1']);
    });

    it('AC-2: invalid text while waiting for `any` asks the question again, as before (D17)', async () => {
      const run = await runWaitingAfterUnknownAsk('phone');

      expect((await directMessage('what was that?')).outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['phone', 'phone']);
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'phone_collect',
        version_numbers: expect.objectContaining({ phone_asks: 2 }),
      });
      expect(await receivedCount(run.id, 'phone')).toBe(0);
    });
  });

  it('a move down skips the email and phone asks, and a waiting email run moves on (AU26, D57)', async () => {
    planSwitches = {};
    await liveAutomation({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      steps: stepsWith({
        hello: { on: false, versions: [] },
        email: { on: true, wordings: ['Email?'] },
        phone: { on: true, wordings: ['Phone?'] },
      }),
    });
    await directMessage('price');
    expect(port.steps()).toEqual(['messages#1']);
  });

  it('a run waiting for her email when the move down takes effect moves on to its next step at her next message (AC-23.4)', async () => {
    await liveAutomation({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      steps: stepsWith({
        hello: { on: false, versions: [] },
        email: { on: true, wordings: ['Email?'] },
      }),
    });
    await directMessage('price');
    expect(port.steps()).toEqual(['email']);
    // The ask is sent: the run now waits for her email.
    await report('email', 'sent');
    const [waiting] = await readRunRows(organization.id);
    expect(waiting).toMatchObject({ waiting_for: 'email' });

    // The move down takes effect: the plan's email ask is off; her next message moves the run on.
    planSwitches = {};
    const answered = await directMessage('hi again');
    expect(answered.outcome).toBe('run_continued');
    expect(port.steps()).toEqual(['email', 'messages#1']);
  });

  it('a list message whose window closed cancels the run window_closed; a failed one fails it (D29)', async () => {
    const automation = await liveAutomation({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      steps: stepsWith({ hello: { on: false, versions: [] } }),
    });
    port.nextSkips.push('window_closed');
    await directMessage('price');
    const [closed] = await readRunRows(organization.id);
    expect(closed).toMatchObject({ status: 'cancelled', cancel_reason: 'window_closed' });
    expect(await readOpenRunKeys(organization.id)).toEqual([]);

    await getOperatorDatabase()
      .update(automation_runs)
      .set({ once_key: 'dm:elsewhere' })
      .where(eq(automation_runs.id, closed!.id));
    await directMessage('price');
    await report('messages', 'failed', 'user_not_found');
    const failed = (await readRunRows(organization.id)).at(-1);
    expect(failed).toMatchObject({ status: 'failed', automation_id: automation.id });
    expect(failed?.error_message).toContain('user_not_found');
  });

  it('a tag start needs her window open and stops at chain 3; its tags go one chain further (D45)', async () => {
    const source = await liveAutomation({
      trigger_type: 'tag_added',
      trigger_tag: 'vip',
      steps: stepsWith({
        hello: { on: false, versions: [] },
        tags: { on: true, list: ['nurtured'] },
      }),
    });
    const tagInput = async (chainNumber: number) => ({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`tag:${chainNumber}`),
      change: 'added' as const,
      tag: 'vip',
      tagEventId: 100 + chainNumber,
      chainNumber,
      sourceAutomationId: null,
    });
    expect((await service.startTagRun(await tagInput(0))).outcome).toBe('ignored');
    await updateContactActivity({
      contactId: contact.id,
      values: { last_direct_message_received_at: new Date() },
    });
    expect((await service.startTagRun(await tagInput(3))).outcome).toBe('ignored');
    expect((await service.startTagRun(await tagInput(1))).outcome).toBe('run_started');
    const [run] = await readRunRows(organization.id);
    expect(run).toMatchObject({ once_key: 'tag:vip:101', version_numbers: { tag_chain: 1 } });
    await report('messages', 'sent');
    expect(await readRunRow(run!.id)).toMatchObject({ status: 'completed' });
    expect((await freshContact()).tags).toContain('nurtured');
    expect(source.id).toBe(run!.automation_id);
  });

  it('the pause cancels her open runs and deletes their keys in its commit (AU29, AU37)', async () => {
    const automation = await liveAutomation({ keywords: ['guide'] });
    await comment();
    await withAppDatabaseContext({
      scope: scope(),
      callback: (databaseHandle) =>
        service.cancelContactOpenRuns({
          organizationId: organization.id,
          contactId: contact.id,
          reason: 'contact_excluded',
          databaseHandle,
        }),
    });
    expect(await readRunRows(organization.id)).toMatchObject([
      { status: 'cancelled', cancel_reason: 'contact_excluded', automation_id: automation.id },
    ]);
    expect(await readOpenRunKeys(organization.id)).toEqual([]);
    expect((await readCommentLogRows(organization.id))[0]?.overall_status).toBe('cancelled');
  });

  it('a run event lands in its run’s month part, the run in its own (AU36)', async () => {
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: (await liveAutomation({})).id,
      contactId: contact.id,
      started_at: new Date('2026-10-31T23:59:00Z'),
    });
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.automation_run_events (organization_id, automation_run_id, automation_run_started_at, event_type, status, created_at)
      VALUES (${organization.id}, ${run.id}, ${run.started_at.toISOString()}, 'status_changed', 'waiting', '2026-11-02T00:00:00Z')`);
    const rows = (await getOperatorDatabase().execute(sql`
      SELECT (SELECT tableoid::regclass::text FROM app.automation_runs WHERE id = ${run.id}) AS run_part,
             (SELECT tableoid::regclass::text FROM app.automation_run_events WHERE automation_run_id = ${run.id}) AS event_part`)) as unknown as
      | Array<{ run_part: string; event_part: string }>
      | { rows: Array<{ run_part: string; event_part: string }> };
    const [parts] = Array.isArray(rows) ? rows : rows.rows;
    // October's own part — never the catch-all `default` (a missing month part would hide there).
    expect(parts?.run_part).toMatch(/automation_runs_p202610$/);
    expect(parts?.event_part).toMatch(/automation_run_events_p202610$/);
    expect(parts?.event_part).toBe(
      parts?.run_part.replace('automation_runs', 'automation_run_events'),
    );
  });

  it('one open key per automation and person, whatever month the runs started in (AU37, P100)', async () => {
    const automation = await liveAutomation({});
    const october = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      started_at: new Date('2026-10-31T23:59:59Z'),
    });
    const november = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      started_at: new Date('2026-11-01T00:00:01Z'),
      isOpenKeyLeftOut: true,
    });
    await expect(
      getOperatorDatabase().execute(sql`
        INSERT INTO app.automation_run_open_keys (organization_id, automation_id, contact_id, automation_run_id, automation_run_started_at)
        VALUES (${organization.id}, ${automation.id}, ${contact.id}, ${november.id}, ${november.started_at.toISOString()})`),
    ).rejects.toThrow();
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${october.id}`,
    ]);
  });

  it('a mention starts one run per mention: a comment mention keeps her comment; a caption mention without her window starts nothing (WC-3, E-D11)', async () => {
    const automation = await liveAutomation({
      trigger_type: 'mention',
      keywords: [],
      mention_sources: ['caption', 'comment'],
    });
    const info = vi.spyOn(logger, 'info');
    const mention = async ({
      source,
      mentionPublicId,
      commentId,
    }: {
      source: 'caption' | 'comment';
      mentionPublicId: string;
      commentId: string | null;
    }) =>
      service.startMentionRun({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(
          `mention:${POST}${commentId === null ? '' : `:${commentId}`}`,
          mentionPublicId,
        ),
        source,
        mediaId: POST,
        commentId,
      });

    const caption = await mention({
      source: 'caption',
      mentionPublicId: 'igmn_aaaaaaaaaaaaaaaaaaaaa',
      commentId: null,
    });
    expect(caption.outcome).toBe('ignored');
    expect(await readRunRows(organization.id)).toEqual([]);
    expect(port.saved).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'no_message_path' }),
      'app.automation_run.mention_start_skipped',
    );

    const commentId = nextInstagramObjectId();
    const first = await mention({
      source: 'comment',
      mentionPublicId: 'igmn_bbbbbbbbbbbbbbbbbbbbb',
      commentId,
    });
    expect(first.outcome).toBe('run_started');
    const repeat = await mention({
      source: 'comment',
      mentionPublicId: 'igmn_bbbbbbbbbbbbbbbbbbbbb',
      commentId,
    });
    expect(repeat.outcome).not.toBe('run_started');
    const runs = await readRunRows(organization.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      automation_id: automation.id,
      trigger_type: 'mention',
      trigger_instagram_media_id: POST,
      trigger_instagram_comment_id: commentId,
      once_key: 'mention:igmn_bbbbbbbbbbbbbbbbbbbbb',
    });
    expect(port.saved.length).toBeGreaterThan(0);
    info.mockRestore();
  });

  it('two starts racing for one person leave one key and one open run (AU37)', async () => {
    await liveAutomation({ trigger_type: 'story_reply', keywords: [] });
    const results = await Promise.all([
      directMessage('one', 'story_reply', '17910000000000001'),
      directMessage('two', 'story_reply', '17910000000000002'),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual(['ignored', 'run_started']);
    expect(await readRunRows(organization.id)).toHaveLength(1);
    expect(await readOpenRunKeys(organization.id)).toHaveLength(1);
  });
});
