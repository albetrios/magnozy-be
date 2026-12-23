import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramConversation,
  insertInstagramConversationMessage,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorPool } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const WELCOME_MIGRATION = '20261223044611_app_contact_activities_welcome_closed_at.sql';
const MINUTE = 60_000;

/** Runs the migration's back-fill — its one `UPDATE` — again on the operator connection. */
async function applyBackfill(): Promise<void> {
  const statements = readFileSync(resolve(process.cwd(), 'migrations', WELCOME_MIGRATION), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.startsWith('UPDATE '));
  expect(statements).toHaveLength(1);
  await getOperatorPool().query(statements[0]!);
}

/**
 * The back-fill of `welcome_closed_at` (bug 46): nobody the account already talks with gets a
 * welcome after the release; only a person proven never to have typed a DM still waits for hers.
 */
describe('the welcome back-fill (bug 46, database)', () => {
  let organizationId: number;
  let account: { id: number; channel_account_id: number };
  const firstAt = new Date(Date.now() - 60 * MINUTE);
  const later = new Date(firstAt.getTime() + MINUTE);

  beforeEach(async () => {
    await cleanupDatabase();
    organizationId = (await createTestOrganization({ ownerUserId: (await createTestUser()).id }))
      .id;
    account = await insertInstagramAccount({ organizationId });
  });

  /** A person who first wrote at `firstAt`, with these stored messages of hers. */
  async function personWith(
    messages: Array<{ kind: string; sentAt?: Date; tap_payload?: string }>,
    firstMessageAt: Date | null = firstAt,
  ) {
    const contact = await insertContact({
      organizationId,
      instagramAccountId: account.id,
      first_message_at: firstMessageAt,
    });
    const conversation = await insertInstagramConversation({
      organizationId,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
    });
    for (const { sentAt = firstAt, ...overrides } of messages) {
      await insertInstagramConversationMessage({
        conversation,
        sentAt,
        overrides: overrides as never,
      });
    }
    return contact.id;
  }

  async function closedAtOf(contactId: number): Promise<number | null> {
    return (await readContactRow(contactId))?.welcome_closed_at?.getTime() ?? null;
  }

  it('leaves the welcome due only for a person whose stored messages prove she never typed one', async () => {
    const due = [
      await personWith([{ kind: 'story_reply' }, { kind: 'reaction', sentAt: later }]),
      await personWith([{ kind: 'story_mention' }]),
      await personWith([{ kind: 'button_tap' }, { kind: 'text', tap_payload: 'x', sentAt: later }]),
      // She only commented or was tagged: she never wrote.
      await personWith([], null),
    ];
    const settled = [
      await personWith([{ kind: 'text' }]),
      await personWith([{ kind: 'story_reply' }, { kind: 'text', sentAt: later }]),
      await personWith([{ kind: 'image' }]),
      // The DM a link's or an ad's referral rode on: she typed it.
      await personWith([{ kind: 'referral' }]),
      // Her first message was purged, or none is stored: not proven, so no late welcome.
      await personWith([{ kind: 'story_reply', sentAt: later }]),
      await personWith([]),
    ];

    await applyBackfill();
    await applyBackfill();

    expect(await Promise.all(due.map(closedAtOf))).toEqual(due.map(() => null));
    expect(await Promise.all(settled.map(closedAtOf))).toEqual(
      settled.map(() => firstAt.getTime()),
    );
  });

  it('settles a person whose story reply the welcome already answered', async () => {
    const contactId = await personWith([{ kind: 'story_reply' }]);
    const automation = await insertAutomation({
      organizationId,
      instagramAccountId: account.id,
      trigger_type: 'first_message',
      keywords: [],
    });
    await insertAutomationRun({
      organizationId,
      automationId: automation.id,
      contactId,
      trigger_type: 'first_message',
      once_key: 'first',
    });

    await applyBackfill();

    expect(await closedAtOf(contactId)).toBe(firstAt.getTime());
  });
});
