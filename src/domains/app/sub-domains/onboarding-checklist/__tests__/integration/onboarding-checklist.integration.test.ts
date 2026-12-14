import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertInstagramConversation,
  insertInstagramConversationMessage,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';

const CHECKLIST_PATH = testApiPath('/app/onboarding/checklist');

/** Route 13's `data` (§ 6.6). */
interface ChecklistAnswer {
  account_connected: boolean;
  first_automation_live: boolean;
  first_inbox_reply: boolean;
  first_broadcast_sent: boolean;
}

/** An account of the organization in any status, and its channel account's id. */
type AccountFixture = Awaited<ReturnType<typeof insertInstagramAccount>>;

/** Inserts one broadcast of the account in `status` through the operator. */
async function insertBroadcastWithStatus({
  organizationId,
  channelAccountId,
  status,
}: {
  organizationId: number;
  channelAccountId: number;
  status: 'draft' | 'scheduled' | 'sending' | 'waiting_for_chats' | 'done' | 'cancelled';
}): Promise<void> {
  const isDraft = status === 'draft';
  await getOperatorDatabase()
    .insert(broadcasts)
    .values({
      public_id: generatePublicId('broadcast'),
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      name: `Broadcast ${status}`,
      status,
      mode: status === 'scheduled' ? 'scheduled' : 'now',
      ...(status === 'scheduled' ? { scheduled_at: new Date(Date.now() + 3_600_000) } : {}),
      ...(status === 'cancelled' ? { cancelled_at: new Date(), cancel_reason: 'owner' } : {}),
      ...(isDraft
        ? {}
        : {
            conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
            messages: [{ kind: 'text', wait_minutes: 0, text: 'Hello' }],
          }),
      ...(status === 'sending' || status === 'waiting_for_chats' || status === 'done'
        ? { started_at: new Date() }
        : {}),
      ...(status === 'done' ? { finished_at: new Date() } : {}),
    });
}

/** Inserts one conversation message of the account from `senderType`. */
async function insertMessageFrom({
  organizationId,
  account,
  senderType,
}: {
  organizationId: number;
  account: AccountFixture;
  senderType: 'contact' | 'automation' | 'team_member';
}): Promise<void> {
  const contact = await insertContact({ organizationId, instagramAccountId: account.id });
  const conversation = await insertInstagramConversation({
    organizationId,
    channelAccountId: account.channel_account_id,
    contactId: contact.id,
  });
  await insertInstagramConversationMessage({
    conversation,
    sentAt: new Date(),
    overrides:
      senderType === 'team_member'
        ? { sender_type: 'team_member', send_status: 'sent' }
        : { sender_type: senderType },
  });
}

/**
 * Route 13 — `GET /app/onboarding/checklist` (feat-launch-ui-api-remainder routes-final § 6, D16,
 * A-7) over HTTP: each of the four booleans false, then true once its first step exists; the rows
 * that do not count; another organization's rows never count; the gate (`automation:read`) and the
 * team-only read.
 */
describe('GET /app/onboarding/checklist — the four first steps (D16, A-7)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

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
  });

  async function checklist(token = team.viewerToken): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { method: 'GET', url: CHECKLIST_PATH, token });
  }

  async function dataOf(token?: string): Promise<ChecklistAnswer> {
    const response = await checklist(token);
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: ChecklistAnswer }).data;
  }

  function reasonOf(response: InjectHttpResult): string | undefined {
    return (response.json() as { error?: { reason?: string } }).error?.reason;
  }

  it('answers all four false for a new organization, with exactly the four keys', async () => {
    expect(await dataOf()).toStrictEqual({
      account_connected: false,
      first_automation_live: false,
      first_inbox_reply: false,
      first_broadcast_sent: false,
    });
  });

  it('turns account_connected true only for a connected account — a revoked one does not count', async () => {
    await insertInstagramAccount({
      organizationId: team.organization.id,
      connectionStatus: 'revoked',
    });
    expect((await dataOf()).account_connected).toBe(false);
    await insertInstagramAccount({ organizationId: team.organization.id });
    expect((await dataOf()).account_connected).toBe(true);
  });

  it('turns first_automation_live true once an automation has gone live — a draft does not, a deleted one still does', async () => {
    const account = await insertInstagramAccount({
      organizationId: team.organization.id,
      connectionStatus: 'revoked',
    });
    await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
    });
    expect((await dataOf()).first_automation_live).toBe(false);
    await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      deleted_at: new Date(),
    });
    expect((await dataOf()).first_automation_live).toBe(true);
  });

  it('turns first_inbox_reply true once a team member replied — her messages and automation DMs do not count', async () => {
    const account = await insertInstagramAccount({ organizationId: team.organization.id });
    await insertMessageFrom({
      organizationId: team.organization.id,
      account,
      senderType: 'contact',
    });
    await insertMessageFrom({
      organizationId: team.organization.id,
      account,
      senderType: 'automation',
    });
    expect((await dataOf()).first_inbox_reply).toBe(false);
    await insertMessageFrom({
      organizationId: team.organization.id,
      account,
      senderType: 'team_member',
    });
    expect((await dataOf()).first_inbox_reply).toBe(true);
  });

  it('turns first_broadcast_sent true once a broadcast reached sending — draft, scheduled and cancelled do not count', async () => {
    const account = await insertInstagramAccount({ organizationId: team.organization.id });
    for (const status of ['draft', 'scheduled', 'cancelled'] as const) {
      await insertBroadcastWithStatus({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status,
      });
    }
    expect((await dataOf()).first_broadcast_sent).toBe(false);
    await insertBroadcastWithStatus({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      status: 'done',
    });
    expect((await dataOf()).first_broadcast_sent).toBe(true);
  });

  it("never counts another organization's rows", async () => {
    const other = await createInstagramTeam();
    const account = await insertInstagramAccount({ organizationId: other.organization.id });
    await insertAutomation({
      organizationId: other.organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    await insertMessageFrom({
      organizationId: other.organization.id,
      account,
      senderType: 'team_member',
    });
    await insertBroadcastWithStatus({
      organizationId: other.organization.id,
      channelAccountId: account.channel_account_id,
      status: 'sending',
    });
    expect(await dataOf()).toStrictEqual({
      account_connected: false,
      first_automation_live: false,
      first_inbox_reply: false,
      first_broadcast_sent: false,
    });
    expect(await dataOf(other.viewerToken)).toStrictEqual({
      account_connected: true,
      first_automation_live: true,
      first_inbox_reply: true,
      first_broadcast_sent: true,
    });
  });

  it('answers 403 without automation:read and 404 team_organization_required on a personal organization', async () => {
    const withoutRead = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.CONTACT_READ],
    });
    expect((await checklist(withoutRead.token)).statusCode).toBe(403);
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.AUTOMATION_READ],
    });
    const read = await checklist(personal.token);
    expect(read.statusCode).toBe(404);
    expect(reasonOf(read)).toBe('team_organization_required');
  });
});
