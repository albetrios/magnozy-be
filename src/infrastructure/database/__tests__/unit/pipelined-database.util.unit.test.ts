import type pg from 'pg';
import { sql, type SQL } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import {
  createPipelinedDatabase,
  sendAhead,
} from '@/infrastructure/database/utils/pipelined-database.util.js';

interface HeldStatement {
  text: string;
  answer: () => void;
  refuse: (error: Error) => void;
}

const READ_ONLY = { accessMode: 'read only' } as const;

/** A pool of one client that records each statement when it is sent and answers it on demand. */
function heldPool({ pipeline = true }: { pipeline?: boolean } = {}) {
  const sent: HeldStatement[] = [];
  const client = {
    pipeline,
    query: vi.fn(
      (config: { text: string }) =>
        new Promise<{ rows: unknown[] }>((resolve, reject) => {
          sent.push({ text: config.text, answer: () => resolve({ rows: [] }), refuse: reject });
        }),
    ),
    release: vi.fn(),
  };
  const pool = { connect: async () => client } as unknown as pg.Pool;
  return { database: createPipelinedDatabase(pool), client, sent };
}

/** Lets everything that waits for no answer run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

const textsOf = (sent: readonly HeldStatement[]) => sent.map((statement) => statement.text);

describe('createPipelinedDatabase', () => {
  const sendSettingAndRead = async (databaseHandle: {
    execute: (query: SQL) => PromiseLike<unknown>;
  }) => {
    void sendAhead(databaseHandle.execute(sql.raw('SELECT set_config()')));
    await databaseHandle.execute(sql.raw('SELECT 1'));
    return 'done';
  };

  it('sends a read-only BEGIN, the settings and the first read before any of them is answered', async () => {
    const { database, sent, client } = heldPool();

    const transaction = database.transaction(sendSettingAndRead, READ_ONLY);
    await settle();

    expect(textsOf(sent)).toEqual(['begin read only', 'SELECT set_config()', 'SELECT 1']);

    for (const statement of sent) statement.answer();
    await settle();
    expect(textsOf(sent).at(-1)).toBe('commit');
    sent.at(-1)!.answer();

    await expect(transaction).resolves.toBe('done');
    expect(client.release).toHaveBeenCalledExactlyOnceWith();
  });

  it('waits for BEGIN before a unit that may write, then sends its settings and first statement together', async () => {
    const { database, sent } = heldPool();

    void database.transaction(sendSettingAndRead);
    await settle();
    expect(textsOf(sent)).toEqual(['begin']);

    sent[0]!.answer();
    await settle();
    expect(textsOf(sent)).toEqual(['begin', 'SELECT set_config()', 'SELECT 1']);
  });

  it('waits for a read-only BEGIN too on a connection that does not pipeline', async () => {
    const { database, sent } = heldPool({ pipeline: false });

    void database.transaction(sendSettingAndRead, READ_ONLY);
    await settle();

    expect(textsOf(sent)).toEqual(['begin read only']);
  });

  it('names the isolation level and the access mode in BEGIN', async () => {
    const { database, sent } = heldPool();

    void database.transaction(async () => undefined, {
      isolationLevel: 'serializable',
      accessMode: 'read only',
    });
    await settle();

    expect(textsOf(sent)).toEqual(['begin isolation level serializable read only']);
  });

  it('never sends a statement of a callback that has already failed', async () => {
    const { database, sent, client } = heldPool();

    const transaction = database.transaction((databaseHandle) =>
      Promise.all([
        Promise.reject(new Error('the first read failed')),
        (async () => {
          await databaseHandle.execute(sql.raw('SELECT 1'));
          await databaseHandle.execute(sql.raw('SELECT 2'));
        })(),
      ]),
    );
    const outcome = expect(transaction).rejects.toThrow('the first read failed');
    await settle();
    sent[0]!.answer();
    await settle();
    for (const statement of [...sent]) statement.answer();
    await settle();
    for (const statement of [...sent]) statement.answer();
    await outcome;
    await settle();

    // Its next user may already hold the connection when the leftover read goes on.
    expect(textsOf(sent)).toEqual(['begin', 'SELECT 1', 'rollback']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith();
  });

  it('never runs the work, and never commits, when BEGIN is refused', async () => {
    const { database, sent } = heldPool();
    const work = vi.fn(async () => 'work done');

    const transaction = database.transaction(work);
    const outcome = expect(transaction).rejects.toMatchObject({
      cause: { message: 'no new transactions' },
    });
    await settle();
    sent[0]!.refuse(new Error('no new transactions'));
    await settle();
    sent[1]!.answer();
    await outcome;

    expect(textsOf(sent)).toEqual(['begin', 'rollback']);
    expect(work).not.toHaveBeenCalled();
  });

  it('closes the connection when its transaction could not be ended', async () => {
    const { database, sent, client } = heldPool();

    const transaction = database.transaction(async () => 'work done');
    const outcome = expect(transaction).rejects.toThrow();
    await settle();
    sent[0]!.answer();
    await settle();
    sent[1]!.refuse(new Error('connection lost'));
    await outcome;

    expect(textsOf(sent)).toEqual(['begin', 'commit']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
});
