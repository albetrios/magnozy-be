/**
 * The Drizzle handle over a node-postgres pool that can send statements without waiting for the
 * answers of the ones before them, and the helpers a unit of work uses to do so.
 */
import type pg from 'pg';
import { sql } from 'drizzle-orm';
import { PgDialect, type PgTransactionConfig } from 'drizzle-orm/pg-core';
import {
  drizzle,
  NodePgSession,
  NodePgTransaction,
  type NodePgDatabase,
} from 'drizzle-orm/node-postgres';

type NoSchema = Record<string, never>;

/** The transaction handle a callback of {@link createPipelinedDatabase}'s `transaction` receives. */
type PipelinedTransaction = NodePgTransaction<NoSchema, NoSchema>;

/** A Drizzle handle over a node-postgres pool. */
export type PooledDatabase = NodePgDatabase<NoSchema> & { $client: pg.Pool };

const dialect = new PgDialect();

/** `begin`, with the isolation level and access mode when the caller chose them. */
function buildBeginStatement(config: PgTransactionConfig | undefined) {
  const modes = [
    config?.isolationLevel === undefined ? undefined : `isolation level ${config.isolationLevel}`,
    config?.accessMode,
  ].filter((mode) => mode !== undefined);
  return sql.raw(['begin', ...modes].join(' '));
}

/**
 * Sends `statement` now and returns its answer, which the caller awaits later.
 *
 * @remarks
 * - **Algorithm:** calls the statement's own `then` — a Drizzle statement runs when `then` is
 *   called, and hands its text to the driver before that call returns. `Promise.resolve(statement)`
 *   would call `then` a microtask later, after a statement the caller sends next.
 * - **Failure modes:** the returned promise rejects with the statement's error; it already has a
 *   rejection handler, so a caller that fails first leaves no unhandled rejection.
 * - **Side effects:** the statement is on the wire (pipelined) or queued on the client.
 */
export function sendAhead<T>(statement: PromiseLike<T>): Promise<T> {
  const answer = new Promise<T>((resolve, reject) => {
    statement.then(resolve, reject);
  });
  answer.catch(() => undefined);
  return answer;
}

/**
 * Whether the connection behind `databaseHandle` sends a statement before the one ahead of it is
 * answered (`DATABASE_PIPELINE_ENABLED`, application pool only).
 *
 * @remarks
 * - **Notes:** a client that does not pipeline would queue the statement and warn that the queue
 *   goes away in pg 9, so a caller awaits each statement there. A handle without a client (a test
 *   double) does not pipeline.
 */
export function isPipelined(databaseHandle: unknown): boolean {
  const client = (databaseHandle as { session?: { client?: { pipeline?: boolean } } } | undefined)
    ?.session?.client;
  return client?.pipeline === true;
}

/**
 * The checked-out client as one transaction sees it: it stops taking statements once `end` is
 * called, while the client itself goes on to `COMMIT` or `ROLLBACK` and to its next user.
 *
 * @remarks
 * - **Why:** reads a callback sends together can outlive it — one fails, the callback rejects, and
 *   the others go on to their next statement. On the bare client that statement would run after the
 *   `ROLLBACK`, on a connection another unit of work may hold by then, under its identity.
 * - **Failure modes:** a statement sent after `end` rejects and never reaches the wire.
 */
function leaseClient(client: pg.PoolClient): { leased: pg.PoolClient; end: () => void } {
  let ended = false;
  const leased = Object.create(client) as pg.PoolClient;
  leased.query = ((...query: Parameters<typeof client.query>) =>
    ended
      ? Promise.reject(new Error('database.transaction.ended: the statement came too late to run'))
      : client.query(...query)) as typeof client.query;
  return {
    leased,
    end: () => {
      ended = true;
    },
  };
}

function openTransactionHandle(client: pg.PoolClient): PipelinedTransaction {
  return new NodePgTransaction(dialect, new NodePgSession(client, dialect, undefined), undefined);
}

/**
 * Ends the transaction on `client` with `statement` and gives the connection back; one whose
 * transaction could not be ended is closed, never pooled with the transaction still open.
 */
async function endTransaction(options: {
  client: pg.PoolClient;
  statement: 'commit' | 'rollback';
}): Promise<void> {
  try {
    await openTransactionHandle(options.client).execute(sql.raw(options.statement));
  } catch (error) {
    options.client.release(true);
    throw error;
  }
  options.client.release();
}

async function runPipelinedTransaction<T>(options: {
  pool: pg.Pool;
  callback: (transaction: PipelinedTransaction) => Promise<T>;
  config: PgTransactionConfig | undefined;
}): Promise<T> {
  const client = await options.pool.connect();
  const lease = leaseClient(client);
  const transaction = openTransactionHandle(lease.leased);
  const opened = sendAhead(transaction.execute(buildBeginStatement(options.config)));
  const startsBehindBegin = options.config?.accessMode === 'read only' && isPipelined(transaction);
  let result: T;
  try {
    if (!startsBehindBegin) await opened;
    result = await options.callback(transaction);
    await opened;
  } catch (error) {
    lease.end();
    // The error that made the work fail is the one to surface, not a rollback that a lost
    // connection refuses too; that connection is closed.
    await endTransaction({ client, statement: 'rollback' }).catch(() => undefined);
    // Nor is it the consequence of a refused `BEGIN`: that refusal is thrown here instead.
    await opened;
    throw error;
  }
  lease.end();
  await endTransaction({ client, statement: 'commit' });
  return result;
}

/**
 * Builds the Drizzle handle for `pool`, whose read-only `transaction` opens in the callback's own
 * first round trip.
 *
 * @remarks
 * - **Why:** the API and the database can run in different regions, so every round trip costs
 *   network time and holds the pooled connection for it. Drizzle's own `transaction` waits for
 *   `BEGIN` before the callback starts, a round trip that does nothing else.
 * - **Algorithm:** checks out a client and sends `BEGIN`. A `read only` transaction on a pool with
 *   `pipeline: true` runs the callback at once: its statements go out behind `BEGIN`, in order,
 *   before it is answered. Every other transaction runs the callback once `BEGIN` was answered.
 * - **Failure modes:** a callback error rolls back and is rethrown. A refused `BEGIN` rejects the
 *   transaction, and `COMMIT` is never sent. A client whose `COMMIT` or `ROLLBACK` failed is closed
 *   instead of pooled.
 * - **SECURITY:** behind a `BEGIN` the server refuses while the connection lives, every statement
 *   already sent runs and commits on its own: a write to a table whose policy asks for no identity
 *   (`auth.mail_outbox`, `auth.verification_tokens`) would stay although the unit of work failed.
 *   Only a transaction that says it does not write may therefore start before the answer.
 * - **Side effects:** one pooled connection for the length of the transaction.
 * - **Notes:** statements a callback sends together (`Promise.all`) share one round trip, and one
 *   sent after the callback has settled is refused ({@link leaseClient}). A cursor
 *   or a query stream cannot run on a pipelined connection; node-postgres refuses it.
 */
export function createPipelinedDatabase(pool: pg.Pool): PooledDatabase {
  const handle = drizzle({ client: pool }) as unknown as PooledDatabase;
  handle.transaction = (callback, config) =>
    runPipelinedTransaction({
      pool,
      callback: callback as (transaction: PipelinedTransaction) => ReturnType<typeof callback>,
      config,
    });
  return handle;
}
