import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { INSTAGRAM_MEDIA_UNANSWERED_THROTTLE_TTL_SECONDS } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/** Logical key prefix. ioredis prepends the deployment prefix; never include it here. */
const UNANSWERED_MEDIA_PREFIX = 'app:instagram_media_unanswered';

/** The posts of one account a refresh by id asks about. */
interface InstagramMediaUnansweredInput {
  /** `cha_…` — from the account row the access check read, not the path. */
  channelAccountPublicId: string;
  instagramMediaIds: readonly string[];
}

/** `app:instagram_media_unanswered:<channel account>:<Instagram media id>`. */
function buildUnansweredKey({
  channelAccountPublicId,
  instagramMediaId,
}: {
  channelAccountPublicId: string;
  instagramMediaId: string;
}): string {
  return `${UNANSWERED_MEDIA_PREFIX}:${channelAccountPublicId}:${instagramMediaId}`;
}

/**
 * The ids Instagram may be asked about: those it did not leave unanswered in the last day
 * ({@link rememberUnansweredMedia}).
 *
 * @remarks
 * - **Algorithm:** one `MGET`, a key per id; only a key's presence matters.
 * - **Failure modes:** a Redis error returns every id — Instagram is then asked once more than needed.
 *   Logged at `warn`, never thrown.
 * - **Side effects:** none.
 * - **Notes:** not a cache — nothing is ever answered from it. A post that was deleted, or never was the
 *   account's, would otherwise cost an Instagram call on every open of a page that names it.
 */
export async function withoutUnansweredMedia({
  channelAccountPublicId,
  instagramMediaIds,
}: InstagramMediaUnansweredInput): Promise<string[]> {
  if (instagramMediaIds.length === 0) return [];
  try {
    const marks = await redisConnection.mget(
      instagramMediaIds.map((instagramMediaId) =>
        buildUnansweredKey({ channelAccountPublicId, instagramMediaId }),
      ),
    );
    return instagramMediaIds.filter((_, index) => marks[index] === null);
  } catch (error) {
    logger.warn(
      { error, channelAccountPublicId },
      'instagram_media.unanswered_throttle.get.failed',
    );
    return [...instagramMediaIds];
  }
}

/**
 * Remembers for a day that Instagram answered nothing for these ids.
 *
 * @remarks
 * - **Algorithm:** `SET <key> 1 EX <a day>` per id, in one pipeline.
 * - **Failure modes:** a Redis error is logged at `warn` and swallowed — the ids are asked about again.
 * - **Side effects:** one Redis key per id.
 * - **Notes:** Refresh does not read these marks: it reads the whole list, not single posts.
 */
export async function rememberUnansweredMedia({
  channelAccountPublicId,
  instagramMediaIds,
}: InstagramMediaUnansweredInput): Promise<void> {
  if (instagramMediaIds.length === 0) return;
  try {
    const pipeline = redisConnection.pipeline();
    for (const instagramMediaId of instagramMediaIds) {
      pipeline.set(
        buildUnansweredKey({ channelAccountPublicId, instagramMediaId }),
        '1',
        'EX',
        INSTAGRAM_MEDIA_UNANSWERED_THROTTLE_TTL_SECONDS,
      );
    }
    await pipeline.exec();
  } catch (error) {
    logger.warn(
      { error, channelAccountPublicId },
      'instagram_media.unanswered_throttle.set.failed',
    );
  }
}
