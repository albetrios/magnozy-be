import { sql as drizzleSql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { countHeldConnections } from '@/tests/helpers/held-connection-counter.helper.js';

const ORGANIZATION_PUBLIC_ID = 'org_readonlyunit000000001';
const USER_PUBLIC_ID = 'usr_readonlyunit000000001';
const SCOPE = PRINCIPAL_SCOPE.VERIFIED({
  organizationPublicId: ORGANIZATION_PUBLIC_ID,
  userPublicId: USER_PUBLIC_ID,
});

/** An UPDATE no row matches: a read-only transaction refuses the statement itself. */
const writeNothing = () =>
  getRequestDatabase().execute(drizzleSql`UPDATE auth.users SET first_name = 'x' WHERE id = -1`);

async function readSetting(key: string): Promise<string | null> {
  const result = await getRequestDatabase().execute<{ value: string | null }>(
    drizzleSql`SELECT current_setting(${key}, true) AS value`,
  );
  return result.rows[0]?.value ?? null;
}

describe('a read-only unit of work', () => {
  it('refuses a write, so a unit marked read-only by mistake fails instead of losing it', async () => {
    await expect(
      withAppDatabaseContext({ scope: SCOPE, callback: writeNothing, readOnly: true }),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
  });

  it('allows the same write in an ordinary unit', async () => {
    await expect(
      withAppDatabaseContext({ scope: SCOPE, callback: writeNothing }),
    ).resolves.toBeDefined();
  });

  it('joins an open read-write unit of the organization and leaves it writable', async () => {
    await withAppDatabaseContext({
      scope: SCOPE,
      callback: async () => {
        await withAppDatabaseContext({
          scope: SCOPE,
          callback: () => readSetting('app.current_user_public_id'),
          readOnly: true,
        });
        await expect(writeNothing()).resolves.toBeDefined();
      },
    });
  });

  it('runs every read of a group under the identity of the scope', async () => {
    const identities = await withAppDatabaseContext({
      scope: SCOPE,
      callback: () =>
        Promise.all([
          readSetting('app.current_user_public_id'),
          readSetting('app.current_organization_public_id'),
          readSetting('app.current_user_public_id'),
        ]),
      readOnly: true,
    });
    expect(identities).toEqual([USER_PUBLIC_ID, ORGANIZATION_PUBLIC_ID, USER_PUBLIC_ID]);
  });

  it.each([
    { kind: 'read-only', readOnly: true },
    { kind: 'read-write', readOnly: false },
  ])(
    'holds one connection for a group of reads in a $kind unit, whatever unit each asks for',
    async ({ readOnly }) => {
      const held = countHeldConnections();
      const readIn = (scope: Parameters<typeof withAppDatabaseContext>[0]['scope']) =>
        withAppDatabaseContext({
          scope,
          callback: () => readSetting('app.current_organization_public_id'),
          readOnly: true,
        });
      try {
        const organizations = await withAppDatabaseContext({
          scope: SCOPE,
          callback: () =>
            Promise.all([
              readSetting('app.current_organization_public_id'),
              readIn(SCOPE),
              readIn(PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID })),
              readIn(PRINCIPAL_SCOPE.VERIFIED({ userPublicId: USER_PUBLIC_ID })),
            ]),
          readOnly,
        });

        expect(organizations).toEqual(Array(4).fill(ORGANIZATION_PUBLIC_ID));
        expect(held.taken()).toBe(1);
      } finally {
        held.stop();
      }
    },
  );

  it('runs what waits for its commit once the read has succeeded, and never after a failure', async () => {
    const afterSuccess = vi.fn(async () => undefined);
    const afterFailure = vi.fn(async () => undefined);

    await withAppDatabaseContext({
      scope: SCOPE,
      callback: () => runEnqueueAfterCommit(afterSuccess),
      readOnly: true,
    });
    await withAppDatabaseContext({
      scope: SCOPE,
      callback: async () => {
        await runEnqueueAfterCommit(afterFailure);
        throw new Error('read failed');
      },
      readOnly: true,
    }).catch(() => undefined);

    expect(afterSuccess).toHaveBeenCalledOnce();
    expect(afterFailure).not.toHaveBeenCalled();
  });
});
