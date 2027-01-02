import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPostgresOptions, createDatabasePool } from '@/infrastructure/database/connection.js';
import { createPipelinedDatabase } from '@/infrastructure/database/utils/pipelined-database.util.js';
import { env } from '@/shared/config/env.config.js';

/**
 * A server can refuse `BEGIN` and keep the connection open (a cancel request that lands on it, no
 * memory left). Whatever was sent behind it then runs outside a transaction and commits on its own.
 * An isolation level Postgres does not know makes it refuse one here; a temporary table stands in
 * for the tables the application may write without an identity (`auth.mail_outbox`).
 */
describe('a BEGIN the server refuses while the connection lives', () => {
  const pool = createDatabasePool({
    config: { ...buildPostgresOptions(env.DATABASE_URL), max: 1, pipeline: true },
    poolName: 'refused-begin-test',
  });
  const database = createPipelinedDatabase(pool);
  const REFUSED = { isolationLevel: 'unknown to postgres' as 'serializable' };

  const countKeptRows = async () =>
    (await pool.query<{ kept: number }>('SELECT count(*)::int AS kept FROM refused_begin_probe'))
      .rows[0]!.kept;

  beforeAll(() => pool.query('CREATE TEMP TABLE refused_begin_probe (note text)'));
  beforeEach(() => pool.query('DELETE FROM refused_begin_probe'));
  afterAll(() => pool.end());

  it('never runs a unit that may write, so no write is kept', async () => {
    const work = vi.fn((transaction: { execute: (query: ReturnType<typeof sql>) => unknown }) =>
      Promise.resolve(transaction.execute(sql`INSERT INTO refused_begin_probe VALUES ('kept')`)),
    );
    await expect(database.transaction(work, REFUSED)).rejects.toMatchObject({
      cause: { code: '42601' },
    });
    expect(work).not.toHaveBeenCalled();
    expect(await countKeptRows()).toBe(0);
  });

  it('fails a read-only unit with the refusal itself and leaves the connection usable', async () => {
    await expect(
      database.transaction(
        async (transaction) => {
          await transaction.execute(sql`SELECT 1`);
          throw new Error('a consequence of the refusal');
        },
        { ...REFUSED, accessMode: 'read only' },
      ),
    ).rejects.toMatchObject({ cause: { code: '42601' } });
    await expect(database.transaction(async () => 'next unit')).resolves.toBe('next unit');
  });
});
