import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAINTENANCE_SCOPE,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
  withMaintenanceDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  getActiveOrganizationRlsCheckoutCount,
  resetOrganizationRlsCheckoutCountForTests,
} from '@/infrastructure/database/pool/organization-rls-checkout-counter.js';
import { DATABASE_ACQUIRE_RETRY_AFTER_SECONDS } from '@/infrastructure/database/pool/pool.constants.js';

/**
 * The connection-acquire deadline shared by every pooled unit of work (`runPooledUnitOfWork`),
 * driven through the maintenance context, which always counts toward the in-flight gauge.
 *
 * `transaction` stands in for the pool: with a cold pool and a database that does not answer it
 * never calls back, and when the database returns it calls back late — the two cases the deadline
 * exists for. A checkout that fails outright stands in for a database that refuses the connection.
 */
const acquireDeadline = vi.hoisted(() => ({ milliseconds: 1_000 }));
const transactionMock = vi.fn();
const databaseHandle = { execute: vi.fn().mockResolvedValue(undefined) };

vi.mock('@/infrastructure/database/connection.js', () => ({
  database: {
    transaction: (...arguments_: unknown[]) => transactionMock(...arguments_),
  },
}));

vi.mock('@/shared/config/env.config.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/config/env.config.js')>();
  return {
    ...original,
    getEnv: () => ({
      ...original.getEnv(),
      DATABASE_POOL_ACQUIRE_TIMEOUT_MS: acquireDeadline.milliseconds,
    }),
  };
});

type TransactionCallback = (transaction: unknown) => Promise<unknown>;

/** A pool that has no connection yet: the transaction starts only when `connect()` is called. */
function coldPool() {
  let connect: () => Promise<unknown> = async () => {
    throw new Error('connect() called before the transaction was requested');
  };
  transactionMock.mockImplementation(
    (callback: TransactionCallback) =>
      new Promise((resolve, reject) => {
        connect = () => {
          const transaction = callback(databaseHandle);
          transaction.then(resolve, reject);
          return transaction;
        };
      }),
  );
  return { connect: () => connect() };
}

describe('pooled unit of work: connection-acquire deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    acquireDeadline.milliseconds = 1_000;
    transactionMock.mockReset();
    resetOrganizationRlsCheckoutCountForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers 503 with Retry-After when no connection arrives before the deadline', async () => {
    coldPool();
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: vi.fn(),
    });
    const outcome = expect(unitOfWork).rejects.toMatchObject({
      statusCode: 503,
      retryAfterSeconds: DATABASE_ACQUIRE_RETRY_AFTER_SECONDS,
    });

    await vi.advanceTimersByTimeAsync(1_000);

    await outcome;
  });

  it('rolls back without running the unit of work when the connection arrives after the deadline', async () => {
    const pool = coldPool();
    const work = vi.fn().mockResolvedValue('written');
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: work,
    });
    const outcome = expect(unitOfWork).rejects.toMatchObject({ statusCode: 503 });
    await vi.advanceTimersByTimeAsync(1_000);
    await outcome;

    // The database comes back: the queued transaction finally starts.
    await expect(pool.connect()).rejects.toThrow(/abandoned/);
    expect(work).not.toHaveBeenCalled();
  });

  it('keeps an abandoned wait in the in-flight gauge until the pool lets it go', async () => {
    const pool = coldPool();
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: vi.fn(),
    });
    const outcome = expect(unitOfWork).rejects.toMatchObject({ statusCode: 503 });
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1_000);
    await outcome;
    // Still queued in the pool: the overload guard must keep seeing it.
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(1);

    await pool.connect().catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(0);
  });

  it('releases the in-flight gauge when opening the transaction throws synchronously', async () => {
    transactionMock.mockImplementation(() => {
      throw new Error('pool exploded');
    });

    await expect(
      withMaintenanceDatabaseContext({
        scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
        callback: vi.fn(),
      }),
    ).rejects.toThrow('pool exploded');
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(0);
  });

  it('applies no deadline once the transaction has started', async () => {
    const pool = coldPool();
    const work = vi.fn(
      () => new Promise((resolve) => setTimeout(() => resolve('slow but fine'), 5_000)),
    );
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: work,
    });

    await vi.advanceTimersByTimeAsync(500);
    void pool.connect();
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(unitOfWork).resolves.toBe('slow but fine');
  });

  it('never times out when DATABASE_POOL_ACQUIRE_TIMEOUT_MS is 0', async () => {
    acquireDeadline.milliseconds = 0;
    const pool = coldPool();
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: vi.fn().mockResolvedValue('eventually'),
    });
    let settled = false;
    void unitOfWork.finally(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);

    void pool.connect();
    await expect(unitOfWork).resolves.toBe('eventually');
  });

  it('answers 503 with Retry-After at once when the connection cannot be opened', async () => {
    transactionMock.mockRejectedValue(
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
    );
    const work = vi.fn();

    await expect(
      withMaintenanceDatabaseContext({
        scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
        callback: work,
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      retryAfterSeconds: DATABASE_ACQUIRE_RETRY_AFTER_SECONDS,
    });
    expect(work).not.toHaveBeenCalled();
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(0);
  });

  it('keeps a refused login and a failure after the connection was claimed as they are', async () => {
    const wrongPassword = Object.assign(new Error('password authentication failed'), {
      code: '28P01',
    });
    transactionMock.mockRejectedValueOnce(wrongPassword);
    await expect(
      withMaintenanceDatabaseContext({
        scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
        callback: vi.fn(),
      }),
    ).rejects.toBe(wrongPassword);

    // The unit of work had its connection: a drop now is the work's failure, not unavailability.
    const dropped = new Error('Connection terminated unexpectedly');
    const pool = coldPool();
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: vi.fn().mockRejectedValue(dropped),
    });
    const outcome = expect(unitOfWork).rejects.toBe(dropped);
    void pool.connect().catch(() => undefined);
    await outcome;
  });

  it('never commits a unit of work whose opening was answered after the deadline', async () => {
    let answerSettings: () => void = () => undefined;
    databaseHandle.execute.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        answerSettings = resolve;
      }),
    );
    const committed = vi.fn();
    const ended = vi.fn();
    const work = vi.fn().mockResolvedValue('written');
    transactionMock.mockImplementation((callback: TransactionCallback) => {
      const transaction = callback(databaseHandle);
      transaction.then(committed, ended);
      return transaction;
    });
    const unitOfWork = withMaintenanceDatabaseContext({
      scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
      callback: work,
    });
    const outcome = expect(unitOfWork).rejects.toMatchObject({ statusCode: 503 });
    await vi.advanceTimersByTimeAsync(1_000);
    await outcome;

    // A maintenance unit waits for its settings; the client was already told it failed.
    expect(work).not.toHaveBeenCalled();
    answerSettings();
    await vi.advanceTimersByTimeAsync(0);
    expect(committed).not.toHaveBeenCalled();
    expect(ended).toHaveBeenCalledOnce();
  });

  it('answers a read-only unit before its COMMIT and counts it until the connection is back', async () => {
    let answerCommit: () => void = () => undefined;
    transactionMock.mockImplementation(async (callback: TransactionCallback) => {
      const result = await callback(databaseHandle);
      await new Promise<void>((resolve) => {
        answerCommit = resolve;
      });
      return result;
    });
    const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_readonlyanswer0000001' });

    await expect(
      withAppDatabaseContext({ scope, callback: async () => 'read', readOnly: true }),
    ).resolves.toBe('read');
    expect(transactionMock.mock.calls[0]?.[1]).toEqual({ accessMode: 'read only' });
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(1);
    answerCommit();
    await vi.advanceTimersByTimeAsync(0);
    expect(getActiveOrganizationRlsCheckoutCount()).toBe(0);

    const write = withAppDatabaseContext({ scope, callback: async () => 'written' });
    const answered = vi.fn();
    void write.then(answered);
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).not.toHaveBeenCalled();
    answerCommit();
    await expect(write).resolves.toBe('written');
  });
});
