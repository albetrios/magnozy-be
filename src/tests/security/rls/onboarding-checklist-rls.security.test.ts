import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { OnboardingChecklistRepository } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.repository.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  executeAsMagnozyBeAppTenant,
  grantMagnozyBeAppRoleForTests,
} from '@/tests/helpers/rls-matrix.helper.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertInstagramConversation,
  insertInstagramConversationMessage,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';

/**
 * The onboarding checklist's read model (feat-launch-ui-api-remainder § 6, R8, A-7) under FORCE RLS
 * as the RLS-subject `magnozy_be_app` role: the statement reads four other sub-domains' tables, and
 * even when it names another organization's id, that organization's connected account, live
 * automation and team reply stay invisible — only the active organization's rows ever count. The
 * local and CI superuser is RLS-exempt, so only this role proves it.
 */
describe('Security: the onboarding checklist reads only the active organization (magnozy_be_app)', () => {
  let organizationA: { id: number; public_id: string };
  let organizationB: { id: number; public_id: string };

  beforeAll(async () => {
    await grantMagnozyBeAppRoleForTests();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organizationA = await createTestOrganization({ ownerUserId: owner.id });
    organizationB = await createTestOrganization({ ownerUserId: owner.id });
    const accountB = await insertInstagramAccount({ organizationId: organizationB.id });
    await insertAutomation({
      organizationId: organizationB.id,
      channelAccountId: accountB.channel_account_id,
      status: 'live',
    });
    const contactB = await insertContact({
      organizationId: organizationB.id,
      instagramAccountId: accountB.id,
    });
    const conversationB = await insertInstagramConversation({
      organizationId: organizationB.id,
      channelAccountId: accountB.channel_account_id,
      contactId: contactB.id,
    });
    await insertInstagramConversationMessage({
      conversation: conversationB,
      sentAt: new Date(),
      overrides: { sender_type: 'team_member', send_status: 'sent' },
    });
  });

  function readAs(activeOrganizationPublicId: string | null, organizationId: number) {
    return executeAsMagnozyBeAppTenant(activeOrganizationPublicId, async (transaction) =>
      new OnboardingChecklistRepository(
        transaction as unknown as RequestScopedPostgresDatabase,
      ).readChecklist(organizationId),
    );
  }

  it("answers all false in organization A even when the statement names organization B's id", async () => {
    const none = {
      accountConnected: false,
      firstAutomationLive: false,
      firstInboxReply: false,
      firstBroadcastSent: false,
    };
    expect(await readAs(organizationA.public_id, organizationB.id)).toStrictEqual(none);
    expect(await readAs(organizationA.public_id, organizationA.id)).toStrictEqual(none);
    expect(await readAs(null, organizationB.id)).toStrictEqual(none);
  });

  it("sees organization B's steps inside organization B's own context", async () => {
    expect(await readAs(organizationB.public_id, organizationB.id)).toStrictEqual({
      accountConnected: true,
      firstAutomationLive: true,
      firstInboxReply: true,
      firstBroadcastSent: false,
    });
  });
});
