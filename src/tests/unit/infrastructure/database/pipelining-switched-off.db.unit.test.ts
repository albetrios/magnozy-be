import type pg from 'pg';
import { sql as drizzleSql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMaintenanceDatabase, pool } from '@/infrastructure/database/connection.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { withSavepoint } from '@/infrastructure/database/transaction.js';

vi.mock('@/shared/config/env.config.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/config/env.config.js')>();
  return { ...original, env: { ...original.env, DATABASE_PIPELINE_ENABLED: false } };
});

const ORGANIZATION_PUBLIC_ID = 'org_pipelineoff0000000001';
const OUTER_USER_PUBLIC_ID = 'usr_pipelineoffouter00001';
const INNER_USER_PUBLIC_ID = 'usr_pipelineoffinner00001';
const SCOPE = PRINCIPAL_SCOPE.VERIFIED({
  organizationPublicId: ORGANIZATION_PUBLIC_ID,
  userPublicId: OUTER_USER_PUBLIC_ID,
});

async function readIdentity(): Promise<{ organization: string | null; user: string | null }> {
  const result = await getRequestDatabase().execute<{
    organization: string | null;
    user: string | null;
  }>(
    drizzleSql`SELECT current_setting('app.current_organization_public_id', true) AS organization,
      current_setting('app.current_user_public_id', true) AS user`,
  );
  return result.rows[0]!;
}

/** An UPDATE no row matches: a read-only transaction refuses the statement itself. */
const writeNothing = () =>
  getRequestDatabase().execute(drizzleSql`UPDATE auth.users SET first_name = 'x' WHERE id = -1`);

/**
 * `DATABASE_PIPELINE_ENABLED=false` is the way back when the driver or a pooler misbehaves: every
 * kind of unit of work must do the same with it, only with more waiting.
 */
describe('units of work with DATABASE_PIPELINE_ENABLED=false', () => {
  /** Every statement the connection was given, and those given while another was unanswered. */
  const sent: string[] = [];
  const sentTooEarly: string[] = [];

  beforeEach(async () => {
    sent.length = 0;
    sentTooEarly.length = 0;
    const client = await pool.connect();
    const send = client.query.bind(client) as (...query: unknown[]) => Promise<unknown>;
    let unanswered = 0;
    client.query = (async (...query: unknown[]) => {
      const { text } = query[0] as { text: string };
      sent.push(text);
      if (unanswered > 0) sentTooEarly.push(text);
      unanswered += 1;
      try {
        return await send(...query);
      } finally {
        unanswered -= 1;
      }
    }) as typeof client.query;
    client.release();
  });

  const expectOneAtATime = () => {
    expect(sent[0]).toMatch(/^begin/);
    expect(sentTooEarly).toEqual([]);
  };

  it('runs a unit that writes, under its identity', async () => {
    expect(pool.options.pipeline).toBe(false);
    const identity = await withAppDatabaseContext({
      scope: SCOPE,
      callback: async () => {
        await writeNothing();
        return readIdentity();
      },
    });
    expect(identity).toEqual({ organization: ORGANIZATION_PUBLIC_ID, user: OUTER_USER_PUBLIC_ID });
    expectOneAtATime();
  });

  it('runs a read-only unit, which still refuses a write', async () => {
    await expect(
      withAppDatabaseContext({ scope: SCOPE, callback: readIdentity, readOnly: true }),
    ).resolves.toEqual({ organization: ORGANIZATION_PUBLIC_ID, user: OUTER_USER_PUBLIC_ID });
    await expect(
      withAppDatabaseContext({ scope: SCOPE, callback: writeNothing, readOnly: true }),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
    expectOneAtATime();
  });

  it('switches to a nested user scope and back', async () => {
    const seen = await withAppDatabaseContext({
      scope: SCOPE,
      callback: async () => {
        const inner = await withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: INNER_USER_PUBLIC_ID }),
          callback: readIdentity,
        });
        return [inner.user, (await readIdentity()).user];
      },
    });
    expect(seen).toEqual([INNER_USER_PUBLIC_ID, OUTER_USER_PUBLIC_ID]);
    expectOneAtATime();
  });

  /** A unit of the outer user that runs `callback` in a nested scope of the inner user. */
  const runNested = <T>(callback: () => Promise<T>): Promise<T> =>
    withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ userPublicId: INNER_USER_PUBLIC_ID }),
      callback,
    });
  const failStatement = () => getRequestDatabase().execute(drizzleSql`SELECT 1 / 0`);
  const DIVISION_BY_ZERO = { cause: { code: '22012' } };
  const ABORTED_TRANSACTION = { cause: { code: '25P02' } };

  it('a failed statement of a nested user scope surfaces as itself, and nothing runs behind it', async () => {
    await expect(
      withAppDatabaseContext({
        scope: SCOPE,
        callback: async () => {
          await expect(runNested(failStatement)).rejects.toMatchObject(DIVISION_BY_ZERO);
          // The transaction is aborted: no later statement can run as the inner user.
          await expect(readIdentity()).rejects.toMatchObject(ABORTED_TRANSACTION);
          return runNested(failStatement);
        },
      }),
    ).rejects.toMatchObject(ABORTED_TRANSACTION);
    await expect(
      withAppDatabaseContext({ scope: SCOPE, callback: () => runNested(failStatement) }),
    ).rejects.toMatchObject(DIVISION_BY_ZERO);
    expectOneAtATime();
  });

  it('gives the outer user back after a nested scope that failed in a savepoint, or without a statement', async () => {
    const seen = await withAppDatabaseContext({
      scope: SCOPE,
      callback: async () => {
        await expect(withSavepoint(() => runNested(failStatement))).rejects.toMatchObject(
          DIVISION_BY_ZERO,
        );
        const afterSavepoint = (await readIdentity()).user;
        await expect(
          runNested(async () => {
            throw new Error('nested failure');
          }),
        ).rejects.toThrow('nested failure');
        return [afterSavepoint, (await readIdentity()).user];
      },
    });
    expect(seen).toEqual([OUTER_USER_PUBLIC_ID, OUTER_USER_PUBLIC_ID]);
    expectOneAtATime();
  });

  it('a refused restore still fails the unit when the nested scope itself succeeded', async () => {
    await expect(
      withAppDatabaseContext({
        scope: SCOPE,
        callback: () => runNested(() => failStatement().then(undefined, () => undefined)),
      }),
    ).rejects.toMatchObject(ABORTED_TRANSACTION);
    expectOneAtATime();
  });
});

describe('the maintenance pool', () => {
  it('has no pipelining option at all, whatever the switch says', () => {
    const { options } = getMaintenanceDatabase().$client as pg.Pool;
    expect(options.pipeline).toBeUndefined();
  });
});
