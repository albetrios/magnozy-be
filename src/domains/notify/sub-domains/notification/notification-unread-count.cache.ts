import {
  invalidateTombstonedCacheEntry,
  populateTombstonedCacheEntry,
  readTombstonedCacheEntry,
} from '@/infrastructure/cache/redis-tombstone-cache.util.js';
import { recordReadCacheRequest } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import {
  CACHE_INVALIDATION_TOMBSTONE_TTL_SECONDS,
  NOTIFICATION_UNREAD_COUNT_CACHE_TTL_SECONDS,
} from '@/shared/constants/ttl.constants.js';

/** Logical key prefix. ioredis prepends the deployment prefix; never include it here. */
const UNREAD_COUNT_CACHE_PREFIX = 'notify:unread-count';

/** Metric label and log-event namespace for this cache. */
const UNREAD_COUNT_CACHE_NAME = 'notify_unread_count';

/**
 * Keyed on the USER alone; the value carries the team the count was taken in.
 *
 * @remarks
 * The count is per open team (bug 31): the person's unread notices of the team in the signed
 * `org` claim, plus the ones with no team. One key per user keeps every invalidation site
 * (mark-read, delete, the invite fan-out, the enqueue clean-up) a single tombstone by user id,
 * so the team lives in the value instead — {@link encodeUnreadCountCacheValue} — and a count
 * read for another team is a miss, never served.
 */
function buildUnreadCountCacheKey(userPublicId: string): string {
  return `${UNREAD_COUNT_CACHE_PREFIX}:${userPublicId}`;
}

/** Stands in for "no open team" in a cached value; a public id never equals it. */
const NO_TEAM_MARKER = '-';

/**
 * Builds the cached value `<team>:<count>` for one team's count.
 *
 * @remarks
 * - **Notes:** the team is the open team's public id, or {@link NO_TEAM_MARKER} when none is open.
 *   Public ids hold no `:`, so the last `:` always splits team from count.
 */
function encodeUnreadCountCacheValue({
  organizationPublicId,
  count,
}: {
  organizationPublicId: string | null;
  count: number;
}): string {
  return `${organizationPublicId ?? NO_TEAM_MARKER}:${count}`;
}

/**
 * Reads a cached value back for one team: the count when it was taken in that team, else `null`.
 *
 * @remarks
 * - **Notes:** a value from another team, an old team-less value (`"3"`) and any count that is not a
 *   whole number (an empty one included — `Number('')` is 0) are all misses, so the caller recounts in Postgres rather than trusting them.
 */
function decodeUnreadCountCacheValue({
  cached,
  organizationPublicId,
}: {
  cached: string | null;
  organizationPublicId: string | null;
}): number | null {
  if (cached === null) return null;
  const separatorIndex = cached.lastIndexOf(':');
  if (separatorIndex === -1) return null;
  if (cached.slice(0, separatorIndex) !== (organizationPublicId ?? NO_TEAM_MARKER)) return null;
  const countText = cached.slice(separatorIndex + 1);
  return /^\d+$/.test(countText) ? Number(countText) : null;
}

/**
 * Returns the cached unread-notification count for a user in the open team, or `null` on a miss.
 *
 * @remarks
 * - **Algorithm:** one Redis `GET` through the tombstone protocol; a non-numeric payload is
 *   treated as a miss rather than trusted, and so is a count taken in another team (bug 31).
 * - **Failure modes:** Redis errors surface as a miss (logged by the shared util), so the caller
 *   falls through to Postgres. Never throws into the read path.
 * - **Side effects:** increments `read_cache_requests_total{cache="notify_unread_count"}`.
 * - **Notes:** the caller MUST already have authenticated and narrowed the scope — this cache
 *   sits outside RLS, so reading it before authorization would hand one user another's count.
 */
export async function getCachedUnreadNotificationCount({
  userPublicId,
  organizationPublicId,
}: {
  userPublicId: string;
  organizationPublicId: string | null;
}): Promise<number | null> {
  const cached = await readTombstonedCacheEntry({
    key: buildUnreadCountCacheKey(userPublicId),
    metricName: UNREAD_COUNT_CACHE_NAME,
  });
  const count = decodeUnreadCountCacheValue({ cached, organizationPublicId });
  recordReadCacheRequest({
    cache: UNREAD_COUNT_CACHE_NAME,
    result: count === null ? 'miss' : 'hit',
  });
  return count;
}

/**
 * Caches a freshly computed unread count, tagged with the team it was counted in.
 *
 * @remarks
 * - **Algorithm:** `SET … EX … NX` via the shared protocol, so a racing invalidation wins over a
 *   populate that computed its value before the write committed.
 * - **Failure modes:** swallowed — the caller already has the number to return.
 * - **Side effects:** one short-lived Redis key.
 * - **Notes:** TTL is {@link NOTIFICATION_UNREAD_COUNT_CACHE_TTL_SECONDS}. It is a backstop, not
 *   the invalidation strategy: two writers move this count without naming a user — the retention
 *   sweep (deletes by `created_at`) and the enqueue-rollback delete (knows only a row id) — and
 *   the TTL is what bounds staleness from those. Because the write is `NX`, a value already held
 *   for another team stays until it expires or is tombstoned; the other team just misses until then.
 */
export async function setCachedUnreadNotificationCount({
  userPublicId,
  organizationPublicId,
  count,
}: {
  userPublicId: string;
  organizationPublicId: string | null;
  count: number;
}): Promise<void> {
  await populateTombstonedCacheEntry({
    key: buildUnreadCountCacheKey(userPublicId),
    value: encodeUnreadCountCacheValue({ organizationPublicId, count }),
    ttlSeconds: NOTIFICATION_UNREAD_COUNT_CACHE_TTL_SECONDS,
    metricName: UNREAD_COUNT_CACHE_NAME,
  });
}

/**
 * Invalidates one user's cached unread count. Call AFTER the write commits.
 *
 * @remarks
 * - **Algorithm:** writes a tombstone rather than deleting, so an in-flight read cannot reinstate
 *   the pre-write count. The tombstone lives {@link CACHE_INVALIDATION_TOMBSTONE_TTL_SECONDS},
 *   NOT the cache TTL — it only has to outlive that racing read's `SET … NX`, and holding the key
 *   cold for a full minute after every mark-read would penalise exactly the users who are using
 *   the app.
 * - **Failure modes:** swallowed and logged; the stale count then expires with the TTL. A wrong
 *   badge for up to a minute is a cosmetic fault, not a security one — which is why this does not
 *   escalate to Sentry the way a permission-cache invalidation failure does.
 * - **Side effects:** one short-lived Redis key.
 * - **Notes:** every path that changes `is_read` or removes a row for a KNOWN user calls this —
 *   mark-read, mark-all-read, delete (only when a row actually went; a 404 changes no count, and
 *   tombstoning on one would let a caller cold-start their own cache by deleting ids that do not
 *   exist), the invite-accepted producer, per recipient, after its transaction commits, and the
 *   post-commit dispatch's clean-up of a notification whose enqueue failed. User
 *   offboarding deliberately does NOT: it revokes every session first, and a revoked bearer is
 *   refused by the session-token tombstone, so no request can reach this cache to read the entry.
 */
export async function invalidateCachedUnreadNotificationCount(userPublicId: string): Promise<void> {
  await invalidateTombstonedCacheEntry({
    key: buildUnreadCountCacheKey(userPublicId),
    ttlSeconds: CACHE_INVALIDATION_TOMBSTONE_TTL_SECONDS,
    metricName: UNREAD_COUNT_CACHE_NAME,
  });
}

/**
 * Invalidates several users at once — the invite-accepted fan-out.
 *
 * @remarks
 * - **Algorithm:** one tombstone per recipient, issued concurrently. Bounded by the notification
 *   fan-out itself (an organization's `membership:create` holders), so no chunking is needed.
 * - **Failure modes:** individually swallowed; one unreachable key does not stop the rest.
 * - **Side effects:** one short-lived Redis key per recipient.
 */
export async function invalidateCachedUnreadNotificationCounts(
  userPublicIds: readonly string[],
): Promise<void> {
  await Promise.all(userPublicIds.map(invalidateCachedUnreadNotificationCount));
}
