import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { incrementWithExpiryOnFirst } from '@/shared/utils/infrastructure/redis-counter.util.js';
import {
  type MetaAccountRefusal,
  readMetaAccountRefusal,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX,
  CHANNEL_ACCOUNT_REFUSAL_COUNT_TTL_SECONDS,
  CHANNEL_ACCOUNT_REFUSALS_IN_A_ROW_MAX,
} from './channel-account.constants.js';

/** `app:channel_account:refusals_in_a_row:<cha_…>` — ioredis prepends the deployment prefix. */
function refusalCountKey(channelAccountPublicId: string): string {
  return `${CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX}:${channelAccountPublicId}`;
}

/**
 * What one failed call on an account's own id did to its refusals in a row.
 *
 * @remarks
 * Notes: a value of {@link countChannelAccountRefusal}; nothing is stored but the count.
 */
export interface ChannelAccountRefusalCount {
  /** The refusals in a row, this one included; `null` when it does not count, or was not counted. */
  refusalsInARow: number | null;
  /** Meta's answer when the limit is reached — the caller stops the account with it — else `null`. */
  stopRefusal: MetaAccountRefusal | null;
}

/**
 * Counts one failed Meta call on an account's own id toward the
 * {@link CHANNEL_ACCOUNT_REFUSALS_IN_A_ROW_MAX} refusals in a row that stop the account — one count
 * for the webhook subscription check, the account set-up, the insights snapshot and the daily
 * profile check.
 *
 * @remarks
 * - **Algorithm:** only Meta's refusal of the account itself counts ({@link readMetaAccountRefusal});
 *   any other failure answers without touching Redis. One atomic `INCR` (its expiry set on the first),
 *   so two jobs at once get two different numbers. At the limit **or above it** the answer carries
 *   `stopRefusal`: a stop that failed on the way is finished by the next refusal.
 * - **Failure modes:** fails open — a Redis error is logged
 *   (`app.channel_account.refusal_count.failed`), the refusal is not counted and the account goes on.
 * - **Side effects:** one Redis key per refused account; a warning when the limit is reached.
 * - **Notes:** the count is a hint, so it lives in Redis and not in Postgres: the stop itself is the
 *   account's `connection_status`, which the guarded break writes, and a lost count costs at most
 *   three more calls. Every call Meta refused is one refusal, a job's second run included. Call it
 *   outside any unit of work, and never for a call about a post, a story, a comment or a person.
 */
export async function countChannelAccountRefusal({
  channelAccountPublicId,
  error,
}: {
  channelAccountPublicId: string;
  error: unknown;
}): Promise<ChannelAccountRefusalCount> {
  const refusal = readMetaAccountRefusal(error);
  if (refusal === null) return { refusalsInARow: null, stopRefusal: null };
  let refusalsInARow: number;
  try {
    refusalsInARow = await incrementWithExpiryOnFirst({
      redis: redisConnection,
      key: refusalCountKey(channelAccountPublicId),
      ttlSeconds: CHANNEL_ACCOUNT_REFUSAL_COUNT_TTL_SECONDS,
    });
  } catch (redisError) {
    logger.warn(
      { error_name: (redisError as Error | null)?.name, channelAccountPublicId },
      'app.channel_account.refusal_count.failed',
    );
    return { refusalsInARow: null, stopRefusal: null };
  }
  if (refusalsInARow < CHANNEL_ACCOUNT_REFUSALS_IN_A_ROW_MAX) {
    return { refusalsInARow, stopRefusal: null };
  }
  logger.warn(
    { channelAccountPublicId, refusalsInARow, ...refusal },
    'app.channel_account.refusal_limit_reached',
  );
  return { refusalsInARow, stopRefusal: refusal };
}

/**
 * Sets an account's refusals in a row back to 0: Meta answered a call on the account, or its owner
 * connected it again.
 *
 * @remarks
 * - **Algorithm:** one `DEL`.
 * - **Failure modes:** fails open — a Redis error is logged
 *   (`app.channel_account.refusal_count.clear_failed`); the next good answer clears it.
 * - **Side effects:** the account's Redis key is gone.
 * - **Notes:** a refusal of the old login that lands after a reconnect counts as the first of the
 *   new one, never as its third.
 */
export async function clearChannelAccountRefusals({
  channelAccountPublicId,
}: {
  channelAccountPublicId: string;
}): Promise<void> {
  try {
    await redisConnection.del(refusalCountKey(channelAccountPublicId));
  } catch (error) {
    logger.warn(
      { error_name: (error as Error | null)?.name, channelAccountPublicId },
      'app.channel_account.refusal_count.clear_failed',
    );
  }
}
