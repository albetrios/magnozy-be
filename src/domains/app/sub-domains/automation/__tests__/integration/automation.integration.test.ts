import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  endPaidPlanWithoutPaying,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  AUTOMATIONS_PATH,
  automationActionPath,
  automationPath,
  commentAutomationBody,
  completeAutomationSteps,
  insertAutomation,
  expireAutomationStateChangeLock,
  readAutomationRow,
  revokeInstagramAccount,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationRun,
  readRunRow,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { hasAutomationHelloStep } from '@/domains/app/sub-domains/automation/automation-hello.util.js';
import { AUTOMATION_TRIGGER_TYPES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';

/** The error body of a refusal. */
interface ErrorBody {
  code?: string;
  reason?: string;
  detail?: string;
  errors?: Array<{ field: string; reason?: string; message: string }>;
}

/**
 * Routes 27–35 of the shared automations (feat-instagram-dm-sending routes-final § 4.A, ROUTE R13)
 * over HTTP: a draft needs only a name, an account and a way to start; the list of one account with
 * its counts; go-live's every check answered together as `409 automation_not_ready` with `errors[]`
 * (account, plan, content, feature check, starter total, ref code, catch-all, files) and its
 * warnings; the content checks and the PRO turn-on on a live save; pause keep and cancel; duplicate;
 * delete without a reason; the keyword test and its steps (feat-never-silent N-D19); the gates, the idempotency keys, the audit entries and
 * team-only. The database, auth, permissions, idempotency and audit are real.
 */
describe('Automation routes 27–35 (shared automations, § 4.A)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
  });

  function errorOf(response: InjectHttpResult): ErrorBody {
    return (response.json() as { error: ErrorBody }).error;
  }

  function dataOf<T = Record<string, unknown>>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  /** Gives the team a plan with these features (Free or Creator, P83). */
  async function usePlan(features: typeof FREE_PLAN_FEATURES): Promise<void> {
    const plan = await createTestPlan({ features, priceMonthly: '29.00', priceYearly: '276.00' });
    await createTestSubscription({
      organizationId: team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
  }

  function create({
    body,
    token = team.ownerToken,
    idempotencyKey = `automation-${randomUUID()}`,
  }: {
    body: unknown;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: AUTOMATIONS_PATH,
      token,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
      payload: body,
    });
  }

  /** Saves a draft on the team's account and returns its `aut_…` id. */
  async function createDraft(overrides: Record<string, unknown> = {}): Promise<string> {
    const response = await create({
      body: commentAutomationBody({ channelAccountPublicId: account.public_id, overrides }),
    });
    expect(response.statusCode).toBe(200);
    return dataOf<{ id: string }>(response).id;
  }

  function action({
    automationPublicId,
    name,
    body,
    token = team.ownerToken,
    idempotencyKey,
  }: {
    automationPublicId: string;
    name: 'go-live' | 'pause' | 'duplicate' | 'keyword-test' | 'restore';
    body?: unknown;
    token?: string;
    idempotencyKey?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: automationActionPath({ automationPublicId, action: name }),
      token,
      headers: idempotencyKey === undefined ? {} : { 'x-idempotency-key': idempotencyKey },
      ...(body === undefined ? {} : { payload: body }),
    });
  }

  function goLive(automationPublicId: string, token = team.ownerToken) {
    return action({ automationPublicId, name: 'go-live', token });
  }

  function edit({
    automationPublicId,
    body,
    token = team.ownerToken,
  }: {
    automationPublicId: string;
    body: unknown;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: automationPath(automationPublicId),
      token,
      payload: body,
    });
  }

  function read(automationPublicId: string, token = team.ownerToken) {
    return injectAuthenticated(app, {
      method: 'GET',
      url: automationPath(automationPublicId),
      token,
    });
  }

  function list(query: string, token = team.ownerToken) {
    return injectAuthenticated(app, { method: 'GET', url: `${AUTOMATIONS_PATH}?${query}`, token });
  }

  function remove(automationPublicId: string, query = '', token = team.ownerToken) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: `${automationPath(automationPublicId)}${query === '' ? '' : `?${query}`}`,
      token,
    });
  }

  /** The `field: reason` pairs of a go-live refusal. */
  function problemsOf(response: InjectHttpResult): string[] {
    return (errorOf(response).errors ?? []).map((item) => `${item.field}: ${item.reason}`);
  }

  describe('route 28 — save a draft (AU11, AC-6.1, AC-6.26)', () => {
    it('saves a draft on the named account and sends nothing; without a way to start it is refused', async () => {
      const response = await create({
        body: { name: 'Guide', channel_account_id: account.public_id, trigger_type: 'comment' },
      });
      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({
        status: 'draft',
        channel: 'instagram',
        channel_account_id: account.public_id,
        steps: {},
        counts: { runs_started: 0 },
      });
      const refused = await create({
        body: { name: 'Guide', channel_account_id: account.public_id },
      });
      expect(refused.statusCode).toBe(400);
    });

    it('refuses an account of another organization (400) and a disconnected one (409)', async () => {
      const unknown = await create({
        body: {
          name: 'G',
          channel_account_id: generatePublicId('channelAccount'),
          trigger_type: 'comment',
        },
      });
      expect(unknown.statusCode).toBe(400);
      expect(errorOf(unknown).errors?.[0]?.field).toBe('channel_account_id');
      const revoked = await insertInstagramAccount({
        organizationId: team.organization.id,
        connectionStatus: 'revoked',
      });
      const disconnected = await create({
        body: { name: 'G', channel_account_id: revoked.public_id, trigger_type: 'comment' },
      });
      expect(disconnected.statusCode).toBe(409);
      expect(errorOf(disconnected).reason).toBe('instagram_not_connected');
    });

    it('needs an idempotency key (AC-6.26)', async () => {
      const response = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
        idempotencyKey: null,
      });
      expect(response.statusCode).toBe(422);
    });

    it('gives a link automation a free link name and refuses one the account uses (AC-6.12)', async () => {
      const linkId = await createDraft({ trigger_type: 'ref_link' });
      const linkRow = await readAutomationRow(linkId);
      expect(linkRow?.ref_code).toMatch(/^link-[A-Za-z0-9]{4}$/);
      const clash = await create({
        body: commentAutomationBody({
          channelAccountPublicId: account.public_id,
          overrides: { trigger_type: 'ref_link', ref_code: linkRow?.ref_code },
        }),
      });
      expect(clash.statusCode).toBe(409);
      expect(errorOf(clash).reason).toBe('automation_ref_code_exists');
    });

    it('starts "Reply like a person" on for a paid plan and off on Free (D59, AC-6.13)', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const paid = await read(await createDraft());
      expect(dataOf(paid)).toMatchObject({ is_reply_like_person_enabled: true });
    });
  });

  describe('a lost ref-code race answers 409, not 500 (fix-automation-ref-code-race R-D1, B-06)', () => {
    /**
     * Two saves of one `ref_code` both pass the "is it taken?" lookup; the second write meets the
     * account's unique link-name index. The lookup is made to miss here, so the write meets it every
     * time — the same database refusal the losing save of a real race gets.
     */
    function missTheLookup(): void {
      vi.spyOn(AutomationRepository.prototype, 'findOtherWithRefCode').mockResolvedValue(null);
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('route 28: a create whose link name another automation took meanwhile answers 409 (AC-1)', async () => {
      await createDraft({ trigger_type: 'ref_link', ref_code: 'promo', name: 'First' });
      missTheLookup();

      const loser = await create({
        body: commentAutomationBody({
          channelAccountPublicId: account.public_id,
          overrides: { trigger_type: 'ref_link', ref_code: 'promo', name: 'Second' },
        }),
      });

      expect(loser.statusCode).toBe(409);
      expect(errorOf(loser)).toMatchObject({
        code: 'conflict',
        reason: 'automation_ref_code_exists',
        detail: 'This link name is already used. Choose another one.',
      });
      const [holders] = await operatorQuery<Array<{ total: number }>>`
        SELECT count(*)::int AS total FROM app.automations
        WHERE ref_code = 'promo' AND deleted_at IS NULL`;
      expect(holders?.total).toBe(1);
    });

    it('route 30: a save that moves to a link name another automation took meanwhile answers 409 (AC-2)', async () => {
      await createDraft({ trigger_type: 'ref_link', ref_code: 'promo', name: 'First' });
      const other = await createDraft({
        trigger_type: 'ref_link',
        ref_code: 'other',
        name: 'Second',
      });
      missTheLookup();

      const loser = await edit({ automationPublicId: other, body: { ref_code: 'promo' } });

      expect(loser.statusCode).toBe(409);
      expect(errorOf(loser).reason).toBe('automation_ref_code_exists');
      expect((await readAutomationRow(other))?.ref_code).toBe('other');
    });
  });

  describe('routes 28 and 30 — a mention automation (feat-instagram-engage IM3, E-D9, E-D11)', () => {
    it('saves both sources by default, takes one, refuses a bad list, and cannot go live before owner test EO1', async () => {
      const mentionId = await createDraft({ trigger_type: 'mention' });
      expect(dataOf(await read(mentionId))).toMatchObject({
        trigger_type: 'mention',
        mention_sources: ['caption', 'comment'],
      });
      const commentsOnly = await createDraft({
        trigger_type: 'mention',
        mention_sources: ['comment'],
      });
      expect(dataOf(await read(commentsOnly))).toMatchObject({ mention_sources: ['comment'] });
      for (const mentionSources of [[], ['story'], ['caption', 'caption']]) {
        const refused = await create({
          body: commentAutomationBody({
            channelAccountPublicId: account.public_id,
            overrides: { trigger_type: 'mention', mention_sources: mentionSources },
          }),
        });
        expect(refused.statusCode).toBe(400);
        expect(
          errorOf(refused).errors?.some((item) => item.field.startsWith('body.mention_sources')),
        ).toBe(true);
      }

      const narrowed = await edit({
        automationPublicId: mentionId,
        body: { mention_sources: ['caption'] },
      });
      expect(narrowed.statusCode).toBe(200);
      expect(dataOf(narrowed)).toMatchObject({ mention_sources: ['caption'] });
      const badEdit = await edit({ automationPublicId: mentionId, body: { mention_sources: [] } });
      expect(badEdit.statusCode).toBe(400);
      expect((await readAutomationRow(mentionId))?.mention_sources).toEqual(['caption']);

      await edit({ automationPublicId: mentionId, body: { steps: completeAutomationSteps() } });
      // The trigger waits for its Meta test (E-D11, `APP_UNTESTED_META_TRIGGER_TYPES`).
      expect(problemsOf(await goLive(mentionId))).toEqual(['trigger_type: feature_not_offered']);
    });
  });

  describe("route 27 — one account's list (AU10, AC-6.2)", () => {
    // fix-lane-thirteen-edge-cases #6 (LT2): the shell counts only the ones that answer.
    it('answering_count leaves out a live one outside its dates or stopped; live_count keeps it', async () => {
      const hour = 60 * 60_000;
      const at = (hours: number) => new Date(Date.now() + hours * hour);
      for (const columns of [
        {},
        { active_starts_at: at(-2), active_ends_at: at(2) },
        { active_starts_at: at(-4), active_ends_at: at(-1) },
        { active_starts_at: at(2), active_ends_at: at(4) },
        { stopped_reason: 'bad_text', stopped_at: at(-1) },
        { health_status: 'stopped', health_reason: 'delivery_stopped', health_since: at(-1) },
        { status: 'paused' },
      ]) {
        await insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
          ...columns,
        });
      }
      const response = await list(`channel_account_id=${account.public_id}`);
      expect((response.json() as { meta: { totals: unknown } }).meta.totals).toMatchObject({
        live_count: 6,
        answering_count: 2,
      });
    });

    it('needs the account, lists its automations with runs and % tapped, and totals the top bar', async () => {
      expect((await list('')).statusCode).toBe(400);
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'Live one',
      });
      await createDraft({ name: 'Draft one' });
      await operatorQuery`
        INSERT INTO app.automation_counts (organization_id, automation_id, slot, runs_started, taps, typed_answers)
        VALUES (${team.organization.id}, ${live.id}, 0, 1200, 600, 12),
               (${team.organization.id}, ${live.id}, 5, 100, 50, 1)`;
      const response = await list(`channel_account_id=${account.public_id}&sort=name&order=asc`);
      expect(response.statusCode).toBe(200);
      const rows = dataOf<Array<Record<string, unknown>>>(response);
      expect(
        rows.map((row) => [row.name, row.status, row.runs_started, row.tapped_percent]),
      ).toEqual([
        ['Draft one', 'draft', 0, null],
        ['Live one', 'live', 1300, 51],
      ]);
      expect((response.json() as { meta: { totals: unknown } }).meta.totals).toEqual({
        live_count: 1,
        answering_count: 1,
        runs_started: 1300,
      });
      const drafts = await list(`channel_account_id=${account.public_id}&status=draft`);
      expect(dataOf<unknown[]>(drafts)).toHaveLength(1);
      const unknown = await list(`channel_account_id=${generatePublicId('channelAccount')}`);
      expect(dataOf<unknown[]>(unknown)).toEqual([]);
    });
  });

  describe('route 27 — the followers and messages counts (feat-launch-ui-api-gaps D11, 12-D4, A-9)', () => {
    it('gives each list row its all-time followers_count and messages_count, 0 for a row never counted', async () => {
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'Counted',
      });
      await createDraft({ name: 'Never counted' });
      await operatorQuery`
        INSERT INTO app.automation_counts (organization_id, automation_id, slot, runs_started, followers_gained, messages_sent)
        VALUES (${team.organization.id}, ${live.id}, 0, 10, 3, 40),
               (${team.organization.id}, ${live.id}, 7, 2, 1, 5)`;

      const response = await list(`channel_account_id=${account.public_id}&sort=name&order=asc`);

      expect(response.statusCode).toBe(200);
      expect(
        dataOf<Array<Record<string, unknown>>>(response).map((row) => [
          row.name,
          row.followers_count,
          row.messages_count,
        ]),
      ).toEqual([
        ['Counted', 4, 45],
        ['Never counted', 0, 0],
      ]);
      // List rows only (12-Q4): the automation object keeps its own counts.
      const detail = dataOf(await read(live.public_id));
      expect(detail).not.toHaveProperty('followers_count');
      expect(detail).not.toHaveProperty('messages_count');
    });
  });

  describe('route 27 — the post a row listens to (fix-design-ditto BR1)', () => {
    it('gives each list row its target_instagram_media_id, null for a row on any post', async () => {
      await createDraft({ name: 'Any post' });

      const response = await list(`channel_account_id=${account.public_id}`);

      expect(response.statusCode).toBe(200);
      const [row] = dataOf<Array<Record<string, unknown>>>(response);
      expect(row).toHaveProperty('target_instagram_media_id', null);
    });
  });

  describe('route 27 — which posts a row answers (fix-partly-fixed-bugs AL1, bug 20)', () => {
    it('gives a next-post, a date-range and an any-post comment row its target_scope and dates', async () => {
      const own = (name: string, columns: Record<string, unknown>) =>
        insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          name,
          trigger_type: 'comment',
          ...columns,
        });
      // A live next-post automation keeps its go-live time in target_starts_at (AU20).
      await own('A next post', {
        status: 'live',
        target_scope: 'next',
        target_starts_at: new Date('2026-12-20T09:00:00.000Z'),
        next_post_status: 'waiting',
      });
      await own('B date range', {
        target_scope: 'between',
        target_starts_at: new Date('2026-12-01T00:00:00.000Z'),
        target_ends_at: new Date('2026-12-31T23:59:00.000Z'),
      });
      await own('C any post', { target_scope: 'any' });

      const response = await list(`channel_account_id=${account.public_id}&sort=name&order=asc`);

      expect(response.statusCode).toBe(200);
      const rows = dataOf<Array<Record<string, unknown>>>(response);
      expect(
        rows.map((row) => [row.name, row.target_scope, row.target_starts_at, row.target_ends_at]),
      ).toEqual([
        ['A next post', 'next', '2026-12-20T09:00:00.000Z', null],
        ['B date range', 'between', '2026-12-01T00:00:00.000Z', '2026-12-31T23:59:00.000Z'],
        ['C any post', 'any', null, null],
      ]);
    });
  });

  describe('route 27 — the list summary (feat-launch-ui-api-remainder 5-D1, 5-D2, D15, A-6)', () => {
    it('summarises the hello on or off, versions, cards, quick replies and an empty draft', async () => {
      const own = (name: string, columns: Record<string, unknown>) =>
        insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          name,
          ...columns,
        });
      await own('A hello on', {
        trigger_type: 'comment',
        keywords: ['price', 'link'],
        steps: completeAutomationSteps(),
      });
      await own('B hello off, versions', {
        trigger_type: 'dm_keyword',
        keywords: ['menu'],
        steps: {
          hello: { on: false, versions: [{ text: 'Not shown', buttons: [] }] },
          messages: [
            {
              kind: 'text',
              wait_minutes: 0,
              versions: [
                { text: 'First version', buttons: [{ title: 'Go', url: 'https://example.com' }] },
                { text: 'Second version' },
              ],
            },
            { kind: 'image', wait_minutes: 5 },
          ],
        },
      });
      await own('C cards', {
        trigger_type: 'comment',
        steps: {
          messages: [
            { kind: 'cards', wait_minutes: 0, cards: [{ title: 'Shoe', button_title: 'Buy' }] },
          ],
        },
      });
      await own('D quick replies', {
        trigger_type: 'comment',
        steps: {
          messages: [
            { kind: 'quick_replies', wait_minutes: 0, text: 'Pick one', replies: ['Yes', 'No'] },
          ],
        },
      });
      await own('E empty draft', { trigger_type: 'story_reply', steps: {} });
      await own('F empty text', {
        trigger_type: 'comment',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: '' }] },
      });

      const response = await list(`channel_account_id=${account.public_id}&sort=name&order=asc`);

      expect(response.statusCode).toBe(200);
      const rows = dataOf<Array<Record<string, unknown>>>(response);
      expect(rows.map((row) => [row.name, row.summary])).toEqual([
        [
          'A hello on',
          {
            keywords: ['price', 'link'],
            first_message: 'Thanks for your comment!',
            first_button_title: 'Send it',
            message_count: 2,
            has_follow_step: false,
          },
        ],
        [
          'B hello off, versions',
          {
            keywords: ['menu'],
            first_message: 'First version',
            first_button_title: 'Go',
            message_count: 2,
            has_follow_step: false,
          },
        ],
        [
          'C cards',
          {
            keywords: [],
            first_message: null,
            first_button_title: 'Buy',
            message_count: 1,
            has_follow_step: false,
          },
        ],
        [
          'D quick replies',
          {
            keywords: [],
            first_message: 'Pick one',
            first_button_title: 'Yes',
            message_count: 1,
            has_follow_step: false,
          },
        ],
        [
          'E empty draft',
          {
            keywords: [],
            first_message: null,
            first_button_title: null,
            message_count: 0,
            has_follow_step: false,
          },
        ],
        [
          'F empty text',
          {
            keywords: [],
            first_message: null,
            first_button_title: null,
            message_count: 1,
            has_follow_step: false,
          },
        ],
      ]);
      // The list row never carries the steps object (5-D2).
      expect(rows.every((row) => !('steps' in row))).toBe(true);
    });

    it("shows the owner's first message for every start without a hello step, as the run sends it (bug 35)", async () => {
      for (const triggerType of AUTOMATION_TRIGGER_TYPES) {
        await insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          name: triggerType,
          trigger_type: triggerType,
          steps: completeAutomationSteps(),
        });
      }

      const response = await list(`channel_account_id=${account.public_id}&sort=name&order=asc`);

      expect(response.statusCode).toBe(200);
      const rows = dataOf<Array<{ name: string; summary: unknown }>>(response);
      expect(Object.fromEntries(rows.map((row) => [row.name, row.summary]))).toEqual(
        Object.fromEntries(
          AUTOMATION_TRIGGER_TYPES.map((triggerType) => [
            triggerType,
            hasAutomationHelloStep(triggerType)
              ? {
                  keywords: [],
                  first_message: 'Thanks for your comment!',
                  first_button_title: 'Send it',
                  message_count: 2,
                  has_follow_step: false,
                }
              : {
                  keywords: [],
                  first_message: 'Here you go',
                  first_button_title: 'Shop',
                  message_count: 1,
                  has_follow_step: false,
                },
          ]),
        ),
      );
    });

    // fix-lane-thirteen-edge-cases #14 (LT1): 0 followers and no follow step are told apart.
    it('says whether a row asks for a follow: on with a text to send, else false', async () => {
      const follow = (on: boolean, versions: unknown[]) => ({
        ...completeAutomationSteps(),
        follow: { on, versions },
      });
      const ask = {
        text: 'Follow us first',
        visit_button_title: 'Visit profile',
        confirm_button_title: 'I follow',
      };
      for (const [name, steps] of [
        ['A on', follow(true, [ask])],
        ['B off', follow(false, [ask])],
        ['C on, nothing to send', follow(true, [])],
        ['D none', completeAutomationSteps()],
      ] as const) {
        await insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          name,
          status: 'draft',
          steps: steps as never,
        });
      }
      const rows = dataOf<Array<{ name: string; summary: { has_follow_step: boolean } }>>(
        await list(`channel_account_id=${account.public_id}&sort=name&order=asc`),
      );
      expect(rows.map((row) => [row.name, row.summary.has_follow_step])).toEqual([
        ['A on', true],
        ['B off', false],
        ['C on, nothing to send', false],
        ['D none', false],
      ]);
    });
  });

  describe('GET /app/automations/suggestions — the ways to start an account does not use (feat-launch-ui-api-gaps D25, 12-D5, A-17)', () => {
    function suggestions(query: string, token = team.ownerToken) {
      return injectAuthenticated(app, {
        method: 'GET',
        url: `${AUTOMATIONS_PATH}/suggestions${query === '' ? '' : `?${query}`}`,
        token,
      });
    }

    it('answers every trigger type with no live automation on the account, in the list order', async () => {
      const onAccount = (overrides: Record<string, unknown>) =>
        insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          ...overrides,
        });
      await onAccount({ status: 'live', trigger_type: 'comment' });
      await onAccount({ status: 'live', trigger_type: 'story_reply' });
      // Not live: a paused one, a draft and a deleted live one leave their type unused.
      await onAccount({ status: 'paused', trigger_type: 'shared_post' });
      await onAccount({ status: 'draft', trigger_type: 'story_mention' });
      await onAccount({ status: 'live', trigger_type: 'story_repost', deleted_at: new Date() });
      // Another account's live automation never counts for this one.
      const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: otherAccount.channel_account_id,
        status: 'live',
        trigger_type: 'story_mention',
      });

      const response = await suggestions(
        `channel_account_id=${account.public_id}`,
        team.viewerToken,
      );

      expect(response.statusCode).toBe(200);
      const rows = dataOf<Array<{ trigger_type: string; reason: string }>>(response);
      expect(rows.map((row) => row.trigger_type)).toEqual(
        AUTOMATION_TRIGGER_TYPES.filter((type) => type !== 'comment' && type !== 'story_reply'),
      );
      expect(new Set(rows.map((row) => row.reason))).toEqual(new Set(['unused']));
      expect(rows.every((row) => Object.keys(row).sort().join() === 'reason,trigger_type')).toBe(
        true,
      );
    });

    it('answers all trigger types for an account with no live automation', async () => {
      const response = await suggestions(`channel_account_id=${account.public_id}`);

      expect(response.statusCode).toBe(200);
      expect(
        dataOf<Array<{ trigger_type: string }>>(response).map((row) => row.trigger_type),
      ).toEqual([...AUTOMATION_TRIGGER_TYPES]);
    });

    it('answers 400 without channel_account_id, with a malformed one, or with an unknown field', async () => {
      for (const query of [
        '',
        'channel_account_id=not-an-id',
        `channel_account_id=${account.public_id}&status=live`,
      ]) {
        expect((await suggestions(query)).statusCode, query).toBe(400);
      }
    });

    it("answers 404 channel_account_not_found for an unknown, another organization's or a revoked account (12-Q6)", async () => {
      const other = await createInstagramTeam();
      const foreignAccount = await insertInstagramAccount({
        organizationId: other.organization.id,
      });
      const revokedAccount = await insertInstagramAccount({
        organizationId: team.organization.id,
      });
      await revokeInstagramAccount({
        organizationId: team.organization.id,
        instagramAccountId: revokedAccount.id,
      });
      for (const accountPublicId of [
        generatePublicId('channelAccount'),
        foreignAccount.public_id,
        revokedAccount.public_id,
      ]) {
        const response = await suggestions(`channel_account_id=${accountPublicId}`);
        expect(response.statusCode, accountPublicId).toBe(404);
        expect(errorOf(response).reason).toBe('channel_account_not_found');
      }
    });

    it('is team-only: a personal organization reads 404 team_organization_required', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: ['automation:read'],
      });
      const response = await suggestions(`channel_account_id=${account.public_id}`, personal.token);
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('team_organization_required');
    });
  });

  describe('route 32 — go live (AU13)', () => {
    it('goes live, writes its audit entry, and a repeat changes nothing (AU3, AC-6.27)', async () => {
      const automationId = await createDraft();
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({ status: 'live', published_at: expect.any(String) });
      const again = await goLive(automationId);
      expect(again.statusCode).toBe(200);
      const audits = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.automation.go_live',
      });
      expect(audits).toHaveLength(1);
    });

    it('queues a 7-day past-comments read with no requesting user when a comment automation goes live, shown as open_backfill (feat-backfill-recheck-and-auto-on-publish)', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const automationId = await createDraft();
      const response = await goLive(automationId);
      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf(response)).toMatchObject({
        open_backfill: { days: 7, status: 'queued', requested_by_user_id: null },
      });
    });

    it('goes live with no past-comments read on a plan without past comments', async () => {
      await usePlan({
        ...CREATOR_PLAN_FEATURES,
        feature_switches: { ...CREATOR_PLAN_FEATURES.feature_switches, past_comments: false },
      });
      const withoutFeature = await goLive(await createDraft());
      expect(withoutFeature.statusCode, withoutFeature.body).toBe(200);
      expect(dataOf(withoutFeature)).toMatchObject({ status: 'live', open_backfill: null });
    });

    it('lists every problem with its step and changes nothing (AC-6.3, AC-6.4)', async () => {
      const automationId = await createDraft({
        trigger_type: 'dm_keyword',
        steps: {
          hello: {
            on: true,
            versions: [
              {
                text: 'Hi',
                buttons: [{ title: 'Shop', action: 'link', url: 'https://x.example' }],
              },
            ],
          },
          email: { on: true, wordings: [] },
          messages: [],
          tags: { on: true, list: [] },
        },
      });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).reason).toBe('automation_not_ready');
      expect(problemsOf(response)).toEqual(
        expect.arrayContaining([
          'keywords: missing',
          'steps.hello.versions.0.buttons: next_button_missing',
          'steps.email.wordings: count',
          'steps.messages: count',
          'steps.tags.list: count',
          'features.email_ask: plan_lacks_feature',
        ]),
      );
      expect((await readAutomationRow(automationId))?.status).toBe('draft');
    });

    it('on Free, a draft with an email step saves; its go-live names the email ask (AC-6.7)', async () => {
      await usePlan(FREE_PLAN_FEATURES);
      const automationId = await createDraft({
        steps: completeAutomationSteps({ email: { on: true, wordings: ['Your email?'] } }),
      });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(409);
      expect(problemsOf(response)).toEqual(['features.email_ask: plan_lacks_feature']);
      // fix-lane-eleven-edge-cases #39: the message names the feature as the builder shows it,
      // never its key; `field` and `reason` are unchanged.
      expect(errorOf(response).errors?.[0]?.message).toBe(
        'Ask for their email needs a higher plan.',
      );
    });

    it('a full month never blocks go-live: only account_not_connected is listed (AC-6.8, change-flowdm-no-limits AU1)', async () => {
      const automationId = await createDraft();
      await usePlan(FREE_PLAN_FEATURES);
      await operatorQuery`
        INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
        VALUES (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 0, 1000),
               (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date, 1, 1000)
        ON CONFLICT DO NOTHING`;
      await operatorQuery`
        UPDATE app.channel_accounts SET connection_status = 'error' WHERE id = ${account.channel_account_id}`;
      const refused = await goLive(automationId);
      expect(refused.statusCode).toBe(409);
      expect(problemsOf(refused)).toEqual(['channel_account_id: account_not_connected']);
    });

    it("refuses a way still waiting for Meta's test with feature_not_offered; the tested ones go live (P36, AC-6.9, T-D24)", async () => {
      // A Live comment left the list with feat-automation-messages (AM9); a mention still waits.
      const mention = await createDraft({ trigger_type: 'mention' });
      expect(problemsOf(await goLive(mention))).toContain('trigger_type: feature_not_offered');
      // Story repost and cards left the untested lists (feat-automation-triggers T-D24).
      const repost = await createDraft({
        trigger_type: 'story_repost',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] },
      });
      expect((await goLive(repost)).statusCode).toBe(200);
      const cards = await createDraft({
        steps: completeAutomationSteps({
          messages: [{ kind: 'cards', wait_minutes: 0, cards: [{ title: 'A', subtitle: 'B' }] }],
        }),
      });
      expect((await goLive(cards)).statusCode).toBe(200);
    });

    it('names a card button over 20 characters as a link button is named; 20 goes live; a live save answers 400 (fix-lane-three-and-five-edge-cases AU1, AC2)', async () => {
      const cardsWith = (buttonTitle: string) =>
        completeAutomationSteps({
          messages: [
            {
              kind: 'cards',
              wait_minutes: 0,
              cards: [
                { title: 'Shoe', button_title: buttonTitle, url: 'https://shop.example.com' },
              ],
            },
          ],
        });
      const tooLong = await createDraft({ steps: cardsWith('b'.repeat(21)) });
      const refused = await goLive(tooLong);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toEqual(['steps.messages.0.cards.0.button_title: text_invalid']);
      expect((await readAutomationRow(tooLong))?.status).toBe('draft');

      const fits = await createDraft({ name: 'Twenty', steps: cardsWith('b'.repeat(20)) });
      expect((await goLive(fits)).statusCode).toBe(200);
      const refusedSave = await edit({
        automationPublicId: fits,
        body: { steps: cardsWith('b'.repeat(21)) },
      });
      expect(refusedSave.statusCode).toBe(400);
      expect(errorOf(refusedSave).errors?.map((item) => `${item.field}: ${item.reason}`)).toEqual([
        'body.steps.messages.0.cards.0.button_title: text_invalid',
      ]);
      expect((await readAutomationRow(fits))?.steps).toEqual(cardsWith('b'.repeat(20)));
    });

    it('names a card button with a name and no link on the card link; with its link it goes live; a live save answers 400 (fix-lane-three-and-five-edge-cases AU5, AC14)', async () => {
      const link = 'https://shop.example.com';
      const cardsWith = (card: { button_title?: string; url?: string }) =>
        completeAutomationSteps({
          messages: [{ kind: 'cards', wait_minutes: 0, cards: [{ title: 'Shoe', ...card }] }],
        });
      const noLink = await createDraft({ steps: cardsWith({ button_title: 'Buy' }) });
      const refused = await goLive(noLink);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toEqual(['steps.messages.0.cards.0.url: link_invalid']);
      expect((await readAutomationRow(noLink))?.status).toBe('draft');

      const linked = await createDraft({
        name: 'Linked',
        steps: cardsWith({ button_title: 'Buy', url: link }),
      });
      expect((await goLive(linked)).statusCode).toBe(200);
      const refusedSave = await edit({
        automationPublicId: linked,
        body: { steps: cardsWith({ button_title: 'Buy' }) },
      });
      expect(refusedSave.statusCode).toBe(400);
      expect(errorOf(refusedSave).errors?.map((item) => `${item.field}: ${item.reason}`)).toEqual([
        'body.steps.messages.0.cards.0.url: link_invalid',
      ]);
      expect((await readAutomationRow(linked))?.steps).toEqual(
        cardsWith({ button_title: 'Buy', url: link }),
      );
    });

    it('names a public reply line and a tag of only invisible characters; visible ones go live; a live save answers 400 (fix-lane-three-and-five-edge-cases AU5, #39, AC14)', async () => {
      const invisible = '\u200B\u200B\u200B';
      const automationId = await createDraft({
        is_public_reply_enabled: true,
        is_reply_like_person_enabled: false,
        public_reply_texts: ['Sent you a DM'],
        steps: completeAutomationSteps({ tags: { on: true, list: ['vip', invisible] } }),
      });
      // Every save now refuses an invisible-only line (Lane 1's trimmedString): a line stored before.
      await operatorQuery`
        UPDATE app.automations SET public_reply_texts = ${[invisible]} WHERE public_id = ${automationId}`;
      const refused = await goLive(automationId);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toEqual([
        'public_reply_texts.0: text_invalid',
        'steps.tags.list.1: text_invalid',
      ]);
      expect((await readAutomationRow(automationId))?.status).toBe('draft');

      const visible = completeAutomationSteps({ tags: { on: true, list: ['vip'] } });
      const fixed = await edit({
        automationPublicId: automationId,
        body: { public_reply_texts: ['Sent you a DM'], steps: visible },
      });
      expect(fixed.statusCode).toBe(200);
      expect((await goLive(automationId)).statusCode).toBe(200);
      const refusedSave = await edit({
        automationPublicId: automationId,
        body: { steps: completeAutomationSteps({ tags: { on: true, list: ['vip', invisible] } }) },
      });
      expect(refusedSave.statusCode).toBe(400);
      expect(errorOf(refusedSave).errors?.map((item) => `${item.field}: ${item.reason}`)).toEqual([
        'body.steps.tags.list.1: text_invalid',
      ]);
      const refusedLine = await edit({
        automationPublicId: automationId,
        body: { public_reply_texts: [invisible] },
      });
      // The route schema refuses it on every save (Lane 1), before the content checks run.
      expect(refusedLine.statusCode).toBe(400);
      expect(errorOf(refusedLine).errors?.map((item) => item.field)).toEqual([
        expect.stringContaining('public_reply_texts'),
      ]);
      expect((await readAutomationRow(automationId))?.public_reply_texts).toEqual([
        'Sent you a DM',
      ]);
    });

    it('a Live comment gets any_live by default; next_live waits from go-live; a wait before the first DM is refused (feat-automation-messages AM9, AM10, A-7)', async () => {
      const anyLive = await createDraft({ trigger_type: 'live_comment' });
      expect((await readAutomationRow(anyLive))?.target_scope).toBe('any_live');
      expect((await goLive(anyLive)).statusCode).toBe(200);

      const nextLive = await createDraft({
        trigger_type: 'live_comment',
        target_scope: 'next_live',
      });
      expect((await goLive(nextLive)).statusCode).toBe(200);
      expect(await readAutomationRow(nextLive)).toMatchObject({
        target_scope: 'next_live',
        next_post_status: 'waiting',
        target_instagram_media_id: null,
      });

      const waiting = await createDraft({
        trigger_type: 'live_comment',
        steps: { messages: [{ kind: 'text', wait_minutes: 5, text: 'Hi' }] },
      });
      const refused = await goLive(waiting);
      expect(refused.statusCode).toBe(409);
      expect(problemsOf(refused)).toContain('steps.messages.0.wait_minutes: live_wait_not_allowed');
    });

    it('allows one live first-message automation per account, naming the one that answers (AC-6.10)', async () => {
      const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Welcome' }] };
      const first = await createDraft({ trigger_type: 'first_message', name: 'Welcome A', steps });
      const second = await createDraft({ trigger_type: 'first_message', name: 'Welcome B', steps });
      expect((await goLive(first)).statusCode).toBe(200);
      const refused = await goLive(second);
      expect(problemsOf(refused)).toEqual(['trigger_type: catch_all_taken']);
      expect(errorOf(refused).errors?.[0]?.message).toContain('Welcome A');
    });

    it('refuses a fifth live starter question on the account (AC-6.11)', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] };
      const three = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['One?', 'Two?', 'Three?'],
        steps,
      });
      expect((await goLive(three)).statusCode).toBe(200);
      const two = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['Four?', 'Five?'],
        steps,
      });
      expect(problemsOf(await goLive(two))).toEqual([
        'starter_questions: starter_questions_over_limit',
      ]);
    });

    it('refuses a file not uploaded and checked (AC-6.14, D58)', async () => {
      const automationId = await createDraft({
        steps: completeAutomationSteps({
          messages: [{ kind: 'file', wait_minutes: 0, upload_id: generatePublicId('upload') }],
        }),
      });
      expect(problemsOf(await goLive(automationId))).toEqual([
        'steps.messages.0.upload_id: file_not_usable',
      ]);
    });

    it('only warns about a shared keyword and a private account on a comment kind (AC-6.5)', async () => {
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'GUIDE 2',
        keywords: ['guide'],
      });
      await operatorQuery`UPDATE app.instagram_accounts SET is_private = true WHERE id = ${account.id}`;
      const automationId = await createDraft({ keywords: ['guide'] });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      const warnings = (
        response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }
      ).meta.warnings;
      expect(warnings.map((warning) => warning.reason)).toEqual([
        'keyword_shared',
        'account_private',
      ]);
      expect(warnings[0]?.detail).toContain('GUIDE 2');
    });

    it('warns only about the same way to start, flags a no-keyword one, and names the newest go-live (AL6, AC-7)', async () => {
      const live = (fields: Record<string, unknown>) =>
        insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
          ...fields,
        });
      await live({ name: 'DM guide', trigger_type: 'dm_keyword', keywords: ['guide'] });
      await live({ name: 'Every comment', keywords: [], keyword_match: 'any' });
      await live({ name: 'Comment guide', keywords: ['guide', 'price'] });
      await live({ name: 'Comment size', keywords: ['size'] });
      const automationId = await createDraft({ name: 'New guide', keywords: ['guide'] });
      const warningsOf = (response: Awaited<ReturnType<typeof goLive>>) =>
        (response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }).meta
          .warnings;

      const warnings = warningsOf(await goLive(automationId));
      expect(warnings.map((warning) => warning.reason)).toEqual([
        'keyword_shared',
        'keyword_shared',
      ]);
      expect(warnings[0]?.detail).toBe(
        '"guide" is also used by "Comment guide". "New guide" answers it: the automation that went live last wins.',
      );
      // Keyword-matched before "any" (feat-automation-triggers T-D9), whatever went live last.
      expect(warnings[1]?.detail).toBe(
        '"Every comment" answers every message ("any"). "New guide" answers the ones its keywords match: an automation with keywords comes before one that answers any message.',
      );

      // A live save keeps its go-live time: a later go-live of another one wins.
      await live({ name: 'Newest guide', keywords: ['guide'] });
      const saved = await edit({ automationPublicId: automationId, body: { name: 'New guide' } });
      expect(warningsOf(saved)[0]?.detail).toContain('"Newest guide" answers it');
    });

    it('an "any" DM automation clashes with every live keyword DM one, and it answers after them (AT9)', async () => {
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'DM price',
        trigger_type: 'dm_keyword',
        keywords: ['price'],
      });
      const automationId = await createDraft({
        name: 'Any DM',
        trigger_type: 'dm_keyword',
        keyword_match: 'any',
      });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      const { warnings } = (
        response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }
      ).meta;
      expect(warnings.map((warning) => warning.detail)).toEqual([
        '"Any DM" answers every message ("any"). "DM price" answers the ones its keywords match: an automation with keywords comes before one that answers any message.',
      ]);
    });

    it('names the one set on a post as answering there first, and stays quiet for two different posts (AUTO-3, #45)', async () => {
      const POST = '17900000000004501';
      const OTHER_POST = '17900000000004502';
      // A specific post must be one of the account's stored posts to go live (target_post_not_found).
      for (const postId of [POST, OTHER_POST]) {
        await operatorQuery`
          INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
          VALUES (${team.organization.id}, ${account.channel_account_id}, ${postId}, 'feed', ${new Date('2026-12-01T10:00:00.000Z')})`;
      }
      const warningsOf = (response: InjectHttpResult) =>
        (response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }).meta
          .warnings;
      // Older and set on one post: the engine answers its post first, whatever went live last.
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'On the post',
        keywords: ['qaauto'],
        target_scope: 'specific',
        target_instagram_media_id: POST,
      });

      const anyPost = await createDraft({ name: 'Any post', keywords: ['qaauto'] });
      const anyPostLive = await goLive(anyPost);
      expect(anyPostLive.statusCode).toBe(200);
      expect(warningsOf(anyPostLive)).toEqual([
        {
          reason: 'keyword_shared',
          field: 'keywords',
          detail:
            '"On the post" can answer the same comments or messages. "On the post" answers first where it is set to listen (its post, story, ad or Live); "Any post" answers everywhere else.',
        },
      ]);

      // On another post: it never meets "On the post" — only the "any post" one clashes.
      const otherPost = await createDraft({
        name: 'On the other post',
        keywords: ['qaauto'],
        target_scope: 'specific',
        target_instagram_media_id: OTHER_POST,
      });
      const otherPostLive = await goLive(otherPost);
      expect(otherPostLive.statusCode).toBe(200);
      expect(warningsOf(otherPostLive).map((warning) => warning.detail)).toEqual([
        '"Any post" can answer the same comments or messages. "On the other post" answers first where it is set to listen (its post, story, ad or Live); "Any post" answers everywhere else.',
      ]);
    });

    it('two "any post" automations sharing a keyword keep the newest-go-live message (AUTO-3, #45)', async () => {
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'First any post',
        keywords: ['qaauto'],
      });
      const automationId = await createDraft({ name: 'Second any post', keywords: ['qaauto'] });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      const { warnings } = (
        response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }
      ).meta;
      expect(warnings.map((warning) => warning.detail)).toEqual([
        '"qaauto" is also used by "First any post". "Second any post" answers it: the automation that went live last wins.',
      ]);
    });
  });

  describe('feat-automation-triggers — match modes, the active window, "from this post on"', () => {
    it('stores the picked post\'s time for "from this post on"; a post not stored cannot go live (AT7, T-D18, T-D19)', async () => {
      const storedPostId = '17900000000004242';
      const publishedAt = new Date('2026-12-01T10:00:00.000Z');
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        VALUES (${team.organization.id}, ${account.channel_account_id}, ${storedPostId}, 'feed', ${publishedAt})`;
      const stored = await createDraft({
        target_scope: 'from_post',
        target_instagram_media_id: storedPostId,
        // Read-only for `from_post`: the save's own time wins over the body's.
        target_starts_at: '2020-01-01T00:00:00Z',
      });
      const read = await goLive(stored);
      expect(read.statusCode).toBe(200);
      expect(dataOf<{ target_starts_at: string; keyword_match: string }>(read)).toMatchObject({
        target_starts_at: publishedAt.toISOString(),
        keyword_match: 'any',
      });

      const unknown = await createDraft({
        target_scope: 'from_post',
        target_instagram_media_id: '17900000000009999',
      });
      const refused = await goLive(unknown);
      expect(refused.statusCode).toBe(409);
      expect(problemsOf(refused)).toContain('target_instagram_media_id: target_post_not_found');
    });

    it('a "specific" post must be one of the account\'s stored posts to go live or for a live save to move to it (fix-lane-two D16, #51)', async () => {
      const storedPostId = '17900000000004343';
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        VALUES (${team.organization.id}, ${account.channel_account_id}, ${storedPostId}, 'feed', ${new Date('2026-12-01T10:00:00.000Z')})`;
      // Another account's stored post is not this account's.
      const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
      const otherAccountPostId = '17900000000004444';
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        VALUES (${team.organization.id}, ${otherAccount.channel_account_id}, ${otherAccountPostId}, 'feed', ${new Date('2026-12-02T10:00:00.000Z')})`;

      for (const postId of ['17900000000009998', otherAccountPostId]) {
        const draft = await createDraft({
          target_scope: 'specific',
          target_instagram_media_id: postId,
        });
        const refused = await goLive(draft);
        expect(refused.statusCode).toBe(409);
        expect(errorOf(refused).reason).toBe('automation_not_ready');
        expect(problemsOf(refused)).toContain('target_instagram_media_id: target_post_not_found');
        expect((await readAutomationRow(draft))?.status).toBe('draft');
      }

      const automationId = await createDraft({
        target_scope: 'specific',
        target_instagram_media_id: storedPostId,
      });
      const live = await goLive(automationId);
      expect(live.statusCode).toBe(200);
      expect(dataOf(live)).toMatchObject({
        status: 'live',
        target_scope: 'specific',
        target_instagram_media_id: storedPostId,
      });

      // A live save that moves it to a post not stored is refused as go-live is; nothing is saved.
      const moved = await edit({
        automationPublicId: automationId,
        body: { target_instagram_media_id: otherAccountPostId },
      });
      expect(moved.statusCode).toBe(409);
      expect(errorOf(moved).reason).toBe('automation_not_ready');
      expect(problemsOf(moved)).toContain('target_instagram_media_id: target_post_not_found');
      expect((await readAutomationRow(automationId))?.target_instagram_media_id).toBe(storedPostId);
    });

    it('a stored post Instagram reported gone, or a stored story with that id, does not pass the "specific" check (fix-lane-two D16, #51)', async () => {
      const gonePostId = '17900000000004545';
      const storyId = '17900000000004646';
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at, unavailable_at)
        VALUES (${team.organization.id}, ${account.channel_account_id}, ${gonePostId}, 'feed', ${new Date('2026-12-01T10:00:00.000Z')}, ${new Date('2026-12-03T10:00:00.000Z')})`;
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        VALUES (${team.organization.id}, ${account.channel_account_id}, ${storyId}, 'story', ${new Date('2026-12-02T10:00:00.000Z')})`;

      for (const postId of [gonePostId, storyId]) {
        const draft = await createDraft({
          target_scope: 'specific',
          target_instagram_media_id: postId,
        });
        const refused = await goLive(draft);
        expect(refused.statusCode).toBe(409);
        expect(errorOf(refused).reason).toBe('automation_not_ready');
        expect(problemsOf(refused)).toContain('target_instagram_media_id: target_post_not_found');
        expect((await readAutomationRow(draft))?.status).toBe('draft');
      }
    });

    it('shows the window and refuses a live save whose window already ended (AT5, AT6, T-D17)', async () => {
      const startsAt = new Date(Date.now() + 60 * 60 * 1000);
      const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
      const automationId = await createDraft({
        active_starts_at: startsAt.toISOString(),
        active_ends_at: endsAt.toISOString(),
      });
      const live = await goLive(automationId);
      expect(live.statusCode).toBe(200);
      expect(dataOf<{ window_state: string; status: string }>(live)).toMatchObject({
        status: 'live',
        window_state: 'upcoming',
      });
      const ended = await edit({
        automationPublicId: automationId,
        body: { active_starts_at: null, active_ends_at: new Date(Date.now() - 1000).toISOString() },
      });
      expect(ended.statusCode).toBe(400);
      expect(problemsOf(ended)).toContain('body.active_ends_at: window_ended');
      // The saved test says the window rules it out now (AT5).
      const outside = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'anything at all' },
      });
      expect(outside.statusCode).toBe(200);
      expect(dataOf(outside)).toMatchObject({
        is_match: false,
        reason: 'outside_window',
        would_start: false,
      });
      expect(
        dataOf<{ steps: { step: string; reason: string | null }[] }>(outside).steps[0],
      ).toEqual({
        step: 'live',
        state: 'stopped',
        reason: 'outside_window',
      });
    });

    it('answers 400 on the end field when an end date comes before its start — create and draft save alike (AUTO-11, #53)', async () => {
      const countOfAutomations = async () => {
        const [row] = await operatorQuery<Array<{ total: number }>>`
          SELECT count(*)::int AS total FROM app.automations
          WHERE organization_id = ${team.organization.id}`;
        return row?.total ?? 0;
      };
      const reversedActive = await create({
        body: commentAutomationBody({
          channelAccountPublicId: account.public_id,
          overrides: {
            active_starts_at: '2030-01-01T00:00:00.000Z',
            active_ends_at: '2029-01-01T00:00:00.000Z',
          },
        }),
      });
      expect(reversedActive.statusCode).toBe(400);
      expect(errorOf(reversedActive).errors?.[0]).toMatchObject({
        field: 'active_ends_at',
        reason: 'window_order',
        message: 'The end must come after the start.',
      });
      expect(await countOfAutomations()).toBe(0);

      const reversedBetween = await create({
        body: commentAutomationBody({
          channelAccountPublicId: account.public_id,
          overrides: {
            target_scope: 'between',
            target_starts_at: '2030-01-01T00:00:00.000Z',
            target_ends_at: '2029-01-01T00:00:00.000Z',
          },
        }),
      });
      expect(reversedBetween.statusCode).toBe(400);
      expect(problemsOf(reversedBetween)).toEqual(['target_ends_at: window_order']);
      expect(await countOfAutomations()).toBe(0);

      // A draft's save sends only the end: the stored start is what it is checked against.
      const automationId = await createDraft({ active_starts_at: '2030-01-01T00:00:00.000Z' });
      const reversedSave = await edit({
        automationPublicId: automationId,
        body: { active_ends_at: '2029-01-01T00:00:00.000Z' },
      });
      expect(reversedSave.statusCode).toBe(400);
      expect(problemsOf(reversedSave)).toEqual(['active_ends_at: window_order']);
      expect((await readAutomationRow(automationId))?.active_ends_at).toBeNull();
    });

    function draftTest(body: Record<string, unknown>, token = team.ownerToken) {
      return injectAuthenticated(app, {
        method: 'POST',
        url: `${AUTOMATIONS_PATH}/keyword-test`,
        token,
        payload: { channel_account_id: account.public_id, ...body },
      });
    }

    it('tests an unsaved draft by mode, and a keyword-less draft yields to a live keyword one (AT11, T-D9, T-D23)', async () => {
      const contains = await draftTest(
        { trigger_type: 'comment', keywords: ['Link'], text: 'send the link please' },
        team.viewerToken,
      );
      expect(contains.statusCode).toBe(200);
      expect(dataOf(contains)).toMatchObject({
        is_match: true,
        matched_keyword: 'link',
        reason: null,
        would_start: true,
        checked_with: { text: 'send the link please', instagram_comment_id: null },
      });
      const exact = await draftTest({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        keyword_match: 'exact',
        text: 'price please',
      });
      expect(dataOf(exact)).toMatchObject({ is_match: false, reason: 'no_keyword' });
      expect(
        dataOf(
          await draftTest({
            trigger_type: 'dm_keyword',
            keywords: ['price'],
            keyword_match: 'exact',
            text: '  Price!! ',
          }),
        ),
      ).toMatchObject({ is_match: true, match_kind: 'exact' });

      const keywordOne = await createDraft({ name: 'Guide keyword', keywords: ['guide'] });
      expect((await goLive(keywordOne)).statusCode).toBe(200);
      const anyDraft = await draftTest({ trigger_type: 'comment', text: 'the guide please' });
      expect(dataOf(anyDraft)).toMatchObject({
        is_match: false,
        matched_keyword: null,
        first_answering_automation: { id: keywordOne, name: 'Guide keyword' },
        reason: 'other_answers_first',
        would_start: false,
      });
      const steps = dataOf<{ steps: { step: string; state: string; reason: string | null }[] }>(
        anyDraft,
      ).steps;
      expect(steps.map((each) => `${each.step}:${each.state}:${each.reason}`)).toEqual([
        'live:not_checked:draft_not_saved',
        'matched:stopped:other_answers_first',
        'allowed:not_checked:draft_not_saved',
        'started:not_checked:draft_not_saved',
      ]);
    });

    it('an emoji-only or punctuation-only exact keyword matches; accents typed two ways match in every mode (fix-lane-three-and-five-edge-cases AU2, AU3, AC3, AC4)', async () => {
      const fire = '\u{1F525}';
      const heart = '\u2764\uFE0F';
      for (const keyword of [fire, heart, '!!!']) {
        const matched = await draftTest({
          trigger_type: 'dm_keyword',
          keywords: [keyword],
          keyword_match: 'exact',
          text: keyword,
        });
        expect(matched.statusCode).toBe(200);
        expect(dataOf(matched)).toMatchObject({
          is_match: true,
          matched_keyword: keyword,
          match_kind: 'exact',
        });
      }
      const composed = 'caf\u00E9';
      const decomposed = 'cafe\u0301';
      for (const keywordMatch of ['contains', 'exact', 'similar'] as const) {
        for (const [keyword, typed] of [
          [composed, decomposed],
          [decomposed, composed],
        ] as const) {
          const response = await draftTest({
            trigger_type: 'dm_keyword',
            keywords: [keyword],
            keyword_match: keywordMatch,
            text: keywordMatch === 'exact' ? typed : `${typed} please`,
          });
          expect(dataOf(response)).toMatchObject({
            is_match: true,
            matched_keyword: keyword,
            match_kind: 'exact',
          });
        }
      }
    });

    it("refuses a draft test on an account that is not the organization's (AT11, BOLA)", async () => {
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      for (const channelAccountId of [otherAccount.public_id, generatePublicId('channelAccount')]) {
        const refused = await draftTest({
          channel_account_id: channelAccountId,
          trigger_type: 'comment',
          text: 'hello',
        });
        expect(refused.statusCode).toBe(400);
        expect(errorOf(refused).errors?.[0]?.field).toBe('channel_account_id');
      }
      const bad = await draftTest({ trigger_type: 'comment', text: '', extra: true });
      expect(bad.statusCode).toBe(400);
    });
  });

  describe('a target id the scope does not use is forgotten (fix-automation-delivery-and-builder #17, C1, AC5)', () => {
    const POST = '17900000000005151';
    const STORY = '17800000000005151';
    const LEFTOVERS = { target_instagram_media_id: POST, target_instagram_story_id: STORY };
    const NONE = { target_instagram_media_id: null, target_instagram_story_id: null };
    const POST_ONLY = { ...NONE, target_instagram_media_id: POST };
    const STORY_ONLY = { ...NONE, target_instagram_story_id: STORY };
    const PUBLISHED_AT = new Date('2026-12-01T10:00:00.000Z');
    const DATES = {
      target_starts_at: '2026-12-01T10:00:00.000Z',
      target_ends_at: '2100-01-01T10:00:00.000Z',
    };
    /** Each scope, the ids it keeps of both leftovers. */
    const CASES: Array<{
      fields: { target_scope: string; trigger_type?: string };
      kept: typeof NONE | typeof POST_ONLY | typeof STORY_ONLY;
    }> = [
      { fields: { target_scope: 'any' }, kept: NONE },
      { fields: { target_scope: 'between' }, kept: NONE },
      { fields: { target_scope: 'next' }, kept: NONE },
      { fields: { target_scope: 'specific' }, kept: POST_ONLY },
      { fields: { target_scope: 'from_post' }, kept: POST_ONLY },
      { fields: { target_scope: 'any', trigger_type: 'story_reply' }, kept: NONE },
      { fields: { target_scope: 'specific', trigger_type: 'story_reply' }, kept: STORY_ONLY },
      { fields: { target_scope: 'any_live', trigger_type: 'live_comment' }, kept: NONE },
      { fields: { target_scope: 'next_live', trigger_type: 'live_comment' }, kept: NONE },
    ];

    beforeEach(async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        VALUES (${team.organization.id}, ${account.channel_account_id}, ${POST}, 'feed', ${PUBLISHED_AT})`;
    });

    it.each(CASES)(
      'a create with leftovers stores only what $fields uses, and goes live',
      async ({ fields, kept }) => {
        const automationId = await createDraft({
          ...LEFTOVERS,
          ...(fields.target_scope === 'between' ? DATES : {}),
          ...fields,
        });
        expect(await readAutomationRow(automationId)).toMatchObject(kept);
        expect((await goLive(automationId)).statusCode).toBe(200);
      },
    );

    /** A draft stored before the fix: these fields with both leftover ids. */
    function insertStoredDraft(fields: (typeof CASES)[number]['fields']) {
      const hasStart = ['between', 'from_post'].includes(fields.target_scope);
      return insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        steps: completeAutomationSteps(),
        ...LEFTOVERS,
        trigger_type: fields.trigger_type ?? 'comment',
        target_scope: fields.target_scope,
        target_starts_at: hasStart ? PUBLISHED_AT : null,
        target_ends_at: fields.target_scope === 'between' ? new Date(DATES.target_ends_at) : null,
      });
    }

    it.each(CASES)(
      'go-live alone heals a draft stored earlier with leftovers on $fields',
      async ({ fields, kept }) => {
        const stored = await insertStoredDraft(fields);
        const live = await goLive(stored.public_id);
        expect(live.statusCode).toBe(200);
        expect(dataOf(live)).toMatchObject({ status: 'live', ...kept });
        const healed = await readAutomationRow(stored.public_id);
        expect(healed).toMatchObject(kept);
        // A repeat changes nothing.
        expect((await goLive(stored.public_id)).statusCode).toBe(200);
        expect(await readAutomationRow(stored.public_id)).toEqual(healed);
      },
    );

    it.each(CASES)(
      'a draft stored earlier with leftovers on $fields reads, lists and copies without them',
      async ({ fields, kept }) => {
        const stored = await insertStoredDraft(fields);
        expect(dataOf(await read(stored.public_id))).toMatchObject(kept);
        const rows = dataOf<Array<Record<string, unknown>>>(
          await list(`channel_account_id=${account.public_id}`),
        );
        expect(rows[0]).toMatchObject({
          target_instagram_media_id: kept.target_instagram_media_id,
        });
        const copy = await action({
          automationPublicId: stored.public_id,
          name: 'duplicate',
          idempotencyKey: randomUUID(),
        });
        expect(copy.statusCode).toBe(200);
        expect(await readAutomationRow(dataOf<{ id: string }>(copy).id)).toMatchObject(kept);
      },
    );

    it.each([
      { target_scope: 'any' },
      { target_scope: 'between', ...DATES },
      { target_scope: 'next' },
    ])(
      'a live automation on one post saves to $target_scope without the post, and the same save again',
      async (changes) => {
        const automationId = await createDraft({
          target_scope: 'specific',
          target_instagram_media_id: POST,
        });
        expect((await goLive(automationId)).statusCode).toBe(200);
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const saved = await edit({ automationPublicId: automationId, body: changes });
          expect(saved.statusCode).toBe(200);
          expect(await readAutomationRow(automationId)).toMatchObject({
            status: 'live',
            target_scope: changes.target_scope,
            ...NONE,
          });
        }
      },
    );

    it('a linked next post keeps its post through a save, a pause and a go-live; moving it is still 409', async () => {
      const linked = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        steps: completeAutomationSteps(),
        status: 'live',
        target_scope: 'next',
        target_starts_at: PUBLISHED_AT,
        next_post_status: 'linked',
        next_post_linked_at: PUBLISHED_AT,
        target_instagram_media_id: POST,
      });
      const automationPublicId = linked.public_id;
      const isStillLinked = async () =>
        expect(await readAutomationRow(automationPublicId)).toMatchObject({
          next_post_status: 'linked',
          ...POST_ONLY,
        });
      const renamed = await edit({
        automationPublicId,
        body: { name: 'Renamed', target_instagram_story_id: STORY },
      });
      expect(renamed.statusCode).toBe(200);
      await isStillLinked();
      const moved = await edit({ automationPublicId, body: { target_scope: 'any' } });
      expect(moved.statusCode).toBe(409);
      expect(errorOf(moved).reason).toBe('next_post_already_linked');
      const paused = await action({ automationPublicId, name: 'pause', body: { mode: 'keep' } });
      expect(paused.statusCode).toBe(200);
      await expireAutomationStateChangeLock(automationPublicId);
      expect((await goLive(automationPublicId)).statusCode).toBe(200);
      await isStillLinked();
    });
  });

  describe('a read-only plan (AU4 (1), P10, AC-6.8, AC-6.24)', () => {
    const enforced = env.LAPSED_PLAN_READ_ONLY_ENABLED;

    afterEach(() => {
      env.LAPSED_PLAN_READ_ONLY_ENABLED = enforced;
    });

    it('refuses go-live with 403 organization_read_only; drafts, pause and delete stay open', async () => {
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        steps: completeAutomationSteps(),
      });
      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;

      const draft = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
      });
      expect(draft.statusCode).toBe(200);
      const refused = await goLive(dataOf<{ id: string }>(draft).id);
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).reason).toBe('organization_read_only');
      // The plan refusal contract (P269): when write access ended (yesterday's period end).
      const refusal = errorOf(refused) as { grace_ends_at?: string; upgrade_required?: boolean };
      expect(refusal.upgrade_required).toBe(true);
      expect(Date.parse(refusal.grace_ends_at ?? '')).toBeLessThan(Date.now());
      const paused = await action({
        automationPublicId: live.public_id,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(paused.statusCode).toBe(200);
      expect((await remove(live.public_id)).statusCode).toBe(204);
    });

    it('checks the plan before the permission on go-live (change-plan-gates R2, P4)', async () => {
      const draft = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
      });
      const draftId = dataOf<{ id: string }>(draft).id;

      // Writable: a viewer is refused by the permission.
      const writable = await goLive(draftId, team.viewerToken);
      expect(writable.statusCode).toBe(403);
      expect(errorOf(writable).reason).not.toBe('organization_read_only');

      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;

      // Read-only: the plan answers first, before the permission.
      const readOnly = await goLive(draftId, team.viewerToken);
      expect(readOnly.statusCode).toBe(403);
      expect(errorOf(readOnly).reason).toBe('organization_read_only');
    });
  });

  describe('route 30 — save content (AU12, AC-6.6)', () => {
    it('saves anything on a draft; on a live one refuses a content problem and saves nothing', async () => {
      const automationId = await createDraft();
      expect(
        (await edit({ automationPublicId: automationId, body: { steps: { messages: [] } } }))
          .statusCode,
      ).toBe(200);
      await edit({ automationPublicId: automationId, body: { steps: completeAutomationSteps() } });
      await goLive(automationId);
      const refused = await edit({
        automationPublicId: automationId,
        body: { steps: { messages: [] } },
      });
      expect(refused.statusCode).toBe(400);
      expect(errorOf(refused).errors?.map((item) => item.field)).toContain('body.steps.messages');
      expect((await readAutomationRow(automationId))?.steps).toEqual(completeAutomationSteps());
    });

    it('refuses turning a PRO part on without PRO, keeps one already on, and keeps the way to start in its group', async () => {
      await usePlan(FREE_PLAN_FEATURES);
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        steps: completeAutomationSteps({ email: { on: true, wordings: ['Email?'] } }),
      });
      const turnOn = await edit({
        automationPublicId: live.public_id,
        body: {
          steps: completeAutomationSteps({
            email: { on: true, wordings: ['Email?'] },
            phone: { on: true, wordings: ['Phone?'] },
          }),
        },
      });
      expect(turnOn.statusCode).toBe(403);
      expect(errorOf(turnOn).reason).toBe('plan_lacks_feature');
      // The plan refusal contract (P269): the first PRO part the plan lacks, by its plan key.
      expect(errorOf(turnOn)).toMatchObject({ feature: 'phone_ask', upgrade_required: true });
      // change-plan-gates AP3: the entitlement module's refusal builder answers the body the
      // automation built itself before — every field, its value and its order.
      expect(errorOf(turnOn)).toEqual({
        type: 'request_error',
        code: 'forbidden',
        reason: 'plan_lacks_feature',
        detail: 'Your plan does not include this feature. Upgrade your plan to use it.',
        feature: 'phone_ask',
        upgrade_required: true,
        documentation_url: expect.stringMatching(/\/errors\/forbidden$/),
      });
      expect(Object.keys(errorOf(turnOn))).toEqual([
        'type',
        'code',
        'reason',
        'detail',
        'feature',
        'upgrade_required',
        'documentation_url',
      ]);
      const keepsIt = await edit({ automationPublicId: live.public_id, body: { name: 'Renamed' } });
      expect(keepsIt.statusCode).toBe(200);
      expect(dataOf(keepsIt)).toMatchObject({ name: 'Renamed', pro_parts_off: ['email_ask'] });
      const otherGroup = await edit({
        automationPublicId: live.public_id,
        body: { trigger_type: 'dm_keyword' },
      });
      expect(otherGroup.statusCode).toBe(400);
    });
  });

  describe("route 30 — a live save keeps go-live's account checks (fix B-01)", () => {
    const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] };

    it('refuses turning a live automation into a second catch-all on the account and saves nothing', async () => {
      const catchAll = await createDraft({
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        name: 'Fallback',
        steps,
      });
      expect((await goLive(catchAll)).statusCode).toBe(200);
      const keyword = await createDraft({ trigger_type: 'dm_keyword', keywords: ['price'], steps });
      expect((await goLive(keyword)).statusCode).toBe(200);
      const refused = await edit({
        automationPublicId: keyword,
        body: { trigger_type: 'default_reply', default_reply_mode: 'every_time' },
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toEqual(['trigger_type: catch_all_taken']);
      expect((await readAutomationRow(keyword))?.trigger_type).toBe('dm_keyword');
    });

    it('refuses raising the live starter questions over 4 on the account, or repeating one', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const first = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['One?', 'Two?'],
        steps,
      });
      expect((await goLive(first)).statusCode).toBe(200);
      const second = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['Three?', 'Four?'],
        steps,
      });
      expect((await goLive(second)).statusCode).toBe(200);
      const overLimit = await edit({
        automationPublicId: second,
        body: { starter_questions: ['Three?', 'Four?', 'Five?', 'Six?'] },
      });
      expect(overLimit.statusCode).toBe(409);
      expect(problemsOf(overLimit)).toEqual(['starter_questions: starter_questions_over_limit']);
      const repeated = await edit({
        automationPublicId: second,
        body: { starter_questions: ['Three?', ' one? '] },
      });
      expect(repeated.statusCode).toBe(409);
      expect(problemsOf(repeated)).toEqual(['starter_questions: starter_question_repeated']);
      expect((await readAutomationRow(second))?.starter_questions).toEqual(['Three?', 'Four?']);
    });

    it("refuses a live save that adds a part the account's feature check refuses", async () => {
      const automationId = await createDraft({ trigger_type: 'story_reply' });
      await edit({ automationPublicId: automationId, body: { steps: completeAutomationSteps() } });
      expect((await goLive(automationId)).statusCode).toBe(200);
      // A mention still waits for Meta's test (E-D11): the same group, so the save may try it.
      const refused = await edit({
        automationPublicId: automationId,
        body: { trigger_type: 'mention' },
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toContain('trigger_type: feature_not_offered');
      expect((await readAutomationRow(automationId))?.trigger_type).toBe('story_reply');
    });

    it('still saves a live one that changes none of the account checks, and a paused one waits for go-live', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const catchAll = await createDraft({
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps,
      });
      expect((await goLive(catchAll)).statusCode).toBe(200);
      const renamed = await edit({ automationPublicId: catchAll, body: { name: 'Renamed' } });
      expect(renamed.statusCode).toBe(200);
      const keyword = await createDraft({ trigger_type: 'dm_keyword', keywords: ['price'], steps });
      expect((await goLive(keyword)).statusCode).toBe(200);
      await expireAutomationStateChangeLock(keyword);
      expect(
        (await action({ automationPublicId: keyword, name: 'pause', body: { mode: 'keep' } }))
          .statusCode,
      ).toBe(200);
      const paused = await edit({
        automationPublicId: keyword,
        body: { trigger_type: 'default_reply', default_reply_mode: 'every_time' },
      });
      expect(paused.statusCode).toBe(200);
      await expireAutomationStateChangeLock(keyword);
      expect(problemsOf(await goLive(keyword))).toEqual(['trigger_type: catch_all_taken']);
    });
  });

  describe('route 30 — a live move to or from starter_question (fix-starter-question-resync B-04)', () => {
    async function insertLive(overrides: Record<string, unknown>) {
      return insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: [],
        ...overrides,
      });
    }

    it('moves a live starter-question automation to ref_link and back, keeping its questions', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const live = await insertLive({
        trigger_type: 'starter_question',
        starter_questions: ['Price?', 'Shipping?'],
      });

      const away = await edit({
        automationPublicId: live.public_id,
        body: { trigger_type: 'ref_link', ref_code: 'resync-promo' },
      });
      expect(away.statusCode).toBe(200);
      expect(await readAutomationRow(live.public_id)).toMatchObject({
        trigger_type: 'ref_link',
        starter_questions: ['Price?', 'Shipping?'],
      });

      const back = await edit({
        automationPublicId: live.public_id,
        body: { trigger_type: 'starter_question' },
      });
      expect(back.statusCode).toBe(200);
      expect(await readAutomationRow(live.public_id)).toMatchObject({
        trigger_type: 'starter_question',
        starter_questions: ['Price?', 'Shipping?'],
      });
    });

    it("refuses a live move to starter_question past the account's four questions, or repeating one, and saves nothing", async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      await insertLive({
        trigger_type: 'starter_question',
        starter_questions: ['One?', 'Two?', 'Three?'],
      });
      const moving = await insertLive({
        trigger_type: 'ref_link',
        ref_code: 'resync-limit',
        starter_questions: ['Four?', 'Five?'],
      });

      const overLimit = await edit({
        automationPublicId: moving.public_id,
        body: { trigger_type: 'starter_question' },
      });
      // D-1: one code for every live-save account check — go-live's `409 automation_not_ready`.
      expect(overLimit.statusCode).toBe(409);
      expect(errorOf(overLimit).reason).toBe('automation_not_ready');
      expect(problemsOf(overLimit)).toEqual(['starter_questions: starter_questions_over_limit']);

      const repeated = await edit({
        automationPublicId: moving.public_id,
        body: { trigger_type: 'starter_question', starter_questions: ['two?'] },
      });
      expect(repeated.statusCode).toBe(409);
      expect(problemsOf(repeated)).toEqual(['starter_questions: starter_question_repeated']);
      expect(await readAutomationRow(moving.public_id)).toMatchObject({
        trigger_type: 'ref_link',
        starter_questions: ['Four?', 'Five?'],
      });

      const fits = await edit({
        automationPublicId: moving.public_id,
        body: { trigger_type: 'starter_question', starter_questions: ['Four?'] },
      });
      expect(fits.statusCode).toBe(200);
    });
  });

  describe('routes 32 and 33 — the 10-second lock (AL4, AC-5)', () => {
    it('a status change within 10 s answers 409 with the seconds left; a no-op repeat never does', async () => {
      const automationId = await createDraft();
      expect((await goLive(automationId)).statusCode).toBe(200);
      // Already live: a repeat changes nothing and is never locked (L-D17).
      expect((await goLive(automationId)).statusCode).toBe(200);
      const locked = await action({
        automationPublicId: automationId,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(locked.statusCode).toBe(409);
      const error = errorOf(locked) as { reason: string; retry_after_seconds: number };
      expect(error.reason).toBe('automation_recently_changed');
      expect(error.retry_after_seconds).toBeGreaterThanOrEqual(1);
      expect(error.retry_after_seconds).toBeLessThanOrEqual(10);
      expect(locked.headers['retry-after']).toBe(String(error.retry_after_seconds));
      expect((await readAutomationRow(automationId))?.status).toBe('live');

      await expireAutomationStateChangeLock(automationId);
      const paused = await action({
        automationPublicId: automationId,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(paused.statusCode).toBe(200);
      // A paused one's cancel cut-off is not a status change: no lock, and it starts none.
      const cancelled = await action({
        automationPublicId: automationId,
        name: 'pause',
        body: { mode: 'cancel' },
      });
      expect(cancelled.statusCode).toBe(200);
      const tooSoon = await goLive(automationId);
      expect(tooSoon.statusCode).toBe(409);
      expect(errorOf(tooSoon).reason).toBe('automation_recently_changed');
      await expireAutomationStateChangeLock(automationId);
      expect((await goLive(automationId)).statusCode).toBe(200);
    });
  });

  describe('routes 33 and 34 — pause and duplicate (AU14, AU15)', () => {
    it('pause keep, then cancel sets the cut-off; a draft cannot pause; go live again from paused (AC-6.15, AC-6.16)', async () => {
      const draft = await createDraft();
      const refused = await action({
        automationPublicId: draft,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('transition_not_allowed');
      await goLive(draft);
      await expireAutomationStateChangeLock(draft);
      const kept = await action({
        automationPublicId: draft,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(dataOf(kept)).toMatchObject({ status: 'paused', cancelled_before_at: null });
      const cancelled = await action({
        automationPublicId: draft,
        name: 'pause',
        body: { mode: 'cancel' },
      });
      expect(dataOf(cancelled)).toMatchObject({
        status: 'paused',
        cancelled_before_at: expect.any(String),
      });
      const pausedRow = await readAutomationRow(draft);
      await expireAutomationStateChangeLock(draft);
      expect((await goLive(draft)).statusCode).toBe(200);
      const resumed = await readAutomationRow(draft);
      expect(resumed?.status).toBe('live');
      // Every go-live, a resume included, moves published_at; a pause leaves it (AL5).
      expect(resumed?.published_at?.getTime()).toBeGreaterThan(
        pausedRow?.published_at?.getTime() ?? Number.POSITIVE_INFINITY,
      );
    });

    it('duplicates as a draft "(copy)" with counters at 0 and a new link name (AC-6.17)', async () => {
      const source = await createDraft({
        trigger_type: 'ref_link',
        ref_code: 'spring',
        name: 'Spring',
      });
      const copy = await action({
        automationPublicId: source,
        name: 'duplicate',
        idempotencyKey: randomUUID(),
      });
      expect(copy.statusCode).toBe(200);
      expect(dataOf(copy)).toMatchObject({
        name: 'Spring (copy)',
        status: 'draft',
        counts: { runs_started: 0 },
        ref_code: expect.stringMatching(/^spring-[A-Za-z0-9]{4}$/),
      });
      const withoutKey = await action({ automationPublicId: source, name: 'duplicate' });
      expect(withoutKey.statusCode).toBe(422);
    });

    it('replaces the copied public reply lines with the ones sent, and refuses any other field (AL9, AC-11)', async () => {
      const source = await createDraft({
        trigger_type: 'comment',
        name: 'Lines',
        public_reply_texts: ['Sent you a DM', 'Check your inbox'],
      });
      const copied = await action({
        automationPublicId: source,
        name: 'duplicate',
        idempotencyKey: randomUUID(),
      });
      expect(dataOf(copied)).toMatchObject({
        public_reply_texts: ['Sent you a DM', 'Check your inbox'],
      });
      const replaced = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: ['  New line  '] },
        idempotencyKey: randomUUID(),
      });
      expect(replaced.statusCode).toBe(200);
      expect(dataOf(replaced)).toMatchObject({ public_reply_texts: ['New line'] });
      const reusedKey = randomUUID();
      await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: ['One'] },
        idempotencyKey: reusedKey,
      });
      const changedBody = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: ['Two'] },
        idempotencyKey: reusedKey,
      });
      expect(changedBody.statusCode).toBe(422);
      const refused = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { name: 'Other' },
        idempotencyKey: randomUUID(),
      });
      expect(refused.statusCode).toBe(400);
      const emptyLine = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: [''] },
        idempotencyKey: randomUUID(),
      });
      expect(emptyLine.statusCode).toBe(400);
    });
  });

  describe('a hidden hello is never stored, checked or counted (bug 35)', () => {
    /** Two versions (a PRO part), the first with no text and no "next step" button: go-live refuses it. */
    const brokenHello = {
      on: true,
      nudge: true,
      versions: [
        { text: '', buttons: [] },
        { text: 'Second hello', buttons: [{ title: 'Send it', action: 'next' as const }] },
      ],
    };
    const hiddenHelloSteps = completeAutomationSteps({ hello: brokenHello });
    const switchedOff = { ...brokenHello, on: false };

    /** The fields each start needs beyond its type. */
    const START_FIELDS: Record<string, Record<string, unknown>> = {
      ref_link: { ref_code: 'spring' },
      starter_question: { starter_questions: ['Prices?'] },
      default_reply: { default_reply_mode: 'every_time' },
      tag_added: { trigger_tag: 'vip' },
      tag_removed: { trigger_tag: 'vip' },
      ad_message: { ad_id: '1203' },
    };
    const startsWithoutHello = AUTOMATION_TRIGGER_TYPES.filter(
      (triggerType) => !hasAutomationHelloStep(triggerType),
    );

    /** An automation saved before 22 Dec 2026: the hidden hello on in its stored steps. */
    function insertOld(triggerType: string, columns: Record<string, unknown> = {}) {
      return insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        name: `Old ${triggerType}`,
        trigger_type: triggerType,
        steps: hiddenHelloSteps,
        ...START_FIELDS[triggerType],
        ...columns,
      });
    }

    async function storedHelloOf(automationPublicId: string) {
      return (await readAutomationRow(automationPublicId))?.steps.hello;
    }

    it.each(startsWithoutHello)(
      'an old %s draft goes live and is duplicated with its hello stored off, its versions kept',
      async (triggerType) => {
        await usePlan(CREATOR_PLAN_FEATURES);
        const old = await insertOld(triggerType);

        const copy = await action({
          automationPublicId: old.public_id,
          name: 'duplicate',
          idempotencyKey: randomUUID(),
        });
        expect(copy.statusCode, copy.body).toBe(200);
        expect(await storedHelloOf(dataOf<{ id: string }>(copy).id)).toEqual(switchedOff);

        const live = await goLive(old.public_id);
        expect(live.statusCode, live.body).toBe(200);
        expect(dataOf<{ steps: unknown }>(live).steps).toMatchObject({ hello: switchedOff });
        expect(await storedHelloOf(old.public_id)).toEqual(switchedOff);
      },
    );

    it.each(startsWithoutHello)(
      'a create and a save of a %s automation that send the hello on store it off',
      async (triggerType) => {
        const automationId = await createDraft({
          trigger_type: triggerType,
          steps: hiddenHelloSteps,
          ...START_FIELDS[triggerType],
        });
        expect(await storedHelloOf(automationId)).toEqual(switchedOff);

        const saved = await edit({
          automationPublicId: automationId,
          body: { steps: hiddenHelloSteps },
        });
        expect(saved.statusCode, saved.body).toBe(200);
        expect(await storedHelloOf(automationId)).toEqual(switchedOff);
      },
    );

    it('a move from a keyword DM to a start without the step switches the hello off', async () => {
      const automationId = await createDraft({ trigger_type: 'dm_keyword', keywords: ['price'] });
      expect((await storedHelloOf(automationId))?.on).toBe(true);
      const moved = await edit({
        automationPublicId: automationId,
        body: { trigger_type: 'shared_post' },
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect((await storedHelloOf(automationId))?.on).toBe(false);
    });

    it('needs no PRO: on Free an old link draft with two hidden hello versions goes live', async () => {
      await usePlan(FREE_PLAN_FEATURES);
      const old = await insertOld('ref_link');
      const before = await read(old.public_id);
      expect(dataOf(before)).toMatchObject({
        pro_parts_off: [],
        steps: { hello: switchedOff },
      });
      const live = await goLive(old.public_id);
      expect(live.statusCode, live.body).toBe(200);
    });

    it('a rename of an old live one stores the hello off, ends no run waiting on that hello and keeps a bad_text stop', async () => {
      const old = await insertOld('first_message', {
        status: 'live',
        steps: completeAutomationSteps(),
        stopped_reason: 'bad_text',
        stopped_at: new Date(),
      });
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const run = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: old.id,
        contactId: contact.id,
        trigger_type: 'first_message',
        once_key: 'first',
        current_step: 'comment_reply',
        waiting_for: 'opening_message_button',
      });

      const renamed = await edit({ automationPublicId: old.public_id, body: { name: 'Renamed' } });

      expect(renamed.statusCode, renamed.body).toBe(200);
      expect((await storedHelloOf(old.public_id))?.on).toBe(false);
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'waiting',
        waiting_for: 'opening_message_button',
      });
      expect((await readAutomationRow(old.public_id))?.stopped_reason).toBe('bad_text');
    });

    it('leaves the hello of a start with the step as it is saved, through go-live and duplicate', async () => {
      const steps = completeAutomationSteps();
      for (const overrides of [
        { trigger_type: 'comment' },
        { trigger_type: 'dm_keyword', keywords: ['price'] },
      ]) {
        const automationId = await createDraft({ ...overrides, steps });
        const live = await goLive(automationId);
        expect(live.statusCode, live.body).toBe(200);
        expect(await storedHelloOf(automationId)).toEqual(steps.hello);
        const copy = await action({
          automationPublicId: automationId,
          name: 'duplicate',
          idempotencyKey: randomUUID(),
        });
        expect(await storedHelloOf(dataOf<{ id: string }>(copy).id)).toEqual(steps.hello);
      }
    });
  });

  describe('route 31 — delete (AU16, P11, AC-6.18)', () => {
    it('deletes without a reason; other needs a note; it is gone from list and read', async () => {
      const automationId = await createDraft();
      expect((await remove(automationId, 'reason=other')).statusCode).toBe(400);
      expect((await remove(automationId)).statusCode).toBe(204);
      expect((await read(automationId)).statusCode).toBe(404);
      expect(dataOf<unknown[]>(await list(`channel_account_id=${account.public_id}`))).toEqual([]);
    });
  });

  describe('POST …/restore — bring a deleted automation back (AL3, AC-1, AC-2, AC-3)', () => {
    function restore(automationPublicId: string, { isKeyed = true }: { isKeyed?: boolean } = {}) {
      return action({
        automationPublicId,
        name: 'restore',
        ...(isKeyed ? { idempotencyKey: randomUUID() } : {}),
      });
    }

    it('a draft comes back a draft, a live one paused with its go-live time; reason cleared; audited', async () => {
      const draft = await createDraft({ name: 'Draft one' });
      expect((await remove(draft, 'reason=mistake')).statusCode).toBe(204);
      const restoredDraft = await restore(draft);
      expect(restoredDraft.statusCode).toBe(200);
      expect(dataOf(restoredDraft)).toMatchObject({ id: draft, status: 'draft' });
      const draftRow = await readAutomationRow(draft);
      expect(draftRow).toMatchObject({ deleted_at: null, delete_reason: null, delete_note: null });
      expect((await read(draft)).statusCode).toBe(200);

      const live = await createDraft({ name: 'Live one' });
      expect((await goLive(live)).statusCode).toBe(200);
      const publishedAt = (await readAutomationRow(live))?.published_at;
      expect((await remove(live)).statusCode).toBe(204);
      const restoredLive = await restore(live);
      expect(dataOf(restoredLive)).toMatchObject({ status: 'paused', health: { status: null } });
      expect((await readAutomationRow(live))?.published_at).toEqual(publishedAt);
      // Not the 10-second lock (L-D16): it may go live at once.
      expect((await goLive(live)).statusCode).toBe(200);

      const audits = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.automation.restore',
      });
      expect(audits).toHaveLength(2);
    });

    it('comes back paused and its go-live reruns every check — a slot taken meanwhile refuses it (AC-4)', async () => {
      const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Welcome' }] };
      const first = await createDraft({ trigger_type: 'first_message', name: 'Welcome A', steps });
      expect((await goLive(first)).statusCode).toBe(200);
      expect((await remove(first)).statusCode).toBe(204);
      const second = await createDraft({ trigger_type: 'first_message', name: 'Welcome B', steps });
      expect((await goLive(second)).statusCode).toBe(200);

      const restored = await restore(first);
      expect(dataOf(restored)).toMatchObject({ status: 'paused' });
      const refused = await goLive(first);
      expect(problemsOf(refused)).toEqual(['trigger_type: catch_all_taken']);
      expect((await readAutomationRow(first))?.status).toBe('paused');
    });

    it('replays the same key with the first answer, never a second restore (idempotency)', async () => {
      const automationId = await createDraft({ name: 'Replayed' });
      expect((await remove(automationId)).statusCode).toBe(204);
      const key = randomUUID();
      const first = await action({
        automationPublicId: automationId,
        name: 'restore',
        idempotencyKey: key,
      });
      const again = await action({
        automationPublicId: automationId,
        name: 'restore',
        idempotencyKey: key,
      });
      expect(first.statusCode).toBe(200);
      expect(again.statusCode).toBe(200);
      expect(again.headers['x-idempotency-replay']).toBe('true');
      expect(dataOf(again)).toMatchObject({ id: automationId, status: 'draft' });
    });

    it('a link name taken meanwhile gets a free one and warns ref_code_changed', async () => {
      const source = await createDraft({
        trigger_type: 'ref_link',
        ref_code: 'spring',
        name: 'Spring',
      });
      expect((await remove(source)).statusCode).toBe(204);
      await createDraft({ trigger_type: 'ref_link', ref_code: 'spring', name: 'Spring again' });
      const restored = await restore(source);
      expect(restored.statusCode).toBe(200);
      expect(dataOf(restored)).toMatchObject({
        ref_code: expect.stringMatching(/^spring-[A-Za-z0-9]{4}$/),
      });
      const warnings = (
        restored.json() as {
          meta: { warnings: Array<{ reason: string; field: string; detail: string }> };
        }
      ).meta.warnings;
      expect(warnings).toEqual([
        expect.objectContaining({ reason: 'ref_code_changed', field: 'ref_code' }),
      ]);
      expect(warnings[0]?.detail).toContain('Spring again');
    });

    it('404 when not deleted or unknown; 422 without an idempotency key', async () => {
      const kept = await createDraft();
      const notDeleted = await restore(kept);
      expect(notDeleted.statusCode).toBe(404);
      expect(errorOf(notDeleted).reason).toBe('automation_not_found');
      expect((await restore(generatePublicId('automation'))).statusCode).toBe(404);
      expect((await remove(kept)).statusCode).toBe(204);
      expect((await restore(kept, { isKeyed: false })).statusCode).toBe(422);
    });
  });

  describe('route 35 — the keyword test (AU17, AC-6.20, AC-6.21)', () => {
    it('answers the match, exact or close, and which automation answers first (newest go-live, AL5); it saves nothing', async () => {
      const older = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'Older guide',
        keywords: ['free guide'],
        keyword_match: 'similar',
      });
      // A typo matches only under `similar` (feat-automation-triggers AT4; new ones default to contains).
      const automationId = await createDraft({
        name: 'Newer guide',
        keywords: ['free guide'],
        keyword_match: 'similar',
      });
      await goLive(automationId);
      const close = await action({
        automationPublicId: older.public_id,
        name: 'keyword-test',
        body: { text: 'Can I get the FREE guida please' },
      });
      expect(close.statusCode).toBe(200);
      expect(dataOf(close)).toMatchObject({
        is_match: false,
        matched_keyword: 'free guide',
        match_kind: 'close',
        first_answering_automation: { id: automationId, name: 'Newer guide' },
        reason: 'other_answers_first',
      });
      const shortWord = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'fret guide' },
      });
      expect(dataOf(shortWord)).toMatchObject({ is_match: false, reason: 'no_keyword' });
      const exact = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'the free guide' },
      });
      expect(dataOf(exact)).toMatchObject({ is_match: true, match_kind: 'exact', reason: null });
      // A resume moves the older one to the front: pause, then go live again.
      await action({ automationPublicId: older.public_id, name: 'pause', body: { mode: 'keep' } });
      await expireAutomationStateChangeLock(older.public_id);
      expect((await goLive(older.public_id)).statusCode).toBe(200);
      const afterResume = await action({
        automationPublicId: older.public_id,
        name: 'keyword-test',
        body: { text: 'the free guide' },
      });
      expect(dataOf(afterResume)).toMatchObject({ is_match: true, reason: null });
    });

    it('matches an emoji-only exact keyword and accents typed two ways (fix-lane-three-and-five-edge-cases AU2, AU3)', async () => {
      const fire = '\u{1F525}';
      const emoji = await createDraft({ name: 'Fire', keywords: [fire], keyword_match: 'exact' });
      expect(
        dataOf(
          await action({ automationPublicId: emoji, name: 'keyword-test', body: { text: fire } }),
        ),
      ).toMatchObject({ matched_keyword: fire, match_kind: 'exact' });
      const accent = await createDraft({
        name: 'Cafe',
        keywords: ['caf\u00E9'],
        keyword_match: 'similar',
      });
      expect(
        dataOf(
          await action({
            automationPublicId: accent,
            name: 'keyword-test',
            body: { text: 'cafe\u0301 please' },
          }),
        ),
      ).toMatchObject({ matched_keyword: 'caf\u00E9', match_kind: 'exact' });
    });
  });

  describe('route 35 — the automation test (feat-never-silent AT1–AT5, N-D19)', () => {
    /** Inserts a stored comment of this account by her and returns its `igco_…` id. */
    async function insertStoredComment({
      organizationId,
      channelAccountId,
      contactId,
      text,
    }: {
      organizationId: number;
      channelAccountId: number;
      contactId: number;
      text: string;
    }): Promise<string> {
      const commentPublicId = generatePublicId('instagramComment');
      await operatorQuery`
        INSERT INTO app.instagram_comments
          (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
           contact_id, commenter_username, text, commented_at)
        VALUES (${commentPublicId}, ${organizationId}, ${channelAccountId}, '17900000000000001',
                ${`1780${Date.now()}`}, ${contactId}, 'pune.bakes', ${text}, now())`;
      return commentPublicId;
    }

    /** Rows an automation test must never write (AT4). */
    async function writtenRowCounts(): Promise<Record<string, number>> {
      const [row] = await operatorQuery<
        Array<{
          runs: number;
          logs: number;
          outcomes: number;
          messages: number;
          attempts: number;
          openKeys: number;
        }>
      >`
        SELECT (SELECT count(*)::int FROM app.automation_runs) AS runs,
               (SELECT count(*)::int FROM app.automation_comment_logs) AS logs,
               (SELECT count(*)::int FROM app.automation_outcome_day_counts) AS outcomes,
               (SELECT count(*)::int FROM app.instagram_outgoing_messages) AS messages,
               (SELECT count(*)::int FROM app.instagram_send_attempts) AS attempts,
               (SELECT count(*)::int FROM app.automation_run_open_keys) AS "openKeys"`;
      return { ...row };
    }

    it("walks a stored comment's steps — her pause stops it at allowed — and writes nothing", async () => {
      const automationId = await createDraft({ keywords: ['guide'] });
      await goLive(automationId);
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        automations_off_at: new Date(),
      });
      const commentPublicId = await insertStoredComment({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: contact.id,
        text: 'guide please',
      });
      const before = await writtenRowCounts();
      const response = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { instagram_comment_id: commentPublicId },
      });
      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({
        is_match: true,
        matched_keyword: 'guide',
        would_start: false,
        steps: [
          { step: 'live', state: 'passed', reason: null },
          { step: 'matched', state: 'passed', reason: null },
          { step: 'allowed', state: 'stopped', reason: 'contact_excluded' },
          { step: 'started', state: 'passed', reason: null },
        ],
        checked_with: {
          text: 'guide please',
          instagram_comment_id: commentPublicId,
          instagram_media_id: '17900000000000001',
          contact_id: contact.public_id,
        },
      });
      expect(await writtenRowCounts()).toEqual(before);
    });

    it('tests a draft, every later step not_checked without a contact (AT5)', async () => {
      const automationId = await createDraft({ keywords: ['guide'] });
      const response = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'the guide' },
      });
      expect(dataOf(response)).toMatchObject({
        would_start: false,
        steps: [
          { step: 'live', state: 'stopped', reason: 'automation_not_live' },
          { step: 'matched', state: 'passed' },
          { step: 'allowed', state: 'not_checked', reason: 'contact_not_given' },
          { step: 'started', state: 'not_checked', reason: 'contact_not_given' },
        ],
      });
    });

    it('needs exactly one of text or instagram_comment_id, and refuses an unknown field', async () => {
      const automationId = await createDraft();
      for (const body of [
        {},
        { text: 'guide', instagram_comment_id: generatePublicId('instagramComment') },
        { text: 'guide', extra: true },
        { text: 'guide', contact_id: 'not-a-contact' },
      ]) {
        const response = await action({
          automationPublicId: automationId,
          name: 'keyword-test',
          body,
        });
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
      }
    });

    it("answers 404 for another organization's comment or contact (BOLA)", async () => {
      const automationId = await createDraft();
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      const otherContact = await insertContact({
        organizationId: other.organization.id,
        instagramAccountId: otherAccount.id,
      });
      const otherComment = await insertStoredComment({
        organizationId: other.organization.id,
        channelAccountId: otherAccount.channel_account_id,
        contactId: otherContact.id,
        text: 'guide',
      });
      const comment = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { instagram_comment_id: otherComment },
      });
      expect(comment.statusCode).toBe(404);
      expect(errorOf(comment).reason).toBe('instagram_comment_not_found');
      const contact = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'guide', contact_id: otherContact.public_id },
      });
      expect(contact.statusCode).toBe(404);
      expect(errorOf(contact).reason).toBe('contact_not_found');
    });
  });

  describe('gates, team-only and audit (AC-6.25, AC-6.27)', () => {
    it('lets a Viewer read and refuses every write with missing_permission; an Editor may do them all', async () => {
      const automationId = await createDraft();
      expect((await read(automationId, team.viewerToken)).statusCode).toBe(200);
      const writes = [
        create({
          body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
          token: team.viewerToken,
        }),
        edit({ automationPublicId: automationId, body: { name: 'X' }, token: team.viewerToken }),
        goLive(automationId, team.viewerToken),
        action({
          automationPublicId: automationId,
          name: 'pause',
          body: { mode: 'keep' },
          token: team.viewerToken,
        }),
        action({
          automationPublicId: automationId,
          name: 'duplicate',
          token: team.viewerToken,
          idempotencyKey: randomUUID(),
        }),
        remove(automationId, '', team.viewerToken),
      ];
      for (const response of await Promise.all(writes)) {
        expect(response.statusCode).toBe(403);
        expect(errorOf(response).reason).toBe('missing_permission');
      }
      const editorDraft = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
        token: team.editorToken,
      });
      const editorId = dataOf<{ id: string }>(editorDraft).id;
      expect(
        (await edit({ automationPublicId: editorId, body: { name: 'E' }, token: team.editorToken }))
          .statusCode,
      ).toBe(200);
      expect((await goLive(editorId, team.editorToken)).statusCode).toBe(200);
      await expireAutomationStateChangeLock(editorId);
      expect(
        (
          await action({
            automationPublicId: editorId,
            name: 'pause',
            body: { mode: 'keep' },
            token: team.editorToken,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await action({
            automationPublicId: editorId,
            name: 'duplicate',
            token: team.editorToken,
            idempotencyKey: randomUUID(),
          })
        ).statusCode,
      ).toBe(200);
      expect((await remove(editorId, '', team.editorToken)).statusCode).toBe(204);
    });

    it('leaves one audit entry per create, edit, go-live, pause, duplicate and delete', async () => {
      const automationId = await createDraft();
      await edit({ automationPublicId: automationId, body: { name: 'Renamed' } });
      await goLive(automationId);
      await expireAutomationStateChangeLock(automationId);
      await action({ automationPublicId: automationId, name: 'pause', body: { mode: 'cancel' } });
      await action({
        automationPublicId: automationId,
        name: 'duplicate',
        idempotencyKey: randomUUID(),
      });
      await remove(automationId, 'reason=duplicate');
      for (const actionName of [
        'app.automation.create',
        'app.automation.update',
        'app.automation.go_live',
        'app.automation.pause',
        'app.automation.duplicate',
        'app.automation.delete',
      ]) {
        const rows = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: actionName,
        });
        expect(rows, actionName).toHaveLength(1);
      }
    });

    it('is team-only: a personal organization reads 404 and writes 422', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: ['automation:read', 'automation:create'],
      });
      const readResponse = await list(`channel_account_id=${account.public_id}`, personal.token);
      expect(readResponse.statusCode).toBe(404);
      expect(errorOf(readResponse).reason).toBe('team_organization_required');
      const write = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
        token: personal.token,
      });
      expect(write.statusCode).toBe(422);
    });

    it("answers 404 automation_not_found for another organization's automation — read and every action, the row unchanged", async () => {
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      const foreign = await insertAutomation({
        organizationId: other.organization.id,
        channelAccountId: otherAccount.channel_account_id,
      });
      const response = await read(foreign.public_id);
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('automation_not_found');
      for (const response of [
        await goLive(foreign.public_id),
        await action({
          automationPublicId: foreign.public_id,
          name: 'pause',
          body: { mode: 'keep' },
        }),
        await action({
          automationPublicId: foreign.public_id,
          name: 'duplicate',
          idempotencyKey: randomUUID(),
        }),
        await action({
          automationPublicId: foreign.public_id,
          name: 'keyword-test',
          body: { text: 'price' },
        }),
      ]) {
        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('automation_not_found');
      }
      expect(await readAutomationRow(foreign.public_id)).toEqual(foreign);
    });

    it("answers 404 to a restore of another organization's deleted automation, which stays deleted (AC-2)", async () => {
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      const foreign = await insertAutomation({
        organizationId: other.organization.id,
        channelAccountId: otherAccount.channel_account_id,
        deleted_at: new Date(),
      });
      const response = await action({
        automationPublicId: foreign.public_id,
        name: 'restore',
        idempotencyKey: randomUUID(),
      });
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('automation_not_found');
      expect((await readAutomationRow(foreign.public_id))?.deleted_at).not.toBeNull();
    });
  });
});
