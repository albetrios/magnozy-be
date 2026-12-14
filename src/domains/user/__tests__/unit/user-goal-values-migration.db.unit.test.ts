import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { USER_GOALS } from '@/domains/user/user.constants.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery, withOperatorTransaction } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

/** The migration that moved onboarding's goal to the launch UI's four values (B3, D7). */
const GOAL_VALUES_MIGRATION = '20261213100100_auth_users_goal_values.sql';

/** Each retired goal and the new value it is mapped to (routes-final § 1-D2). */
const RETIRED_GOAL_MAPPING = [
  { retired: 'capture_leads', current: 'email' },
  { retired: 'drive_sales', current: 'sell' },
  { retired: 'grow_community', current: 'comments' },
] as const;

/** The migration's one data step — its `UPDATE auth.users`. */
function goalFillStatement(): string {
  const statements = readFileSync(
    resolve(process.cwd(), 'migrations', GOAL_VALUES_MIGRATION),
    'utf8',
  )
    .split('--> statement-breakpoint')
    .map((statement) => statement.replace(/^(--[^\n]*\n|\s*\n)*/, '').trim())
    .filter((statement) => /^UPDATE /i.test(statement));
  expect(statements).toHaveLength(1);
  return statements[0]!;
}

async function readGoal(userId: number): Promise<string | null | undefined> {
  const [row] = await operatorQuery<
    { goal: string | null }[]
  >`SELECT goal FROM auth.users WHERE id = ${userId}`;
  return row?.goal;
}

/**
 * feat-launch-ui-api-gaps R1 (routes-final § 1-D2, D7; A-3): stored goals are mapped, not cleared —
 * `capture_leads` → `email`, `drive_sales` → `sell`, `grow_community` → `comments` — and until the
 * contract step the expand-phase trigger maps an old value the previous release still writes.
 */
describe('the goal values move (migration auth_users_goal_values, database)', () => {
  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('maps each stored old goal once, leaves a null or a new goal and updated_at as they are', async () => {
    // The live CHECK and trigger keep an old value out of auth.users now, so the file's own fill
    // statement is replayed on a temporary copy of the column holding the stored answers of before.
    const rows = await withOperatorTransaction(async (transaction) => {
      await transaction.unsafe(
        'CREATE TEMPORARY TABLE goal_fill_rows (id integer PRIMARY KEY, goal varchar(20), updated_at timestamptz NOT NULL) ON COMMIT DROP',
      );
      await transaction.unsafe(
        `INSERT INTO goal_fill_rows (id, goal, updated_at) VALUES
          (1, 'capture_leads', '2026-11-01T00:00:00Z'),
          (2, 'drive_sales', '2026-11-01T00:00:00Z'),
          (3, 'grow_community', '2026-11-01T00:00:00Z'),
          (4, NULL, '2026-11-01T00:00:00Z'),
          (5, 'support', '2026-11-01T00:00:00Z')`,
      );
      await transaction.unsafe(goalFillStatement().replaceAll('auth.users', 'goal_fill_rows'));
      return transaction<{ id: number; goal: string | null; updated_at: Date }[]>`
        SELECT id, goal, updated_at FROM goal_fill_rows ORDER BY id`;
    });

    expect(rows.map((row) => row.goal)).toEqual(['email', 'sell', 'comments', null, 'support']);
    for (const row of rows) {
      expect(new Date(row.updated_at).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    }
  });

  it.each(RETIRED_GOAL_MAPPING)(
    'stores $current when the previous release updates the goal to $retired',
    async ({ retired, current }) => {
      const user = await createTestUser();

      await operatorQuery`UPDATE auth.users SET goal = ${retired} WHERE id = ${user.id}`;

      expect(await readGoal(user.id)).toBe(current);
    },
  );

  it('stores the new value when the previous release inserts a user with an old goal', async () => {
    const publicId = generatePublicId('user');
    const email = `previous-release-${publicId}@example.com`;
    const [inserted] = await operatorQuery<{ id: string; goal: string | null }[]>`
      INSERT INTO auth.users (public_id, email, email_hash, goal)
      VALUES (${publicId}, ${email}, ${createHash('sha256').update(email).digest('hex')}, 'drive_sales')
      RETURNING id, goal`;

    expect(inserted?.goal).toBe('sell');
  });

  it('keeps each new goal and null as written, and refuses any other value (chk_users_goal)', async () => {
    const user = await createTestUser();

    for (const goal of USER_GOALS) {
      await operatorQuery`UPDATE auth.users SET goal = ${goal} WHERE id = ${user.id}`;
      expect(await readGoal(user.id)).toBe(goal);
    }
    await operatorQuery`UPDATE auth.users SET goal = NULL WHERE id = ${user.id}`;
    expect(await readGoal(user.id)).toBeNull();

    await expect(
      operatorQuery`UPDATE auth.users SET goal = 'get_famous' WHERE id = ${user.id}`,
    ).rejects.toThrow();
    expect(await readGoal(user.id)).toBeNull();
  });
});
