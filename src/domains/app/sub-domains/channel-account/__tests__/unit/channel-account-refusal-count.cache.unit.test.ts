import { beforeEach, describe, expect, it, vi } from 'vitest';

const { redisConnection, counts } = vi.hoisted(() => {
  const store = new Map<string, number>();
  return {
    counts: store,
    redisConnection: {
      // The increment-with-expiry script: `EVAL script 1 key ttl`.
      eval: vi.fn(async (_script: string, _keyCount: number, key: string, _ttl: string) => {
        const next = (store.get(key) ?? 0) + 1;
        store.set(key, next);
        return next;
      }),
      del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
    },
  };
});

vi.mock('@/infrastructure/cache/redis.client.js', () => ({ redisConnection }));
vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import {
  clearChannelAccountRefusals,
  countChannelAccountRefusal,
} from '@/domains/app/sub-domains/channel-account/channel-account-refusal-count.cache.js';
import {
  MetaGraphApiError,
  readMetaGraphErrorResponse,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * The refusals in a row of one account, Redis stubbed: what counts, when the limit is reached, and
 * that a Redis failure never stops an account.
 */

const ACCOUNT_PUBLIC_ID = 'cha_acmeshop00000000000001';
const KEY = `${CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX}:${ACCOUNT_PUBLIC_ID}`;

function metaAnswer({ httpStatus, error }: { httpStatus: number; error: Record<string, unknown> }) {
  return readMetaGraphErrorResponse({
    httpStatus,
    body: JSON.stringify({ error }),
    retryAfterHeader: null,
  });
}

const accountRefused = () =>
  metaAnswer({ httpStatus: 400, error: { message: 'Gone.', code: 100, error_subcode: 33 } });

const count = (error: unknown) =>
  countChannelAccountRefusal({ channelAccountPublicId: ACCOUNT_PUBLIC_ID, error });

beforeEach(() => {
  vi.clearAllMocks();
  counts.clear();
});

describe('countChannelAccountRefusal', () => {
  it('counts 1, 2, and at 3 answers what stops the account; a later one answers it again', async () => {
    await expect(count(accountRefused())).resolves.toEqual({
      refusalsInARow: 1,
      stopRefusal: null,
    });
    await expect(count(accountRefused())).resolves.toEqual({
      refusalsInARow: 2,
      stopRefusal: null,
    });
    const stopRefusal = { httpStatus: 400, code: 100, subcode: 33 };
    await expect(count(accountRefused())).resolves.toEqual({ refusalsInARow: 3, stopRefusal });
    // The stop that failed on the way (a database error) is finished by the next refusal.
    await expect(count(accountRefused())).resolves.toEqual({ refusalsInARow: 4, stopRefusal });
  });

  it('keeps the count seven days from the first refusal', async () => {
    await count(accountRefused());
    expect(redisConnection.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      KEY,
      String(7 * 24 * 60 * 60),
    );
  });

  it.each([
    ['an outage', metaAnswer({ httpStatus: 500, error: { message: 'Unknown error.', code: 2 } })],
    ['a throttle', metaAnswer({ httpStatus: 429, error: { message: 'Too many.', code: 4 } })],
    ['a refused token', metaAnswer({ httpStatus: 400, error: { message: 'Token.', code: 190 } })],
    ['a permission', metaAnswer({ httpStatus: 403, error: { message: 'No.', code: 10 } })],
    [
      'a request Meta does not take (code 100 alone)',
      metaAnswer({ httpStatus: 400, error: { message: 'Metric.', code: 100 } }),
    ],
    [
      'a timeout',
      new MetaGraphApiError({
        errorClass: 'outage',
        category: 'timeout',
        fallbackMessage: 'Instagram call failed: outage (timeout)',
      }),
    ],
    ['our own failure', new Error('Unsupported state or unable to authenticate data')],
  ])('%s never counts and never reaches Redis', async (_name, error) => {
    await expect(count(error)).resolves.toEqual({ refusalsInARow: null, stopRefusal: null });
    expect(redisConnection.eval).not.toHaveBeenCalled();
  });

  it('a Redis failure counts nothing and stops nothing — logged', async () => {
    redisConnection.eval.mockRejectedValue(new Error('connection is closed'));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(count(accountRefused())).resolves.toEqual({
        refusalsInARow: null,
        stopRefusal: null,
      });
    }
    expect(logger.warn).toHaveBeenCalledWith(
      { error_name: 'Error', channelAccountPublicId: ACCOUNT_PUBLIC_ID },
      'app.channel_account.refusal_count.failed',
    );
  });
});

describe('clearChannelAccountRefusals', () => {
  it('starts the count again at 0', async () => {
    counts.set(KEY, 2);
    await clearChannelAccountRefusals({ channelAccountPublicId: ACCOUNT_PUBLIC_ID });
    expect(counts.has(KEY)).toBe(false);
  });

  it('never throws when Redis is down — logged', async () => {
    redisConnection.del.mockRejectedValue(new Error('connection is closed'));
    await expect(
      clearChannelAccountRefusals({ channelAccountPublicId: ACCOUNT_PUBLIC_ID }),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { error_name: 'Error', channelAccountPublicId: ACCOUNT_PUBLIC_ID },
      'app.channel_account.refusal_count.clear_failed',
    );
  });
});
