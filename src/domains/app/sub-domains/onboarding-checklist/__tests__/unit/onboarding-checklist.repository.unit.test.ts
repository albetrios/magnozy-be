import { drizzle } from 'drizzle-orm/pg-proxy';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { CHANNEL_ACCOUNT_STATUS } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import { OnboardingChecklistRepository } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.repository.js';

/**
 * The one statement the onboarding checklist repository builds (feat-launch-ui-api-remainder § 6,
 * D16), read off a recording Drizzle handle — no Postgres: four `EXISTS`, each leading with the
 * organization, and the four booleans read back from the driver's row. What the statement answers
 * on real rows is in `onboarding-checklist.integration.test.ts`.
 */

const ORGANIZATION_ID = 7;

/** One statement as it reached the driver. */
interface RecordedStatement {
  text: string;
  parameters: unknown[];
}

/** A Drizzle handle that records each statement and answers the rows queued for it. */
function recordingDatabase() {
  const statements: RecordedStatement[] = [];
  const answers: unknown[][] = [];
  const handle = drizzle(async (text, parameters) => {
    statements.push({ text, parameters });
    return { rows: answers.shift() ?? [] };
  });
  return {
    handle: handle as unknown as RequestScopedPostgresDatabase,
    statements,
    /** Queues the next statement's answer: its rows as objects, as a raw `execute` reads them. */
    answer(rows: unknown[]) {
      answers.push(rows);
    },
  };
}

/** The driver's row with every step set to `value`, then the overrides. */
function checklistRow(value: boolean, overrides: Record<string, unknown> = {}) {
  return {
    account_connected: value,
    first_automation_live: value,
    first_inbox_reply: value,
    first_broadcast_sent: value,
    ...overrides,
  };
}

describe('OnboardingChecklistRepository', () => {
  let recording: ReturnType<typeof recordingDatabase>;
  let repository: OnboardingChecklistRepository;

  beforeEach(() => {
    recording = recordingDatabase();
    repository = new OnboardingChecklistRepository(recording.handle);
  });

  /** The one statement the call under test made. */
  function onlyStatement(): RecordedStatement {
    expect(recording.statements).toHaveLength(1);
    return recording.statements[0] as RecordedStatement;
  }

  it('reads all four steps in one statement, every probe scoped to the organization', async () => {
    recording.answer([checklistRow(false)]);

    await repository.readChecklist(ORGANIZATION_ID);

    const { text, parameters } = onlyStatement();
    expect(text.match(/EXISTS \(/g)).toHaveLength(5);
    expect(text).toContain('"app"."channel_accounts"."organization_id" = $1');
    expect(text).toContain('"app"."channel_accounts"."connection_status" = $2');
    expect(text).toContain('"app"."automations"."organization_id" = $3');
    expect(text).toContain('"app"."automations"."published_at" IS NOT NULL');
    expect(text).toContain('"app"."instagram_conversation_messages"."organization_id" = $4');
    expect(text).toContain(
      '"app"."instagram_conversation_messages"."sent_by_membership_id" IS NOT NULL',
    );
    expect(text).toContain('"app"."instagram_conversation_messages"."organization_id" = $5');
    expect(text).toContain(`"app"."instagram_conversation_messages"."sender_type" = 'team_member'`);
    expect(text).toContain('"app"."broadcasts"."organization_id" = $6');
    expect(text).toContain(
      `"app"."broadcasts"."status" IN ('sending', 'waiting_for_chats', 'done')`,
    );
    expect(parameters).toEqual([
      ORGANIZATION_ID,
      CHANNEL_ACCOUNT_STATUS.CONNECTED,
      ORGANIZATION_ID,
      ORGANIZATION_ID,
      ORGANIZATION_ID,
      ORGANIZATION_ID,
    ]);
  });

  it('answers every step done when every probe found a row', async () => {
    recording.answer([checklistRow(true)]);

    await expect(repository.readChecklist(ORGANIZATION_ID)).resolves.toStrictEqual({
      accountConnected: true,
      firstAutomationLive: true,
      firstInboxReply: true,
      firstBroadcastSent: true,
    });
  });

  it('answers every step not done when no probe found a row', async () => {
    recording.answer([checklistRow(false)]);

    await expect(repository.readChecklist(ORGANIZATION_ID)).resolves.toStrictEqual({
      accountConnected: false,
      firstAutomationLive: false,
      firstInboxReply: false,
      firstBroadcastSent: false,
    });
  });

  it.each([
    ['account_connected', 'accountConnected'],
    ['first_automation_live', 'firstAutomationLive'],
    ['first_inbox_reply', 'firstInboxReply'],
    ['first_broadcast_sent', 'firstBroadcastSent'],
  ] as const)('reads %s on its own onto %s', async (columnName, stepName) => {
    recording.answer([checklistRow(false, { [columnName]: true })]);

    const checklist = await repository.readChecklist(ORGANIZATION_ID);

    expect(checklist[stepName]).toBe(true);
    expect(Object.values(checklist).filter(Boolean)).toHaveLength(1);
  });

  it('counts only a real true — a missing row or a non-boolean value reads as not done', async () => {
    recording.answer([]);
    await expect(repository.readChecklist(ORGANIZATION_ID)).resolves.toStrictEqual({
      accountConnected: false,
      firstAutomationLive: false,
      firstInboxReply: false,
      firstBroadcastSent: false,
    });

    recording.answer([checklistRow(false, { account_connected: 't', first_inbox_reply: 1 })]);
    await expect(repository.readChecklist(ORGANIZATION_ID)).resolves.toMatchObject({
      accountConnected: false,
      firstInboxReply: false,
    });
  });
});
