import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type AutomationFixtureRow,
  completeAutomationSteps,
  insertAutomation,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  AUTOMATION_STEPS_MAX_BYTES,
  AUTOMATION_TRIGGER_TYPES,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import { hasAutomationHelloStep } from '@/domains/app/sub-domains/automation/automation-hello.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorPool, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const HIDDEN_HELLO_MIGRATION = '20261223044748_app_automations_hidden_hello_off.sql';

/**
 * Runs the migration's data step — its one `DO` block — again on the operator connection (it
 * bypasses row-level security; the file's NO FORCE / FORCE bracket is the table owner's and is left
 * out) and answers what it raised.
 */
async function applyHiddenHelloFix(): Promise<string[]> {
  const statements = readFileSync(
    resolve(process.cwd(), 'migrations', HIDDEN_HELLO_MIGRATION),
    'utf8',
  )
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.startsWith('DO '));
  expect(statements).toHaveLength(1);
  const raised: string[] = [];
  const onNotice = (notice: pg.DatabaseError | { message?: string | undefined }) => {
    raised.push(notice.message ?? '');
  };
  const client = await getOperatorPool().connect();
  client.on('notice', onNotice);
  try {
    await client.query(statements[0]!);
  } finally {
    client.off('notice', onNotice);
    client.release();
  }
  return raised;
}

/** The two counts the migration raises. */
function countsRaised(before: number, after: number): string[] {
  return [
    `app.automations with a hidden hello on, before: ${before}`,
    `app.automations with a hidden hello on, after: ${after}`,
  ];
}

/**
 * The one-time data fix of bug 35: `steps.hello.on` switched off on every automation whose way to
 * start has no "Say hello first" step, whatever its status, and nothing else touched.
 */
describe('the hidden-hello data fix (bug 35, database)', () => {
  let owner: { organizationId: number; channelAccountId: number };

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    owner = { organizationId: organization.id, channelAccountId: account.channel_account_id };
  });

  it('switches the hello off on every old row of a start without the step — before N, after 0 — and leaves the others and the edit marks alone', async () => {
    const savedAt = new Date('2026-12-01T10:00:00.000Z');
    const rows: AutomationFixtureRow[] = [];
    for (const triggerType of AUTOMATION_TRIGGER_TYPES) {
      rows.push(
        await insertAutomation({
          ...owner,
          name: triggerType,
          trigger_type: triggerType,
          created_at: savedAt,
          updated_at: savedAt,
        }),
      );
    }
    // Every status, a deleted one too: a restore brings the row back.
    for (const columns of [
      { status: 'live' },
      { status: 'paused' },
      { status: 'live', deleted_at: savedAt },
    ]) {
      rows.push(
        await insertAutomation({
          ...owner,
          trigger_type: 'story_reply',
          created_at: savedAt,
          updated_at: savedAt,
          ...columns,
        }),
      );
    }
    const isHidden = (row: AutomationFixtureRow) => !hasAutomationHelloStep(row.trigger_type);
    expect(rows.every((row) => row.steps.hello?.on === true)).toBe(true);
    const hiddenCount = rows.filter(isHidden).length;
    expect(hiddenCount).toBe(14);

    expect(await applyHiddenHelloFix()).toEqual(countsRaised(hiddenCount, 0));

    for (const row of rows) {
      const expected = isHidden(row)
        ? { ...row, steps: { ...row.steps, hello: { ...row.steps.hello, on: false } } }
        : row;
      expect(await readAutomationRow(row.public_id), row.name).toEqual(expected);
    }
    // Again: nothing left to do.
    expect(await applyHiddenHelloFix()).toEqual(countsRaised(0, 0));
  });

  it('leaves a hello that is off, and steps without one, as they are', async () => {
    const off = await insertAutomation({
      ...owner,
      trigger_type: 'first_message',
      steps: completeAutomationSteps({ hello: { on: false, versions: [] } }),
    });
    const none = await insertAutomation({ ...owner, trigger_type: 'tag_added', steps: {} });

    expect(await applyHiddenHelloFix()).toEqual(countsRaised(0, 0));

    expect(await readAutomationRow(off.public_id)).toEqual(off);
    expect(await readAutomationRow(none.public_id)).toEqual(none);
  });

  it('a row whose steps are at the size limit loses the unseen hello instead of failing the file', async () => {
    const messageOf = (length: number) => [
      { kind: 'text' as const, wait_minutes: 0, text: 'a'.repeat(length) },
    ];
    const row = await insertAutomation({
      ...owner,
      trigger_type: 'shared_post',
      steps: completeAutomationSteps({ messages: messageOf(1) }),
    });
    const [size] = await operatorQuery<Array<{ bytes: number }>>`
      SELECT octet_length(steps::text) AS bytes FROM app.automations WHERE id = ${row.id}`;
    const messages = messageOf(AUTOMATION_STEPS_MAX_BYTES - (size?.bytes ?? 0) + 1);
    await operatorQuery`
      UPDATE app.automations
      SET steps = jsonb_set(steps, '{messages}', ${JSON.stringify(messages)}::jsonb)
      WHERE id = ${row.id}`;

    expect(await applyHiddenHelloFix()).toEqual(countsRaised(1, 0));

    expect((await readAutomationRow(row.public_id))?.steps).toEqual({ messages });
  });
});
