import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { organization_entitlement_overrides } from '@/domains/billing/sub-domains/entitlement/entitlement-override.schema.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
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
import { BroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import { runBroadcastStartDuty } from '@/domains/app/sub-domains/broadcast/workers/broadcast-start.processor.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { insertContactProperty } from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import {
  completeAutomationSteps,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';

const BROADCASTS_PATH = testApiPath('/app/broadcasts');
const SEGMENTS_PATH = testApiPath('/app/segments');

/** The path of one broadcast, or one of its actions. */
function broadcastPath(
  broadcastPublicId: string,
  action?: 'send' | 'cancel' | 'duplicate',
): string {
  return `${BROADCASTS_PATH}/${broadcastPublicId}${action === undefined ? '' : `/${action}`}`;
}

/** A one-condition tree: she shared her email. */
const EMAIL_CONDITIONS = { op: 'and', items: [{ field: 'details', has: 'email' }] };

/** One plain text message. */
const TEXT_MESSAGE = { kind: 'text', wait_minutes: 0, text: 'The drop is live.' };

/** The Broadcast object as the routes answer it (7.A.6). */
interface BroadcastAnswer {
  id: string;
  channel_account_id: string;
  name: string;
  status: string;
  mode: string;
  segment_id: string | null;
  conditions: unknown;
  messages: unknown[];
  start_automation_id: string | null;
  skip_in_automation: boolean;
  scheduled_at: string | null;
  ends_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  numbers: Record<string, number>;
  sending_stop: { reason: string; stop_until: string | null } | null;
  created_by_user_id: string | null;
  updated_at: string;
}

/**
 * Routes 70–76 of the broadcasts (routes-final § 7.A, ROUTE R22) over HTTP: the draft and its
 * audience (a segment or one-off conditions, never both), 0–3 messages checked as automation
 * messages (AC-9.4), the button's live automation, the edit only in draft, the send in its three
 * modes with the copy of the conditions (AC-9.8), every row of 7.A.9, cancel and delete by status
 * (AC-9.7, AC-9.8), the list with its numbers and a cursor (AC-9.9), PRO through the `broadcasts`
 * switch, the read-only plan on send, the Viewer, idempotency, team-only, the audit entries, another
 * organization's broadcast (K1), the segment delete's draft step (BC17) and `skip_in_automation`
 * (feat-audience BC1: `true` by default, editable only while a draft, on every read). The copy as a
 * draft (feat-launch-ui-api-gaps 11-R1, 11.A — acceptance A-5): a sent broadcast's copy is a fresh
 * draft with the same account, audience, messages and setting, named "<name> (copy)" unless a name
 * is given, cut to 255; its refusals (11.A.9) and its audit entry.
 */
describe('Broadcast routes (list, draft, open, edit, delete, send, cancel)', () => {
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

  /** Gives `organizationId` a plan with these features (P83). */
  async function usePlan({
    features,
    organizationId = team.organization.id,
  }: {
    features: typeof FREE_PLAN_FEATURES;
    organizationId?: number;
  }): Promise<number> {
    const plan = await createTestPlan({ features, priceMonthly: '29.00', priceYearly: '276.00' });
    await createTestSubscription({ organizationId, planId: plan.id, status: 'ACTIVE' });
    return plan.id;
  }

  /** A POST with an idempotency key (71, 75, 76). */
  function post({
    url,
    payload,
    token = team.ownerToken,
    idempotencyKey = randomUUID(),
  }: {
    url: string;
    payload: unknown;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url,
      token,
      payload,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  /** Route 71 on the team's account. */
  function create({
    body = {},
    token = team.ownerToken,
    accountPublicId = account.public_id,
  }: {
    body?: Record<string, unknown>;
    token?: string;
    accountPublicId?: string;
  } = {}): Promise<InjectHttpResult> {
    return post({
      url: BROADCASTS_PATH,
      token,
      payload: { channel_account_id: accountPublicId, name: 'Drop', ...body },
    });
  }

  /** Route 71, expecting `200`. */
  async function createBroadcast(body: Record<string, unknown> = {}): Promise<BroadcastAnswer> {
    const response = await create({ body });
    expect(response.statusCode, response.body).toBe(200);
    return dataOf<BroadcastAnswer>(response);
  }

  /** A complete draft: one message and one-off conditions. */
  function createCompleteDraft(): Promise<BroadcastAnswer> {
    return createBroadcast({ messages: [TEXT_MESSAGE], conditions: EMAIL_CONDITIONS });
  }

  /** Route 75. */
  function send(
    broadcastPublicId: string,
    payload: Record<string, unknown> = { mode: 'now' },
  ): Promise<InjectHttpResult> {
    return post({ url: broadcastPath(broadcastPublicId, 'send'), payload });
  }

  /** Route 76. */
  function cancel(broadcastPublicId: string): Promise<InjectHttpResult> {
    return post({ url: broadcastPath(broadcastPublicId, 'cancel'), payload: {} });
  }

  /** The copy (11-R1); without `payload` the request has no body. */
  function duplicate(
    broadcastPublicId: string,
    {
      payload,
      token = team.ownerToken,
    }: { payload?: Record<string, unknown>; token?: string } = {},
  ): Promise<InjectHttpResult> {
    return post({ url: broadcastPath(broadcastPublicId, 'duplicate'), payload, token });
  }

  /** Route 73. */
  function patch(
    broadcastPublicId: string,
    payload: Record<string, unknown>,
    token = team.ownerToken,
  ): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: broadcastPath(broadcastPublicId),
      token,
      payload,
    });
  }

  /** Route 74. */
  function remove(broadcastPublicId: string, token = team.ownerToken): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: broadcastPath(broadcastPublicId),
      token,
    });
  }

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function errorOf(response: InjectHttpResult): {
    reason?: string;
    errors?: { field: string; reason?: string }[];
  } {
    return (response.json() as { error: { reason?: string; errors?: { field: string }[] } }).error;
  }

  /** Saves a segment on the team's account (route 78). */
  async function createSegment(): Promise<{ id: string }> {
    const response = await post({
      url: SEGMENTS_PATH,
      payload: { channel_account_id: account.public_id, name: 'VIP', conditions: EMAIL_CONDITIONS },
    });
    expect(response.statusCode).toBe(200);
    return dataOf<{ id: string }>(response);
  }

  describe('on a plan with broadcasts (Creator)', () => {
    beforeEach(async () => {
      await usePlan({ features: CREATOR_PLAN_FEATURES });
    });

    it('makes a draft on its account and answers it with its numbers', async () => {
      const broadcast = await createBroadcast({ name: '  Winter drop  ' });
      expect(broadcast).toMatchObject({
        channel_account_id: account.public_id,
        name: 'Winter drop',
        status: 'draft',
        mode: 'now',
        segment_id: null,
        conditions: null,
        messages: [],
        start_automation_id: null,
        numbers: { matched: 0, sent: 0, skipped: 0, failed: 0, replies: 0, taps: 0 },
        created_by_user_id: team.owner.public_id,
      });
      expect(broadcast.id).toMatch(/^brc_[a-z0-9]{21}$/);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.broadcast.create',
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]?.metadata).toMatchObject({ broadcast_public_id: broadcast.id });
    });

    it('refuses 4 messages, both audiences and a broken message with 400 (AC-9.4)', async () => {
      const four = await create({ body: { messages: Array(4).fill(TEXT_MESSAGE) } });
      expect(four.statusCode).toBe(400);
      expect(errorOf(four).errors?.[0]?.field).toMatch(/^body\.messages/);
      const segment = await createSegment();
      const both = await create({ body: { segment_id: segment.id, conditions: EMAIL_CONDITIONS } });
      expect(both.statusCode).toBe(400);
      const blank = await create({ body: { messages: [{ ...TEXT_MESSAGE, text: '  ' }] } });
      expect(blank.statusCode).toBe(400);
      expect(errorOf(blank).errors?.map((item) => item.field)).toEqual(['body.messages.0.text']);
    });

    it("refuses a segment, a button automation or a condition automation that is not the account's with 400", async () => {
      const other = await insertInstagramAccount({ organizationId: team.organization.id });
      const foreignAutomation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: other.id,
        status: 'live',
        steps: completeAutomationSteps(),
      });
      const draftAutomation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const otherSegment = await post({
        url: SEGMENTS_PATH,
        payload: { channel_account_id: other.public_id, name: 'X', conditions: EMAIL_CONDITIONS },
      });
      const cases: [Record<string, unknown>, string][] = [
        [{ segment_id: dataOf<{ id: string }>(otherSegment).id }, 'segment_id'],
        [{ start_automation_id: foreignAutomation.public_id }, 'start_automation_id'],
        [{ start_automation_id: draftAutomation.public_id }, 'start_automation_id'],
        [
          {
            conditions: {
              op: 'and',
              items: [
                {
                  field: 'automation',
                  automation_id: foreignAutomation.public_id,
                  state: 'started',
                },
              ],
            },
          },
          'conditions',
        ],
      ];
      for (const [body, field] of cases) {
        const refused = await create({ body });
        expect(refused.statusCode, field).toBe(400);
        expect(errorOf(refused).errors?.[0]?.field).toBe(field);
      }
      const live = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        status: 'live',
        steps: completeAutomationSteps(),
      });
      const withButton = await createBroadcast({ start_automation_id: live.public_id });
      expect(withButton.start_automation_id).toBe(live.public_id);
    });

    it("answers 404 instagram_not_connected on another organization's or a revoked account", async () => {
      const revoked = await insertInstagramAccount({
        organizationId: team.organization.id,
        connectionStatus: 'revoked',
      });
      const otherTeam = await createInstagramTeam();
      const foreign = await insertInstagramAccount({ organizationId: otherTeam.organization.id });
      for (const accountPublicId of [revoked.public_id, foreign.public_id]) {
        const refused = await create({ accountPublicId });
        expect(refused.statusCode).toBe(404);
        expect(errorOf(refused).reason).toBe('instagram_not_connected');
      }
      const malformed = await create({ accountPublicId: 'nope' });
      expect(malformed.statusCode).toBe(400);
    });

    it('edits a draft — one audience clears the other — and refuses a stale save and a sent one (AC-9.4)', async () => {
      const broadcast = await createBroadcast({ conditions: EMAIL_CONDITIONS });
      const segment = await createSegment();
      const edited = await patch(broadcast.id, {
        name: 'Renamed',
        segment_id: segment.id,
        messages: [TEXT_MESSAGE],
      });
      expect(edited.statusCode).toBe(200);
      expect(dataOf<BroadcastAnswer>(edited)).toMatchObject({
        name: 'Renamed',
        segment_id: segment.id,
        conditions: null,
        messages: [TEXT_MESSAGE],
      });
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.broadcast.update',
      });
      expect(audit[0]?.metadata).toMatchObject({
        changed_fields: expect.arrayContaining(['name', 'segment_id', 'conditions', 'messages']),
      });
      const stale = await patch(broadcast.id, {
        name: 'Again',
        expected_updated_at: broadcast.updated_at,
      });
      expect(stale.statusCode).toBe(409);
      expect(errorOf(stale).reason).toBe('record_changed');
      const sent = await send(broadcast.id);
      expect(sent.statusCode).toBe(200);
      const late = await patch(broadcast.id, { name: 'Too late' });
      expect(late.statusCode).toBe(409);
      expect(errorOf(late).reason).toBe('broadcast_not_draft');
    });

    it('drafts, edits and sends with an any-automation and a username condition (feat-launch-ui-api-remainder 3-D1, 3-D2, A-5)', async () => {
      const anyAutomation = { op: 'and', items: [{ field: 'automation', state: 'ran' }] };
      const broadcast = await createBroadcast({
        messages: [TEXT_MESSAGE],
        conditions: anyAutomation,
      });
      expect(broadcast.conditions).toEqual(anyAutomation);
      const edited = await patch(broadcast.id, {
        conditions: {
          op: 'or',
          items: [
            { field: 'automation', state: 'never' },
            { field: 'username', match: 'is', value: ' @Ana ' },
          ],
        },
      });
      expect(edited.statusCode, edited.body).toBe(200);
      expect(dataOf<BroadcastAnswer>(edited).conditions).toEqual({
        op: 'or',
        items: [
          { field: 'automation', state: 'never' },
          { field: 'username', match: 'is', value: 'Ana' },
        ],
      });
      const sent = await send(broadcast.id);
      expect(sent.statusCode, sent.body).toBe(200);
      expect(dataOf<BroadcastAnswer>(sent).status).toBe('sending');
      const badMatch = await patch(broadcast.id, {
        conditions: { op: 'and', items: [{ field: 'username', match: 'starts', value: 'a' }] },
      });
      expect(badMatch.statusCode).toBe(400);
    });

    it('carries skip_in_automation — true by default, an explicit false, changed only while a draft, on every read (feat-audience BC1, AU-D12)', async () => {
      expect((await createBroadcast()).skip_in_automation).toBe(true);
      expect((await createBroadcast({ skip_in_automation: false })).skip_in_automation).toBe(false);
      const notBoolean = await create({ body: { skip_in_automation: 'yes' } });
      expect(notBoolean.statusCode).toBe(400);
      expect(errorOf(notBoolean).errors?.map((item) => item.field)).toEqual([
        'body.skip_in_automation',
      ]);

      // The setting alone is an edit, audited by its name.
      const draft = await createCompleteDraft();
      expect(draft.skip_in_automation).toBe(true);
      const turnedOff = await patch(draft.id, { skip_in_automation: false });
      expect(turnedOff.statusCode, turnedOff.body).toBe(200);
      expect(dataOf<BroadcastAnswer>(turnedOff).skip_in_automation).toBe(false);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.broadcast.update',
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]?.metadata).toMatchObject({ changed_fields: ['skip_in_automation'] });
      const refusedEdit = await patch(draft.id, { skip_in_automation: 'no' });
      expect(refusedEdit.statusCode).toBe(400);

      // On every read: the one broadcast and the list.
      const read = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(read).skip_in_automation).toBe(false);
      const list = await injectAuthenticated(app, {
        url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}`,
        token: team.ownerToken,
      });
      expect(
        dataOf<BroadcastAnswer[]>(list).find((row) => row.id === draft.id)?.skip_in_automation,
      ).toBe(false);

      // Frozen once sent: the edit answers 409 broadcast_not_draft and changes nothing.
      const sent = await send(draft.id);
      expect(sent.statusCode).toBe(200);
      expect(dataOf<BroadcastAnswer>(sent).skip_in_automation).toBe(false);
      const late = await patch(draft.id, { skip_in_automation: true });
      expect(late.statusCode).toBe(409);
      expect(errorOf(late).reason).toBe('broadcast_not_draft');
      const after = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(after).skip_in_automation).toBe(false);
    });

    it('sends now with a copy of its segment that a later segment edit never changes (AC-9.8)', async () => {
      const segment = await createSegment();
      const broadcast = await createBroadcast({ segment_id: segment.id, messages: [TEXT_MESSAGE] });
      const response = await send(broadcast.id);
      expect(response.statusCode).toBe(200);
      const sent = dataOf<BroadcastAnswer>(response);
      expect(sent).toMatchObject({
        status: 'sending',
        mode: 'now',
        segment_id: segment.id,
        conditions: EMAIL_CONDITIONS,
        scheduled_at: null,
        ends_at: null,
      });
      expect(sent.started_at).not.toBeNull();
      const changed = await injectAuthenticated(app, {
        method: 'PATCH',
        url: `${SEGMENTS_PATH}/${segment.id}`,
        token: team.ownerToken,
        payload: { conditions: { op: 'and', items: [{ field: 'details', has: 'phone' }] } },
      });
      expect(changed.statusCode).toBe(200);
      const read = await injectAuthenticated(app, {
        url: broadcastPath(broadcast.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(read).conditions).toEqual(EMAIL_CONDITIONS);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.broadcast.send',
      });
      expect(audit[0]?.metadata).toMatchObject({ broadcast_public_id: broadcast.id, mode: 'now' });
      const again = await send(broadcast.id);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).reason).toBe('transition_not_allowed');
    });

    it('schedules at a time and waits for chats for N days, and refuses a field of another mode', async () => {
      const scheduledAt = new Date(Date.now() + 2 * 24 * 3_600_000).toISOString();
      const first = await createCompleteDraft();
      const scheduled = await send(first.id, { mode: 'scheduled', scheduled_at: scheduledAt });
      expect(scheduled.statusCode).toBe(200);
      expect(dataOf<BroadcastAnswer>(scheduled)).toMatchObject({
        status: 'scheduled',
        mode: 'scheduled',
        scheduled_at: scheduledAt,
        started_at: null,
      });
      const second = await createCompleteDraft();
      const waiting = await send(second.id, { mode: 'when_chat_opens', open_wait_days: 3 });
      expect(waiting.statusCode).toBe(200);
      const waitingBroadcast = dataOf<BroadcastAnswer>(waiting);
      expect(waitingBroadcast).toMatchObject({
        status: 'waiting_for_chats',
        mode: 'when_chat_opens',
      });
      const endsIn = new Date(waitingBroadcast.ends_at as string).getTime() - Date.now();
      expect(endsIn).toBeGreaterThan(2.9 * 24 * 3_600_000);
      expect(endsIn).toBeLessThanOrEqual(3 * 24 * 3_600_000);
      const third = await createCompleteDraft();
      const refusals: [Record<string, unknown>, string][] = [
        [{ mode: 'soon' }, 'body.mode'],
        [{ mode: 'scheduled' }, 'body.scheduled_at'],
        [{ mode: 'now', open_wait_days: 2 }, 'body.open_wait_days'],
        [
          { mode: 'scheduled', scheduled_at: new Date(Date.now() - 60_000).toISOString() },
          'body.scheduled_at',
        ],
        [
          {
            mode: 'scheduled',
            scheduled_at: new Date(Date.now() + 31 * 24 * 3_600_000).toISOString(),
          },
          'body.scheduled_at',
        ],
        [{ mode: 'when_chat_opens', open_wait_days: 8 }, 'body.open_wait_days'],
      ];
      for (const [payload, field] of refusals) {
        const refused = await send(third.id, payload);
        expect(refused.statusCode, JSON.stringify(payload)).toBe(400);
        expect(errorOf(refused).errors?.[0]?.field).toBe(field);
      }
    });

    it('refuses an incomplete draft with 422 broadcast_incomplete naming messages and audience', async () => {
      const empty = await createBroadcast();
      const refused = await send(empty.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).reason).toBe('broadcast_incomplete');
      expect(errorOf(refused).errors?.map((item) => item.field)).toEqual(['messages', 'audience']);
      // Its segment deleted: the delete's step emptied the draft's audience (BC17).
      const segment = await createSegment();
      const draft = await createBroadcast({ segment_id: segment.id, messages: [TEXT_MESSAGE] });
      const deleted = await injectAuthenticated(app, {
        method: 'DELETE',
        url: `${SEGMENTS_PATH}/${segment.id}`,
        token: team.ownerToken,
      });
      expect(deleted.statusCode).toBe(204);
      const read = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(read).segment_id).toBeNull();
      const noAudience = await send(draft.id);
      expect(noAudience.statusCode).toBe(422);
      expect(errorOf(noAudience).errors?.map((item) => item.field)).toEqual(['audience']);
    });

    it('refuses the send with 422 broadcast_incomplete naming conditions when a condition names a deleted automation (B-08)', async () => {
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        status: 'live',
        steps: completeAutomationSteps(),
      });
      const draft = await createBroadcast({
        messages: [TEXT_MESSAGE],
        conditions: {
          op: 'and',
          items: [{ field: 'automation', automation_id: automation.public_id, state: 'never' }],
        },
      });
      // Deleted after the draft was saved (its runs stay, so the draft save allowed it).
      await operatorQuery`UPDATE app.automations SET deleted_at = now() WHERE id = ${automation.id}`;
      const refused = await send(draft.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).reason).toBe('broadcast_incomplete');
      expect(errorOf(refused).errors).toEqual([
        expect.objectContaining({ field: 'conditions', reason: 'automation_deleted' }),
      ]);
      const read = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(read).status).toBe('draft');
    });

    it('refuses the send with 422 broadcast_incomplete naming conditions when a condition names a deleted custom property (feat-audience AU-D30)', async () => {
      const property = await insertContactProperty({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
      });
      const draft = await createBroadcast({
        messages: [TEXT_MESSAGE],
        conditions: {
          op: 'and',
          items: [{ field: 'property', property_id: property.public_id, operator: 'is_set' }],
        },
      });
      // Deleted after the draft was saved — past RC-5's in-use refusal (a race).
      await operatorQuery`DELETE FROM app.contact_properties WHERE id = ${property.id}`;
      const refused = await send(draft.id);
      expect(refused.statusCode).toBe(422);
      expect(errorOf(refused).reason).toBe('broadcast_incomplete');
      expect(errorOf(refused).errors).toEqual([
        expect.objectContaining({ field: 'conditions', reason: 'conditions_invalid' }),
      ]);
      const read = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(read).status).toBe('draft');
    });

    it('refuses the send with 422 broadcast_incomplete naming conditions when the stored tree no longer reads (feat-audience BS4, BCC2)', async () => {
      const draft = await createCompleteDraft();
      // A field this build no longer knows (a rollback): planted past the route's own validation.
      const unreadable = JSON.stringify({ op: 'and', items: [{ field: 'zodiac', sign: 'leo' }] });
      await operatorQuery`
        UPDATE app.broadcasts SET conditions = ${unreadable}::jsonb WHERE public_id = ${draft.id}`;

      const refused = await send(draft.id);

      expect(refused.statusCode, refused.body).toBe(422);
      expect(errorOf(refused).reason).toBe('broadcast_incomplete');
      expect(errorOf(refused).errors).toEqual([
        expect.objectContaining({ field: 'conditions', reason: 'conditions_invalid' }),
      ]);
      const read = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer>(read).status).toBe('draft');
    });

    it('refuses the send on a broken account with 409; a send over the old Creator month count goes (change-flowdm-no-limits BR1)', async () => {
      const broadcast = await createCompleteDraft();
      await operatorQuery`
        INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
        VALUES (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 0, 100000),
               (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date, 1, 100000)
        ON CONFLICT DO NOTHING`;
      await operatorQuery`
        UPDATE app.channel_accounts SET connection_status = 'error' WHERE id = ${account.channel_account_id}`;
      const broken = await send(broadcast.id);
      expect(broken.statusCode).toBe(409);
      expect(errorOf(broken).reason).toBe('instagram_not_connected');
      const [row] = await operatorQuery<{ status: string }[]>`
        SELECT status FROM app.broadcasts WHERE public_id = ${broadcast.id}`;
      expect(row?.status).toBe('draft');
      await operatorQuery`
        UPDATE app.channel_accounts SET connection_status = 'connected' WHERE id = ${account.channel_account_id}`;
      const sent = await send(broadcast.id);
      expect(sent.statusCode).toBe(200);
      expect(dataOf<BroadcastAnswer>(sent).status).toBe('sending');
    });

    it('cancels a draft, scheduled, sending or waiting broadcast and refuses a done or cancelled one (AC-9.7)', async () => {
      const drafts = await Promise.all([1, 2, 3, 4].map(() => createCompleteDraft()));
      const [draft, scheduled, sending, waiting] = drafts as [
        BroadcastAnswer,
        BroadcastAnswer,
        BroadcastAnswer,
        BroadcastAnswer,
      ];
      await send(scheduled.id, {
        mode: 'scheduled',
        scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
      await send(sending.id);
      await send(waiting.id, { mode: 'when_chat_opens', open_wait_days: 1 });
      for (const broadcast of [draft, scheduled, sending, waiting]) {
        const response = await cancel(broadcast.id);
        expect(response.statusCode).toBe(200);
        expect(dataOf<BroadcastAnswer>(response)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'owner',
        });
        expect(dataOf<BroadcastAnswer>(response).cancelled_at).not.toBeNull();
      }
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.broadcast.cancel',
      });
      expect(audit).toHaveLength(4);
      const again = await cancel(draft.id);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).reason).toBe('transition_not_allowed');
      await operatorQuery`
        UPDATE app.broadcasts SET status = 'done', cancelled_at = NULL, cancel_reason = NULL
        WHERE public_id = ${sending.id}`;
      const done = await cancel(sending.id);
      expect(done.statusCode).toBe(409);
      expect(errorOf(done).reason).toBe('transition_not_allowed');
      const notEmpty = await post({ url: broadcastPath(draft.id, 'cancel'), payload: { x: 1 } });
      expect(notEmpty.statusCode).toBe(400);
    });

    /** A broadcast scheduled one hour ahead. */
    async function scheduleBroadcast(body?: Record<string, unknown>): Promise<BroadcastAnswer> {
      const draft = await createBroadcast(
        body ?? { messages: [TEXT_MESSAGE], conditions: EMAIL_CONDITIONS },
      );
      const response = await send(draft.id, inOneHour());
      expect(response.statusCode, response.body).toBe(200);
      return dataOf<BroadcastAnswer>(response);
    }

    /** Route 75's body for one hour ahead. */
    function inOneHour(): Record<string, unknown> {
      return { mode: 'scheduled', scheduled_at: new Date(Date.now() + 3_600_000).toISOString() };
    }

    /** Route 72, the broadcast as it is now. */
    async function readBroadcast(broadcastPublicId: string): Promise<BroadcastAnswer> {
      const response = await injectAuthenticated(app, {
        url: broadcastPath(broadcastPublicId),
        token: team.ownerToken,
      });
      return dataOf<BroadcastAnswer>(response);
    }

    /** Moves a broadcast to `status` as the duties leave it. */
    async function moveTo(broadcastPublicId: string, status: 'sending' | 'done'): Promise<void> {
      await operatorQuery`
        UPDATE app.broadcasts SET status = ${status}, started_at = now(),
          finished_at = CASE WHEN ${status} = 'done' THEN now() END
        WHERE public_id = ${broadcastPublicId}`;
    }

    describe('the send that replaces a scheduled broadcast (fix-broadcasts-tell-the-truth BT1, bug 16)', () => {
      it('takes the old one off the schedule in the step that schedules the copy', async () => {
        const old = await scheduleBroadcast();
        const copy = await createCompleteDraft();
        const response = await send(copy.id, { ...inOneHour(), replaces_broadcast_id: old.id });
        expect(response.statusCode, response.body).toBe(200);
        expect(dataOf<BroadcastAnswer>(response).status).toBe('scheduled');
        expect(await readBroadcast(old.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'owner',
        });
        const audit = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.broadcast.send',
        });
        expect(audit.map((row) => row.metadata)).toContainEqual(
          expect.objectContaining({
            broadcast_public_id: copy.id,
            replaced_broadcast_public_id: old.id,
          }),
        );
      });

      it('replaces one waiting for chats too', async () => {
        const old = await createCompleteDraft();
        await send(old.id, { mode: 'when_chat_opens', open_wait_days: 1 });
        const copy = await createCompleteDraft();
        const response = await send(copy.id, { mode: 'now', replaces_broadcast_id: old.id });
        expect(response.statusCode, response.body).toBe(200);
        expect((await readBroadcast(old.id)).status).toBe('cancelled');
      });

      it('keeps out the people the old one reached, also after the start (D25)', async () => {
        const old = await createCompleteDraft();
        await send(old.id, { mode: 'when_chat_opens', open_wait_days: 1 });
        const reached = await insertContact({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
        });
        await operatorQuery`
          INSERT INTO app.broadcast_recipients (organization_id, channel_account_id, broadcast_id,
            contact_id, broadcast_started_at, status, sent_at)
          SELECT organization_id, channel_account_id, id, ${reached.id}, started_at, 'sent', now()
          FROM app.broadcasts WHERE public_id = ${old.id}`;
        const copy = await createCompleteDraft();
        const response = await send(copy.id, { ...inOneHour(), replaces_broadcast_id: old.id });
        expect(response.statusCode, response.body).toBe(200);
        await operatorQuery`
          UPDATE app.broadcasts SET scheduled_at = now() - interval '1 second'
          WHERE public_id = ${copy.id}`;

        await runBroadcastStartDuty({
          context: { now: new Date(), isBudgetSpent: () => false },
          sendQueue: {
            enqueueBroadcastAudience: async () => undefined,
            enqueueBroadcastMatchedCount: async () => undefined,
          },
          runInDatabaseSlot: (callback) => callback(),
        });

        expect(await readBroadcast(copy.id)).toMatchObject({
          status: 'sending',
          numbers: { matched: 1, sent: 0, skipped: 1 },
        });
      });

      it('leaves the old one scheduled when the copy cannot be sent', async () => {
        const old = await scheduleBroadcast();
        const empty = await createBroadcast({ conditions: EMAIL_CONDITIONS });
        const response = await send(empty.id, { ...inOneHour(), replaces_broadcast_id: old.id });
        expect(response.statusCode).toBe(422);
        expect((await readBroadcast(old.id)).status).toBe('scheduled');
        expect((await readBroadcast(empty.id)).status).toBe('draft');
      });

      it('leaves the old one scheduled when the swap fails halfway', async () => {
        const old = await scheduleBroadcast();
        const copy = await createCompleteDraft();
        // After the old one is cancelled and the copy marked sent, in the same unit.
        const failing = vi
          .spyOn(BroadcastRecipientRepository.prototype, 'insertAlreadyReceived')
          .mockRejectedValueOnce(new Error('the connection dropped'));
        const response = await send(copy.id, { ...inOneHour(), replaces_broadcast_id: old.id });
        expect(failing).toHaveBeenCalledTimes(1);
        failing.mockRestore();
        expect(response.statusCode).toBe(500);
        expect((await readBroadcast(old.id)).status).toBe('scheduled');
        expect((await readBroadcast(copy.id)).status).toBe('draft');
      });

      it.each(['sending', 'done'] as const)(
        'refuses to replace a %s one with broadcast_already_started; both stay as they are (bug 17)',
        async (status) => {
          const old = await scheduleBroadcast();
          await moveTo(old.id, status);
          const copy = await createCompleteDraft();
          const response = await send(copy.id, { ...inOneHour(), replaces_broadcast_id: old.id });
          expect(response.statusCode).toBe(409);
          expect(errorOf(response).reason).toBe('broadcast_already_started');
          expect((await readBroadcast(old.id)).status).toBe(status);
          expect((await readBroadcast(copy.id)).status).toBe('draft');
        },
      );

      it('refuses a cancelled one, itself, an unknown one and one of another account or organization', async () => {
        const copy = await createCompleteDraft();
        const cancelled = await scheduleBroadcast();
        await cancel(cancelled.id);
        const elsewhere = await insertInstagramAccount({ organizationId: team.organization.id });
        const other = dataOf<BroadcastAnswer>(
          await create({
            accountPublicId: elsewhere.public_id,
            body: { messages: [TEXT_MESSAGE], conditions: EMAIL_CONDITIONS },
          }),
        );
        await send(other.id, inOneHour());
        const otherTeam = await createInstagramTeam();
        const otherAccount = await insertInstagramAccount({
          organizationId: otherTeam.organization.id,
        });
        await usePlan({
          features: CREATOR_PLAN_FEATURES,
          organizationId: otherTeam.organization.id,
        });
        const foreign = dataOf<BroadcastAnswer>(
          await create({
            token: otherTeam.ownerToken,
            accountPublicId: otherAccount.public_id,
            body: { messages: [TEXT_MESSAGE], conditions: EMAIL_CONDITIONS },
          }),
        );
        const reasonFor = async (replaced: string): Promise<[number, string | undefined]> => {
          const response = await send(copy.id, { mode: 'now', replaces_broadcast_id: replaced });
          return [response.statusCode, errorOf(response).reason];
        };
        expect(await reasonFor(cancelled.id)).toEqual([409, 'transition_not_allowed']);
        expect(await reasonFor(copy.id)).toEqual([409, 'transition_not_allowed']);
        expect(await reasonFor(generatePublicId('broadcast'))).toEqual([
          404,
          'broadcast_not_found',
        ]);
        expect(await reasonFor(other.id)).toEqual([404, 'broadcast_not_found']);
        expect(await reasonFor(foreign.id)).toEqual([404, 'broadcast_not_found']);
        expect((await reasonFor('not-an-id'))[0]).toBe(400);
        expect((await readBroadcast(copy.id)).status).toBe('draft');
        expect((await readBroadcast(other.id)).status).toBe('scheduled');
      });
    });

    it('names no segment once it is deleted and keeps its copy of the people (BT2, bug 16)', async () => {
      const segment = await createSegment();
      const broadcast = await scheduleBroadcast({
        segment_id: segment.id,
        messages: [TEXT_MESSAGE],
      });
      expect(broadcast.segment_id).toBe(segment.id);
      const deleted = await injectAuthenticated(app, {
        method: 'DELETE',
        url: `${SEGMENTS_PATH}/${segment.id}`,
        token: team.ownerToken,
      });
      expect(deleted.statusCode).toBe(204);
      const kept = await readBroadcast(broadcast.id);
      expect(kept).toMatchObject({
        status: 'scheduled',
        segment_id: null,
        conditions: EMAIL_CONDITIONS,
      });

      // The whole edit: a copy of what was read takes its place, to the same people.
      const copy = await createBroadcast({
        messages: [TEXT_MESSAGE],
        conditions: kept.conditions,
      });
      const response = await send(copy.id, {
        ...inOneHour(),
        replaces_broadcast_id: broadcast.id,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf<BroadcastAnswer>(response)).toMatchObject({
        status: 'scheduled',
        conditions: EMAIL_CONDITIONS,
      });
      expect((await readBroadcast(broadcast.id)).status).toBe('cancelled');
    });

    describe("Instagram's stop of the account's broadcasts (fix-broadcasts-tell-the-truth BT5, bug 26)", () => {
      const STOP_END = new Date(Date.now() + 1_800_000);

      /** The account's four lanes, the broadcast one stopped. */
      async function stopBroadcasts(reason: string, until: Date | null): Promise<void> {
        await insertLanes({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
        });
        await operatorQuery`
          UPDATE app.instagram_send_lanes
          SET state = 'stopped', stop_reason = ${reason}, stop_until = ${until}
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'broadcast'`;
      }

      it('is told on a sending and a waiting one, in the list and alone, and on no other', async () => {
        const sending = await createCompleteDraft();
        await send(sending.id);
        const waiting = await createCompleteDraft();
        await send(waiting.id, { mode: 'when_chat_opens', open_wait_days: 1 });
        const scheduled = await scheduleBroadcast();
        await stopBroadcasts('too_fast', STOP_END);
        const stop = { reason: 'too_fast', stop_until: STOP_END.toISOString() };
        expect((await readBroadcast(sending.id)).sending_stop).toEqual(stop);
        const list = await injectAuthenticated(app, {
          url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}`,
          token: team.ownerToken,
        });
        const stops = Object.fromEntries(
          dataOf<BroadcastAnswer[]>(list).map((row) => [row.id, row.sending_stop]),
        );
        expect(stops).toEqual({
          [sending.id]: stop,
          [waiting.id]: stop,
          [scheduled.id]: null,
        });
      });

      it('has no end when the owner must reconnect, and is null while sending runs', async () => {
        const broadcast = await createCompleteDraft();
        await send(broadcast.id);
        expect((await readBroadcast(broadcast.id)).sending_stop).toBeNull();
        await stopBroadcasts('login_expired', null);
        expect((await readBroadcast(broadcast.id)).sending_stop).toEqual({
          reason: 'login_expired',
          stop_until: null,
        });
      });
    });

    describe('the cancel of an edit (fix-broadcasts-tell-the-truth BT3, bug 17)', () => {
      /** Route 76 with `only_if_not_started`. */
      const cancelIfNotStarted = (broadcastPublicId: string): Promise<InjectHttpResult> =>
        post({
          url: broadcastPath(broadcastPublicId, 'cancel'),
          payload: { only_if_not_started: true },
        });

      it.each(['sending', 'done'] as const)(
        'leaves a %s broadcast as it is: 409 broadcast_already_started',
        async (status) => {
          const broadcast = await scheduleBroadcast();
          await moveTo(broadcast.id, status);
          const response = await cancelIfNotStarted(broadcast.id);
          expect(response.statusCode).toBe(409);
          expect(errorOf(response).reason).toBe('broadcast_already_started');
          expect((await readBroadcast(broadcast.id)).status).toBe(status);
        },
      );

      it('cancels a scheduled one and one waiting for chats', async () => {
        const scheduled = await scheduleBroadcast();
        const waiting = await createCompleteDraft();
        await send(waiting.id, { mode: 'when_chat_opens', open_wait_days: 1 });
        for (const broadcast of [scheduled, waiting]) {
          expect((await cancelIfNotStarted(broadcast.id)).statusCode).toBe(200);
          expect((await readBroadcast(broadcast.id)).status).toBe('cancelled');
        }
      });
    });

    it('refuses deleting a scheduled, sending or waiting broadcast with broadcast_active and hides a draft, done or cancelled one (AC-9.8)', async () => {
      const [scheduled, sending, waiting] = (await Promise.all(
        [1, 2, 3].map(() => createCompleteDraft()),
      )) as [BroadcastAnswer, BroadcastAnswer, BroadcastAnswer];
      await send(scheduled.id, {
        mode: 'scheduled',
        scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
      await send(sending.id);
      await send(waiting.id, { mode: 'when_chat_opens', open_wait_days: 1 });
      for (const [broadcast, status] of [
        [scheduled, 'scheduled'],
        [sending, 'sending'],
        [waiting, 'waiting_for_chats'],
      ] as const) {
        const refused = await remove(broadcast.id);
        expect(refused.statusCode, status).toBe(409);
        expect(errorOf(refused).reason).toBe('broadcast_active');
        const read = await injectAuthenticated(app, {
          url: broadcastPath(broadcast.id),
          token: team.ownerToken,
        });
        expect(read.statusCode).toBe(200);
        expect(dataOf<BroadcastAnswer>(read).status).toBe(status);
      }
      const draft = await createBroadcast();
      const cancelled = await createBroadcast();
      await cancel(cancelled.id);
      const done = await createCompleteDraft();
      await send(done.id);
      await operatorQuery`
        UPDATE app.broadcasts SET status = 'done' WHERE public_id = ${done.id}`;
      for (const broadcast of [draft, done, cancelled]) {
        expect((await remove(broadcast.id)).statusCode).toBe(204);
        const read = await injectAuthenticated(app, {
          url: broadcastPath(broadcast.id),
          token: team.ownerToken,
        });
        expect(read.statusCode).toBe(404);
        expect(errorOf(read).reason).toBe('broadcast_not_found');
        expect((await remove(broadcast.id)).statusCode).toBe(404);
      }
      const hidden = await operatorQuery<Array<{ public_id: string; deleted_at: Date | null }>>`
        SELECT public_id, deleted_at FROM app.broadcasts
        WHERE public_id IN (${draft.id}, ${done.id}, ${cancelled.id})`;
      expect(hidden).toHaveLength(3);
      for (const row of hidden) expect(row.deleted_at).not.toBeNull();
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.broadcast.delete',
      });
      expect(audit).toHaveLength(3);
    });

    it('lists name, mode, status and the numbers, filters, sorts and pages with a cursor (AC-9.9)', async () => {
      const first = await createBroadcast({ name: 'Alpha' });
      const second = await createCompleteDraft();
      await send(second.id);
      const third = await createBroadcast({ name: 'Charlie' });
      await operatorQuery`
        UPDATE app.broadcasts SET sent = 12, skipped = 2, replies = 5, taps = 3
        WHERE public_id = ${second.id}`;
      const deleted = await createBroadcast({ name: 'Gone' });
      await remove(deleted.id);
      const page = await injectAuthenticated(app, {
        url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}&limit=2`,
        token: team.ownerToken,
      });
      expect(page.statusCode).toBe(200);
      const body = page.json() as {
        data: BroadcastAnswer[];
        meta: { pagination: { next: string | null; has_more: boolean; estimated_total?: number } };
      };
      expect(body.data.map((row) => row.id)).toEqual([third.id, second.id]);
      expect(body.meta.pagination).toMatchObject({ has_more: true, estimated_total: 3 });
      expect(body.data[1]).toMatchObject({
        name: 'Drop',
        mode: 'now',
        status: 'sending',
        numbers: { sent: 12, skipped: 2, replies: 5, taps: 3 },
      });
      const next = await injectAuthenticated(app, {
        url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}&limit=2&after=${body.meta.pagination.next}`,
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer[]>(next).map((row) => row.id)).toEqual([first.id]);
      const byStatus = await injectAuthenticated(app, {
        url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}&status=draft&sort=name`,
        token: team.ownerToken,
      });
      expect(dataOf<BroadcastAnswer[]>(byStatus).map((row) => row.name)).toEqual([
        'Alpha',
        'Charlie',
      ]);
      const unknown = await injectAuthenticated(app, {
        // Another last character than the real one's, so the id is never the account's own.
        url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id.replace(/.$/, (last) => (last === 'z' ? 'y' : 'z'))}`,
        token: team.ownerToken,
      });
      expect(unknown.statusCode).toBe(200);
      expect(dataOf<BroadcastAnswer[]>(unknown)).toEqual([]);
      const missing = await injectAuthenticated(app, {
        url: BROADCASTS_PATH,
        token: team.ownerToken,
      });
      expect(missing.statusCode).toBe(400);
    });

    describe('the copy as a draft (feat-launch-ui-api-gaps 11-R1, 11.A, A-5)', () => {
      const ZERO_NUMBERS = { matched: 0, sent: 0, skipped: 0, failed: 0, replies: 0, taps: 0 };

      /** A live automation of the team's account — a broadcast button may start it. */
      function insertLiveAutomation() {
        return insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
          status: 'live',
          steps: completeAutomationSteps(),
        });
      }

      it('copies a sent broadcast as a draft: no schedule, zero numbers, same account, audience, messages and skip_in_automation, named "<name> (copy)" (A-5)', async () => {
        const segment = await createSegment();
        const automation = await insertLiveAutomation();
        const source = await createBroadcast({
          name: 'Spring drop',
          segment_id: segment.id,
          messages: [TEXT_MESSAGE],
          start_automation_id: automation.public_id,
          skip_in_automation: false,
        });
        const scheduled = await send(source.id, {
          mode: 'scheduled',
          scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
        });
        expect(scheduled.statusCode, scheduled.body).toBe(200);
        // It went out and finished, with its numbers.
        await operatorQuery`
          UPDATE app.broadcasts
          SET status = 'done', started_at = now(), finished_at = now(),
              matched = 20, sent = 12, skipped = 2, failed = 1, replies = 5, taps = 3
          WHERE public_id = ${source.id}`;

        const response = await duplicate(source.id);

        expect(response.statusCode, response.body).toBe(200);
        const copy = dataOf<BroadcastAnswer>(response);
        expect(copy.id).toMatch(/^brc_[a-z0-9]{21}$/);
        expect(copy.id).not.toBe(source.id);
        expect(copy).toMatchObject({
          channel_account_id: account.public_id,
          name: 'Spring drop (copy)',
          status: 'draft',
          mode: 'now',
          segment_id: segment.id,
          conditions: null,
          messages: [TEXT_MESSAGE],
          start_automation_id: automation.public_id,
          skip_in_automation: false,
          scheduled_at: null,
          ends_at: null,
          started_at: null,
          finished_at: null,
          cancelled_at: null,
          cancel_reason: null,
          numbers: ZERO_NUMBERS,
          created_by_user_id: team.owner.public_id,
        });
        // The answer is the broadcast as route 72 reads it.
        const read = await injectAuthenticated(app, {
          url: broadcastPath(copy.id),
          token: team.ownerToken,
        });
        expect(dataOf<BroadcastAnswer>(read)).toEqual(copy);
        // The source is left as it was.
        const sourceRead = await injectAuthenticated(app, {
          url: broadcastPath(source.id),
          token: team.ownerToken,
        });
        expect(dataOf<BroadcastAnswer>(sourceRead)).toMatchObject({
          status: 'done',
          name: 'Spring drop',
          numbers: { matched: 20, sent: 12, skipped: 2, failed: 1, replies: 5, taps: 3 },
        });
        const audit = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.broadcast.duplicate',
        });
        expect(audit).toHaveLength(1);
        expect(audit[0]?.severity).toBe('INFO');
        expect(audit[0]?.metadata).toMatchObject({
          broadcast_public_id: copy.id,
          source_broadcast_public_id: source.id,
          channel_account_public_id: account.public_id,
        });
        // A fresh draft: the send checks it again and sends it.
        const sent = await send(copy.id);
        expect(sent.statusCode, sent.body).toBe(200);
        expect(dataOf<BroadcastAnswer>(sent).status).toBe('sending');
      });

      it("takes the sent broadcast's frozen conditions once its segment is deleted, drops a button automation that is gone, and keeps a given name trimmed (11.A-Q1, 11.A-Q2)", async () => {
        const segment = await createSegment();
        const automation = await insertLiveAutomation();
        const source = await createBroadcast({
          segment_id: segment.id,
          messages: [TEXT_MESSAGE],
          start_automation_id: automation.public_id,
        });
        expect((await send(source.id)).statusCode).toBe(200);
        const deleted = await injectAuthenticated(app, {
          method: 'DELETE',
          url: `${SEGMENTS_PATH}/${segment.id}`,
          token: team.ownerToken,
        });
        expect(deleted.statusCode).toBe(204);
        await operatorQuery`UPDATE app.automations SET deleted_at = now() WHERE id = ${automation.id}`;

        const response = await duplicate(source.id, { payload: { name: '  Spring resend  ' } });

        expect(response.statusCode, response.body).toBe(200);
        expect(dataOf<BroadcastAnswer>(response)).toMatchObject({
          name: 'Spring resend',
          status: 'draft',
          segment_id: null,
          conditions: EMAIL_CONDITIONS,
          start_automation_id: null,
          skip_in_automation: true,
          messages: [TEXT_MESSAGE],
        });
      });

      it("copies a draft's one-off conditions and a cancelled broadcast — any status (11.A-D1)", async () => {
        const draft = await createBroadcast({ name: 'Draft', conditions: EMAIL_CONDITIONS });
        const draftCopy = await duplicate(draft.id, { payload: {} });
        expect(draftCopy.statusCode, draftCopy.body).toBe(200);
        expect(dataOf<BroadcastAnswer>(draftCopy)).toMatchObject({
          name: 'Draft (copy)',
          segment_id: null,
          conditions: EMAIL_CONDITIONS,
          messages: [],
        });
        const cancelled = await createCompleteDraft();
        expect((await cancel(cancelled.id)).statusCode).toBe(200);
        const cancelledCopy = await duplicate(cancelled.id);
        expect(cancelledCopy.statusCode, cancelledCopy.body).toBe(200);
        expect(dataOf<BroadcastAnswer>(cancelledCopy)).toMatchObject({
          name: 'Drop (copy)',
          status: 'draft',
          cancelled_at: null,
          cancel_reason: null,
          conditions: EMAIL_CONDITIONS,
          messages: [TEXT_MESSAGE],
        });
      });

      it('cuts a 255-character name so "<name> (copy)" fits 255, and refuses an empty or too long name or another field with 400 (11.A-D4, 11.A-E1)', async () => {
        const source = await createBroadcast({ name: 'n'.repeat(255) });
        const copy = await duplicate(source.id);
        expect(copy.statusCode, copy.body).toBe(200);
        const name = dataOf<BroadcastAnswer>(copy).name;
        expect(name).toHaveLength(255);
        expect(name).toBe(`${'n'.repeat(248)} (copy)`);
        for (const [payload, field] of [
          [{ name: '   ' }, 'body.name'],
          [{ name: 'n'.repeat(256) }, 'body.name'],
        ] as const) {
          const refused = await duplicate(source.id, { payload });
          expect(refused.statusCode, JSON.stringify(payload)).toBe(400);
          expect(errorOf(refused).errors?.[0]?.field).toBe(field);
        }
        const unknown = await duplicate(source.id, { payload: { status: 'draft' } });
        expect(unknown.statusCode).toBe(400);
      });

      it('answers 404 broadcast_not_found for a deleted broadcast and 404 instagram_not_connected once its account is revoked (11.A-E2, 11.A-E3)', async () => {
        const removed = await createBroadcast();
        expect((await remove(removed.id)).statusCode).toBe(204);
        const gone = await duplicate(removed.id);
        expect(gone.statusCode).toBe(404);
        expect(errorOf(gone).reason).toBe('broadcast_not_found');

        const source = await createCompleteDraft();
        await operatorQuery`
          UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
          WHERE id = ${account.channel_account_id}`;
        const revoked = await duplicate(source.id);
        expect(revoked.statusCode).toBe(404);
        expect(errorOf(revoked).reason).toBe('instagram_not_connected');
        const [row] = await operatorQuery<{ count: number }[]>`
          SELECT count(*)::int AS count FROM app.broadcasts
          WHERE organization_id = ${team.organization.id} AND deleted_at IS NULL`;
        expect(row?.count).toBe(1);
      });
    });

    it('needs X-Idempotency-Key on draft, copy, send and cancel', async () => {
      const broadcast = await createCompleteDraft();
      for (const [url, payload] of [
        [BROADCASTS_PATH, { channel_account_id: account.public_id, name: 'x' }],
        [broadcastPath(broadcast.id, 'duplicate'), {}],
        [broadcastPath(broadcast.id, 'send'), { mode: 'now' }],
        [broadcastPath(broadcast.id, 'cancel'), {}],
      ] as const) {
        const refused = await post({ url, payload, idempotencyKey: null });
        expect(refused.statusCode).toBe(422);
      }
    });

    it('lets a Viewer list and read, and refuses every change with missing_permission', async () => {
      const broadcast = await createCompleteDraft();
      for (const url of [
        `${BROADCASTS_PATH}?channel_account_id=${account.public_id}`,
        broadcastPath(broadcast.id),
      ]) {
        const read = await injectAuthenticated(app, { url, token: team.viewerToken });
        expect(read.statusCode).toBe(200);
      }
      const refusals = [
        await create({ token: team.viewerToken }),
        await duplicate(broadcast.id, { token: team.viewerToken }),
        await patch(broadcast.id, { name: 'No' }, team.viewerToken),
        await remove(broadcast.id, team.viewerToken),
        await post({
          url: broadcastPath(broadcast.id, 'send'),
          payload: { mode: 'now' },
          token: team.viewerToken,
        }),
        await post({
          url: broadcastPath(broadcast.id, 'cancel'),
          payload: {},
          token: team.viewerToken,
        }),
      ];
      for (const refused of refusals) {
        expect(refused.statusCode).toBe(403);
        expect(errorOf(refused).reason).toBe('missing_permission');
      }
    });

    it("answers 404 broadcast_not_found for another organization's broadcast and leaves it unchanged (K1)", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      await usePlan({ features: CREATOR_PLAN_FEATURES, organizationId: otherTeam.organization.id });
      const foreign = dataOf<BroadcastAnswer>(
        await create({
          token: otherTeam.ownerToken,
          accountPublicId: otherAccount.public_id,
          body: { messages: [TEXT_MESSAGE], conditions: EMAIL_CONDITIONS },
        }),
      );
      const attempts = [
        await injectAuthenticated(app, { url: broadcastPath(foreign.id), token: team.ownerToken }),
        await patch(foreign.id, { name: 'Taken' }),
        await remove(foreign.id),
        await send(foreign.id),
        await cancel(foreign.id),
        await duplicate(foreign.id),
      ];
      for (const attempt of attempts) {
        expect(attempt.statusCode).toBe(404);
        expect(errorOf(attempt).reason).toBe('broadcast_not_found');
      }
      const [row] = await operatorQuery<
        { name: string; status: string; deleted_at: Date | null }[]
      >`SELECT name, status, deleted_at FROM app.broadcasts WHERE public_id = ${foreign.id}`;
      expect(row).toEqual({ name: 'Drop', status: 'draft', deleted_at: null });
      // The copy made nothing, in either organization (11-R1).
      for (const [organizationId, expected] of [
        [team.organization.id, 0],
        [otherTeam.organization.id, 1],
      ] as const) {
        const [counted] = await operatorQuery<{ count: number }[]>`
          SELECT count(*)::int AS count FROM app.broadcasts WHERE organization_id = ${organizationId}`;
        expect(counted?.count).toBe(expected);
      }
    });
  });

  describe('on Free (change-plan-gates P13, PL4; supersedes BC3, P76)', () => {
    /** Moves the team from its Creator plan to a Free plan (the catalog's Free features). */
    async function moveToFree(creatorPlanId: number): Promise<void> {
      const freePlan = await createTestPlan({
        features: FREE_PLAN_FEATURES,
        priceMonthly: '0.00',
        priceYearly: '0.00',
      });
      await operatorQuery`
        UPDATE billing.subscriptions SET plan_id = ${freePlan.id}
        WHERE organization_id = ${team.organization.id} AND plan_id = ${creatorPlanId}`;
    }

    it('drafts and sends on Free — its broadcasts switch is on (P13)', async () => {
      const creatorPlanId = await usePlan({ features: CREATOR_PLAN_FEATURES });
      await moveToFree(creatorPlanId);
      expect(FREE_PLAN_FEATURES.feature_switches.broadcasts).toBe(true);
      const draft = await createCompleteDraft();
      const sent = await send(draft.id);
      expect(sent.statusCode, sent.body).toBe(200);
    });

    it('with an override turning broadcasts off, refuses draft, copy and send with 403 plan_lacks_feature and leaves list, read, edit, cancel and delete open (AC-9.1, P19; the copy as create, 11.A-D1)', async () => {
      const creatorPlanId = await usePlan({ features: CREATOR_PLAN_FEATURES });
      const draft = await createCompleteDraft();
      const other = await createBroadcast();
      await moveToFree(creatorPlanId);
      // The override is read before the plan (P19): it turns Free's broadcasts switch off.
      await getOperatorDatabase()
        .insert(organization_entitlement_overrides)
        .values({
          public_id: generatePublicId('organizationEntitlementOverride'),
          organization_id: team.organization.id,
          key: 'broadcasts',
          value: false,
          expires_at: null,
          reason: 'Broadcasts held',
        });
      for (const refused of [await create(), await duplicate(draft.id), await send(draft.id)]) {
        expect(refused.statusCode).toBe(403);
        expect(errorOf(refused).reason).toBe('plan_lacks_feature');
        expect(errorOf(refused)).toMatchObject({ feature: 'broadcasts', upgrade_required: true });
        // change-plan-gates AP2: the feature check's plan refusal comes from the entitlement
        // module's builder — the body as before, every field, its value and its order.
        expect(errorOf(refused)).toEqual({
          type: 'request_error',
          code: 'forbidden',
          reason: 'plan_lacks_feature',
          detail: 'Your plan does not include this feature. Upgrade your plan to use it.',
          feature: 'broadcasts',
          upgrade_required: true,
          documentation_url: expect.stringMatching(/\/errors\/forbidden$/),
        });
        expect(Object.keys(errorOf(refused))).toEqual([
          'type',
          'code',
          'reason',
          'detail',
          'feature',
          'upgrade_required',
          'documentation_url',
        ]);
      }
      const list = await injectAuthenticated(app, {
        url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}`,
        token: team.ownerToken,
      });
      expect(list.statusCode).toBe(200);
      const read = await injectAuthenticated(app, {
        url: broadcastPath(draft.id),
        token: team.ownerToken,
      });
      expect(read.statusCode).toBe(200);
      expect((await patch(draft.id, { name: 'Kept' })).statusCode).toBe(200);
      expect((await cancel(other.id)).statusCode).toBe(200);
      expect((await remove(draft.id)).statusCode).toBe(204);
    });
  });

  describe('a read-only plan', () => {
    const enforced = env.LAPSED_PLAN_READ_ONLY_ENABLED;

    afterEach(() => {
      env.LAPSED_PLAN_READ_ONLY_ENABLED = enforced;
    });

    it('refuses the send with 403 organization_read_only', async () => {
      await usePlan({ features: CREATOR_PLAN_FEATURES });
      const draft = await createCompleteDraft();
      // The Creator plan lapses: only the ended paid plan is left.
      await operatorQuery`DELETE FROM billing.subscriptions WHERE organization_id = ${team.organization.id}`;
      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;
      const refused = await send(draft.id);
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).reason).toBe('organization_read_only');
      expect(errorOf(refused)).toMatchObject({ upgrade_required: true });
      expect(typeof (errorOf(refused) as { grace_ends_at?: unknown }).grace_ends_at).toBe('string');
    });

    it('checks the plan first, then the permission, then the idempotency key (change-plan-gates R2, P4)', async () => {
      await usePlan({ features: CREATOR_PLAN_FEATURES });
      const draft = await createCompleteDraft();
      const sendPath = broadcastPath(draft.id, 'send');

      // Writable: the permission is checked before the key, so a viewer without a key gets the
      // permission 403, not the 422 for a missing key.
      const viewerWithoutKey = await post({
        url: sendPath,
        payload: { mode: 'now' },
        token: team.viewerToken,
        idempotencyKey: null,
      });
      expect(viewerWithoutKey.statusCode).toBe(403);
      expect(errorOf(viewerWithoutKey).reason).not.toBe('organization_read_only');

      await operatorQuery`DELETE FROM billing.subscriptions WHERE organization_id = ${team.organization.id}`;
      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;

      // Read-only: the plan is checked before the permission …
      const viewer = await post({
        url: sendPath,
        payload: { mode: 'now' },
        token: team.viewerToken,
      });
      expect(viewer.statusCode).toBe(403);
      expect(errorOf(viewer).reason).toBe('organization_read_only');
      // … and before the key: no key still answers the plan's 403, not the 422.
      const ownerWithoutKey = await post({
        url: sendPath,
        payload: { mode: 'now' },
        idempotencyKey: null,
      });
      expect(ownerWithoutKey.statusCode).toBe(403);
      expect(errorOf(ownerWithoutKey).reason).toBe('organization_read_only');
    });
  });

  it('is team-only: a personal organization reads 404 team_organization_required and writes 422', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.AUTOMATION_READ, APP_PERMISSIONS.AUTOMATION_CREATE],
    });
    const read = await injectAuthenticated(app, {
      url: `${BROADCASTS_PATH}?channel_account_id=${account.public_id}`,
      token: personal.token,
    });
    expect(read.statusCode).toBe(404);
    expect(errorOf(read).reason).toBe('team_organization_required');
    const write = await create({ token: personal.token });
    expect(write.statusCode).toBe(422);
    const copy = await post({
      url: broadcastPath(generatePublicId('broadcast'), 'duplicate'),
      payload: {},
      token: personal.token,
    });
    expect(copy.statusCode).toBe(422);
  });
});
