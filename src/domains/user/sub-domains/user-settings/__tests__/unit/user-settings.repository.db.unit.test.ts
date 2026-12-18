import { describe, it, expect, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { UserSettingsRepository } from '@/domains/user/sub-domains/user-settings/user-settings.repository.js';
import { user_settings } from '@/domains/user/sub-domains/user-settings/user-settings.schema.js';

describe('UserSettingsRepository (database)', () => {
  const repository = new UserSettingsRepository();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('getByUserId returns null when settings missing', async () => {
    const user = await createTestUser();
    const row = await repository.getByUserId(user.id);
    expect(row).toBeNull();
  });

  it('updating a row stamped after this transaction began keeps updated_at at or after its created_at — no 23514 (#10)', async () => {
    // The invite that lost the create race updates the winner's fresh row: that row's created_at is
    // later than the loser's transaction start (`now()`). Stamp the stored row a minute ahead to
    // stand for it.
    const user = await createTestUser();
    await getOperatorDatabase().insert(user_settings).values({
      user_id: user.id,
      created_at: sql`now() + interval '1 minute'`,
      updated_at: sql`now() + interval '1 minute'`,
    });

    const row = await repository.upsert(user.id, { language: 'es' });

    expect(row.language).toBe('es');
    expect(row.updated_at.getTime()).toBeGreaterThanOrEqual(row.created_at.getTime());
  });
});
