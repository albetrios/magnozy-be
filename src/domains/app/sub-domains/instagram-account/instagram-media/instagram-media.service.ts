import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  RedisLockUnavailableError,
  withRedisLock,
} from '@/infrastructure/cache/redis-lock.util.js';
import { CircuitBreakerOpenError } from '@/infrastructure/resilience/circuit-breaker.js';
import { NotFoundError, ServiceUnavailableError } from '@/shared/errors/index.js';
import { MILLISECONDS_PER_SECOND } from '@/shared/constants/ttl.constants.js';
import { parseListCursor } from '@/shared/utils/http/pagination.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { assertTeamOrganization } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  type InstagramMediaCollaboratorGraphItem,
  type InstagramMediaGraphItem,
  type MetaGraphUsageRecorder,
  assertInstagramConfigured,
  listInstagramCollaborativeMedia,
  listInstagramMedia,
  listInstagramMediaCollaborators,
  listInstagramStories,
  listInstagramTaggedMedia,
  type InstagramTaggedMediaGraphItem,
  readAnswerCount,
  readAnswerId,
  readAnswerText,
  readInstagramMediaItemsByIds,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  MetaGraphApiError,
  buildMetaGraphMalformedAnswerError,
  describeMetaGraphError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { isMetaTokenRefused } from '@/domains/app/sub-domains/channel-connection/channel-connection-error.util.js';
import { readChannelConnectionListCacheGeneration } from '@/domains/app/sub-domains/channel-connection/channel-connection-list-cache-generation.cache.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramAccountReadAccess } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import {
  instagramNotConnectedConflictError,
  metaGraphCircuitOpenError,
  instagramReconnectRequiredError,
  instagramUnavailableError,
} from '@/domains/app/sub-domains/instagram-account/instagram-account-error.util.js';
import {
  INSTAGRAM_COLLABORATOR_MEDIA_PRODUCT_TYPES,
  INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS,
  INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES,
  INSTAGRAM_MEDIA_IDS_REFRESH_MAX_META_CALLS,
  INSTAGRAM_MEDIA_PAGE_SIZE,
  INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES,
  INSTAGRAM_MEDIA_REFRESH_MIN_SECONDS,
  INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH,
} from './instagram-media.constants.js';
import {
  type InstagramPickerList,
  getCachedInstagramPickerPage,
  setCachedInstagramPickerPage,
} from './instagram-media-picker.cache.js';
import {
  rememberUnansweredMedia,
  withoutUnansweredMedia,
} from './instagram-media-unanswered.throttle.js';
import type {
  InstagramMediaCommentWatchValues,
  InstagramMediaRepository,
  InstagramMediaRow,
  InstagramMediaValues,
} from './instagram-media.repository.js';
import {
  readInstagramMediaCollaborators,
  readInstagramMediaProductType,
  readInstagramMediaType,
  readInstagramTimestamp,
  serializeInstagramCollaborativeMediaItem,
  serializeInstagramMediaItem,
  serializeInstagramStory,
  serializeStoredInstagramMediaItem,
} from './instagram-media.serializer.js';
import type {
  InstagramCollaborativeMediaItemOutput,
  InstagramMediaByIdsInput,
  InstagramMediaConnectionBreakPort,
  InstagramMediaItemOutput,
  InstagramMediaListInput,
  InstagramMediaPage,
  InstagramMediaPostListInput,
  InstagramMediaRefreshInput,
  InstagramMediaRefreshOutput,
  InstagramMediaUpsertInput,
  InstagramMediaUsagePort,
  InstagramStoredMediaTarget,
  InstagramStoryOutput,
} from './instagram-media.types.js';
import { serverNow } from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * What one live Meta read needs: the account's Instagram user id, its connection's encrypted token
 * and the connection's usage recorder (MD2; `undefined` when the connection is gone).
 */
interface InstagramLiveReadTarget {
  instagramUserId: string;
  encryptedAccessToken: string;
  recordUsage: MetaGraphUsageRecorder | undefined;
}

/**
 * A live read opened by the access check (IM7: before the cache): the account's read access and its
 * connection's token, known to be present.
 */
interface InstagramLiveReadSession {
  access: InstagramAccountReadAccess;
  encryptedAccessToken: string;
}

/** What every live read needs of its caller: whose account, in whose scope, under which request id. */
type InstagramLiveReadInput = Pick<
  InstagramMediaListInput,
  'scope' | 'channelAccountPublicId' | 'requestId'
>;

/** One page of Instagram's own post list, as it sent it. */
interface InstagramLivePostPage {
  mediaItems: InstagramMediaGraphItem[];
  /** Instagram's cursor of the next page; `null` on the last. */
  nextCursor: string | null;
  /** Older posts are left to read. */
  hasOlder: boolean;
  /** Meta refused to list the posts with their collaborators: they were read one by one (IM2). */
  isCollaboratorsExpansionRefused: boolean;
  /** The items say who collaborated; `false` when a stored post must keep its own collaborators. */
  isCollaboratorsRead: boolean;
}

/** A stretch of Instagram's post list, newest first without a hole, ready to store. */
interface InstagramPostStretch {
  posts: InstagramMediaValues[];
  /** The publish time the stretch reaches back to; `null` when it holds no post. */
  oldestAt: Date | null;
  /** Older posts are left to read — also when no page held a post and Instagram still names a next one. */
  hasOlder: boolean;
  isCollaboratorsExpansionRefused: boolean;
  isCollaboratorsRead: boolean;
  /** The pages of Instagram's list it took: more than one only behind a page without a post. */
  pagesRead: number;
}

/** The account as a post list read found it, and the stored page — `null` when its posts were never read. */
interface InstagramStoredPostPage {
  session: InstagramLiveReadSession;
  page: { posts: InstagramMediaRow[]; nextCursor: string | null } | null;
}

/**
 * How long one read of an account's posts may hold the account's lock: past its Meta calls. How long
 * another read of the same account waits for it.
 */
const POSTS_READ_LOCK_TTL_SECONDS = 60;
const POSTS_READ_LOCK_WAIT_MS = 15_000;

/** Whether a post picker item matches the optional filters (IM4). */
function matchesPostFilters({
  item,
  input,
}: {
  item: InstagramMediaItemOutput;
  input: InstagramMediaPostListInput;
}): boolean {
  return (
    (input.kind === undefined || item.kind === input.kind) &&
    (input.mediaType === undefined || item.media_type === input.mediaType)
  );
}

/** Maps a post as Instagram sent it onto the stored row's values (IA17). */
function toInstagramMediaValues({
  channelAccount,
  mediaItem,
}: {
  channelAccount: ChannelAccountKey;
  mediaItem: InstagramMediaGraphItem;
}): InstagramMediaValues {
  const instagramMediaId = readAnswerId(mediaItem.id);
  if (instagramMediaId === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: 'the media read', missing: 'id' });
  }
  const publishedAt = readInstagramTimestamp(mediaItem.timestamp);
  if (publishedAt === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: 'the media read', missing: 'timestamp' });
  }
  const graphData = mediaItem as unknown as Record<string, unknown>;
  const isCommentEnabled = graphData.is_comment_enabled;
  const shortcode = readAnswerText(graphData.shortcode);
  return {
    ...channelAccount,
    instagramMediaId,
    // Meta documents no shortcode length: one longer than the column is dropped, not a failed save.
    shortcode:
      shortcode !== null && shortcode.length <= INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH
        ? shortcode
        : null,
    mediaType: readInstagramMediaType(mediaItem.media_type),
    mediaProductType: readInstagramMediaProductType(mediaItem.media_product_type),
    caption: readAnswerText(mediaItem.caption),
    mediaUrl: readAnswerText(mediaItem.media_url),
    thumbnailUrl: readAnswerText(mediaItem.thumbnail_url),
    permalink: readAnswerText(mediaItem.permalink),
    publishedAt,
    commentsCount: readAnswerCount(mediaItem.comments_count) ?? 0,
    likeCount: readAnswerCount(mediaItem.like_count) ?? 0,
    isCommentEnabled: typeof isCommentEnabled === 'boolean' ? isCommentEnabled : undefined,
    graphData: { ...graphData },
    collaborators: readInstagramMediaCollaborators(mediaItem.collaborators?.data),
  };
}

/** {@link toInstagramMediaValues} for a page, without an item that has no id or no readable time. */
function toStorableMediaValues({
  channelAccount,
  mediaItems,
}: {
  channelAccount: ChannelAccountKey;
  mediaItems: readonly InstagramMediaGraphItem[];
}): InstagramMediaValues[] {
  return mediaItems.flatMap((mediaItem) => {
    try {
      return [toInstagramMediaValues({ channelAccount, mediaItem })];
    } catch {
      return [];
    }
  });
}

/** Whether the stored posts cannot answer the page yet: never read, or short while older ones are unread. */
function isLiveReadNeeded({
  stored,
  limit,
}: {
  stored: InstagramStoredPostPage;
  limit: number;
}): boolean {
  if (stored.page === null) return true;
  return (
    stored.session.access.account.media_synced_back_to !== null && stored.page.posts.length < limit
  );
}

/** The refresh's answer (`POST …/media/refresh`). */
function toRefreshOutput({
  access,
  refreshedAt,
  addedCount,
}: {
  access: InstagramAccountReadAccess;
  /** When this refresh read the newest posts; `undefined` when it read nothing. */
  refreshedAt?: Date | null;
  addedCount?: number;
}): InstagramMediaRefreshOutput {
  return {
    channel_account_id: access.account.public_id,
    refreshed_at: (refreshedAt ?? access.account.media_synced_at)?.toISOString() ?? null,
    is_from_instagram: refreshedAt !== undefined,
    added_count: addedCount ?? 0,
  };
}

/**
 * The Instagram media service (routes-final § 2.C): the post picker of one named account, answered
 * from the stored posts and read from Meta only by Refresh, or where the stored list does not reach
 * yet; the story picker, read live from Meta through sub-domain 1's client with the connection's token
 * (routes 13–14, IA15); and the stored posts (`app.instagram_media`, IA17) with their missed-comment watch
 * and a Live's end (D40), which sub-domains 4–6 write through it.
 *
 * @remarks
 * Algorithm:
 * - The post list (route 13) is one read of `app.instagram_media`: the posts Instagram's own list held
 *   when it was last read (`listed_at`). Two times on the account say how much of it was read:
 *   `media_synced_at` (the newest posts) and `media_synced_back_to` (how far back). An account whose
 *   posts were never read reads its newest 50 once, by itself; a page past `media_synced_back_to` reads
 *   the 50 before it. {@link InstagramMediaService.refreshMedia} reads the newest again.
 * - A live read works in three steps (2.10): the named account, its connection's status and token in
 *   one unit of work ({@link InstagramAccountService.findAccountReadAccess} — the team check, the
 *   account), then — that unit closed — one Meta call, then on Meta's code 190 the connection's break
 *   (MC11, through {@link InstagramMediaConnectionBreakPort}) in a new unit of work. Never a Meta
 *   call inside a database context.
 * - Before each page's call, the account's Meta pace from the connection's usage (the account's
 *   Instagram user id and its business — the senders' one read, change-instagram-ux-polish MD3):
 *   `wait` (≥ 95 %) answers without a call; `slow` still reads, so DMs keep their pace rules. Each
 *   call passes the connection's usage recorder (MD2) — routes 13, 14 and 181 (through the mention
 *   service) all read here.
 * - The live lists page with Meta's own cursor: `limit` passed on, `after` passed back, `next` only
 *   when Meta has a next page; no total. The post list pages with this API's own cursor.
 * - A read of the posts (feat-instagram-collabs-and-media IM1–IM5) asks for each post's collaborators
 *   when the connection holds `pages_read_engagement`, and falls back to one paced, fail-open read per
 *   post when Meta refuses that expansion.
 * - Route 14 and the collaborative-media list (IM6) are cached 60 s (IM7): the access check first, then
 *   the cache keyed with the connection's list-cache generation (CC4), then the pace and Meta, then the
 *   cache write. A generation Redis cannot read means no cache (fail-open).
 * - One read of an account's posts at a time (a Redis lock): a second one waits, then finds the posts
 *   stored.
 *
 * Failure modes:
 * - `404 team_organization_required` (a personal organization), `404 channel_account_not_found`
 *   (another organization's, a revoked or a non-Instagram account), `404 instagram_reconnect_required`
 *   (the account or its connection is `error` — no call — or Meta refused the token or a
 *   permission), `503 instagram_unavailable` with `Retry-After` (Meta down, failing, throttling, its
 *   circuit open, its post list without a post where there must be some, or the account's Meta pace
 *   saying wait — MD3), `503 instagram_not_configured` (the
 *   app settings unset) — 2.C.9. A usage read that fails is logged and the read goes on (fail open).
 *   While Meta fails, the stored posts are still listed; only a page that has none answers the `503`.
 *
 * Side effects:
 * - A read of the posts stores every post it read (fix-lane-two D35, which changes 2.C.10 and AC-4.3
 *   for posts: a `specific` post the team picks passes go-live's stored-post check) and takes the ones
 *   Instagram no longer lists out of the list; the story picker stores the stories it read
 *   (fix-instagram-flow-tests S-TRIG-42) — the connection's usage from Meta's
 *   answer is recorded (MD2); a refused token breaks the connection and its accounts. {@link InstagramMediaService.upsertFromInstagram},
 *   {@link InstagramMediaService.updateCommentWatch}, {@link InstagramMediaService.recordLiveEnded}
 *   and {@link InstagramMediaService.deleteForAccount} write `app.instagram_media`.
 *
 * Notes:
 * - The token stays ciphertext here: the Meta client decrypts it right before its call.
 * - The 60 s picker cache (IM7, C-D11) supersedes IA16's "no read cache"; the tagged-media read
 *   (route 181) stays live. Errors and `503`s are never cached.
 */
export class InstagramMediaService {
  constructor(
    private readonly mediaRepository: InstagramMediaRepository,
    private readonly accountService: Pick<InstagramAccountService, 'findAccountReadAccess'>,
    private readonly connectionBreakPort: InstagramMediaConnectionBreakPort,
    private readonly usagePort: InstagramMediaUsagePort,
    private readonly organizationService: Pick<
      OrganizationService,
      'requireOrganizationByPublicId'
    >,
  ) {}

  /**
   * One page of the named account's posts and reels, newest first, from the stored posts (route 13) —
   * with each post's collaborators and the optional `kind` / `media_type` filters
   * (feat-instagram-collabs-and-media IM1–IM5).
   *
   * @remarks
   * Algorithm: one unit of work — the access check and the page. Instagram is read only when the stored
   * posts cannot answer: the account's posts were never read (its newest 50, once), or the page is short
   * and `media_synced_back_to` says older posts are unread (the 50 before it; up to
   * {@link INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES} reads for a filtered page). Each such read stores what
   * it read ({@link InstagramMediaService.readMorePosts}); then the page is read again. An `after` that
   * is not this API's own cursor is Instagram's, held by a page opened before posts came from the
   * database: {@link InstagramMediaService.listMediaAtInstagramCursor} answers it. Failure modes: as the
   * class lists; a `503` of a read for older posts answers the stored part of the page, with a next page.
   * Side effects: none when the stored posts answer; else those of the read.
   */
  async listMedia(
    input: InstagramMediaPostListInput,
  ): Promise<InstagramMediaPage<InstagramMediaItemOutput>> {
    if (input.after !== undefined && parseListCursor(input.after) === null) {
      return this.listMediaAtInstagramCursor({ ...input, after: input.after });
    }
    const isFiltered = input.kind !== undefined || input.mediaType !== undefined;
    const maximumReads = isFiltered ? INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES : 1;
    let stored = await this.readStoredPostPage(input);
    for (let read = 0; read < maximumReads; read += 1) {
      if (!isLiveReadNeeded({ stored, limit: input.limit })) break;
      try {
        await this.readMorePosts({ input, seen: stored.session.access });
      } catch (error) {
        const isStoredPartShown =
          error instanceof ServiceUnavailableError && (stored.page?.posts.length ?? 0) > 0;
        if (isStoredPartShown) break;
        throw error;
      }
      stored = await this.readStoredPostPage(input);
    }
    const { access } = stored.session;
    return {
      items: (stored.page?.posts ?? []).map((post) =>
        serializeStoredInstagramMediaItem({
          post,
          isCollaboratorsAccessGranted: access.isCollaboratorsAccessGranted,
        }),
      ),
      limit: input.limit,
      nextCursor: stored.page?.nextCursor ?? null,
    };
  }

  /**
   * The named account's stored posts with these Instagram media ids, newest first — the pictures of the
   * posts a page already names, in one read however far down the list they are.
   *
   * @remarks
   * Algorithm: one unit of work — the access check and one read by the ids. A post that is not stored,
   * that Instagram reported gone, or that is a story is left out. Failure modes: the `404`s the class
   * lists. Side effects: none — never Instagram; a page asks for a missing or ended picture with
   * {@link InstagramMediaService.refreshMedia}.
   */
  async listMediaByIds({
    scope,
    channelAccountPublicId,
    instagramMediaIds,
  }: InstagramMediaByIdsInput): Promise<InstagramMediaPage<InstagramMediaItemOutput>> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const { access } = await this.openLiveRead({ scope, channelAccountPublicId });
        const posts = await this.mediaRepository.listPostsByInstagramMediaIds({
          ...access.channelAccount,
          instagramMediaIds,
        });
        return {
          items: posts
            .filter((post) => post.unavailable_at === null)
            .map((post) =>
              serializeStoredInstagramMediaItem({
                post,
                isCollaboratorsAccessGranted: access.isCollaboratorsAccessGranted,
              }),
            ),
          limit: instagramMediaIds.length,
          nextCursor: null,
        };
      },
    });
  }

  /**
   * Reads the named account's posts from Instagram now and stores them (`POST …/media/refresh`): the
   * newest ones, or only the named ones whose stored copy is missing or whose links ended.
   *
   * @remarks
   * Algorithm: the team check, then one read of the account's posts at a time (a Redis lock).
   * - Without ids ({@link InstagramMediaService.readNewestPosts}): the newest posts, page after page
   *   until they meet what the last read had. Within {@link INSTAGRAM_MEDIA_REFRESH_MIN_SECONDS} of that
   *   read — a double click, a second tab that waited for the lock — the stored answer, no call.
   * - With ids ({@link InstagramMediaService.readPostsByIds}): the ones that need it, in as few calls as
   *   possible; none needs it — no call.
   * Failure modes: `422` for a personal organization; `404 channel_account_not_found`;
   * `409 instagram_not_connected` when the account or its connection needs a reconnect (a refused token
   * breaks the connection first); `503 instagram_unavailable` with `Retry-After`, nothing stored. A lock
   * still held after {@link POSTS_READ_LOCK_WAIT_MS} answers the stored state.
   * Side effects: Instagram calls; `app.instagram_media` rows and the account's two post list times.
   */
  async refreshMedia(input: InstagramMediaRefreshInput): Promise<InstagramMediaRefreshOutput> {
    const { scope, instagramMediaIds } = input;
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
      },
    });
    try {
      return await this.runOnePostsRead({
        input,
        fn: () =>
          instagramMediaIds === undefined
            ? this.refreshNewestPosts(input)
            : this.readPostsByIds({ input, instagramMediaIds }),
      });
    } catch (error) {
      // A write says "not connected" with a 409, where the lists answer their 404 (IA10).
      if (error instanceof NotFoundError && error.reason === 'instagram_reconnect_required') {
        throw instagramNotConnectedConflictError();
      }
      if (!(error instanceof RedisLockUnavailableError)) throw error;
      const { access } = await this.openLiveRead(input);
      return toRefreshOutput({ access });
    }
  }

  /**
   * One page of the named account's live stories, from Meta (route 14, IA15); each story ends 24
   * hours after it was published. The stories read from Meta are stored, so a reply to one can
   * match a `story_reply` automation's `between` dates (fix-instagram-flow-tests S-TRIG-42).
   *
   * @remarks
   * Algorithm: the access check, then the 60 s picker cache (IM7); on a miss one Meta call
   * (`listInstagramStories`), then — that call done, no database context held across it — the
   * page's stories stored ({@link InstagramMediaService.storeShownMedia}), each item shaped as
   * the Instagram story, then the cache write. A cache hit stores nothing (its miss did).
   * Failure modes: as the class lists; a failed store is logged and the page still answers.
   * Side effects: one Meta call on a miss; one `app.instagram_media` row per listed story; a
   * refused token breaks the connection.
   */
  async listStories(
    input: InstagramMediaListInput,
  ): Promise<InstagramMediaPage<InstagramStoryOutput>> {
    const session = await this.openLiveRead(input);
    return this.readThroughPickerCache({
      input,
      session,
      list: 'stories',
      read: async () => {
        const page = await this.callLive({
          input,
          session,
          read: (target) =>
            listInstagramStories({
              ...target,
              limit: input.limit,
              after: input.after,
              requestId: input.requestId,
            }),
        });
        await this.storeShownMedia({
          input,
          list: 'stories',
          channelAccount: session.access.channelAccount,
          // Meta's story list sends no product type: every item of this edge is a story.
          mediaItems: page.items.map((story) => ({ ...story, media_product_type: 'STORY' })),
          isCollaboratorsRead: false,
        });
        return { items: page.items.map(serializeInstagramStory), nextCursor: page.nextCursor };
      },
    });
  }

  /**
   * One page of the collab posts other creators own that the named account was invited to, live
   * from Meta (feat-instagram-collabs-and-media route 3, IM6) — read-only, behind the 60 s picker
   * cache (IM7).
   *
   * @remarks
   * Algorithm: the access check, then the cache; on a miss one Meta call
   * (`listInstagramCollaborativeMedia`), each item shaped as the collaborative media item
   * (`owner_username`, `is_automatable: false`, `not_automatable_reason: 'not_owner'`), then the
   * cache write. Failure modes: as the class lists. Side effects: one Meta call on a miss; a refused
   * token breaks the connection; nothing is stored.
   */
  async listCollaborativeMedia(
    input: InstagramMediaListInput,
  ): Promise<InstagramMediaPage<InstagramCollaborativeMediaItemOutput>> {
    const session = await this.openLiveRead(input);
    return this.readThroughPickerCache({
      input,
      session,
      list: 'collaborative_media',
      read: async () => {
        const page = await this.callLive({
          input,
          session,
          read: (target) =>
            listInstagramCollaborativeMedia({
              ...target,
              limit: input.limit,
              after: input.after,
              requestId: input.requestId,
            }),
        });
        return {
          items: page.items.map(serializeInstagramCollaborativeMediaItem),
          nextCursor: page.nextCursor,
        };
      },
    });
  }

  /**
   * One page of the posts the named account is tagged in, live from Meta (feat-instagram-engage
   * route 181, IM6) — Meta's items as read; the mention sub-domain shapes them.
   *
   * @remarks
   * Algorithm: {@link InstagramMediaService.openLiveRead}, then
   * {@link InstagramMediaService.callLive} over `listInstagramTaggedMedia` — never cached. Failure
   * modes: as the class lists. Side effects: one Meta call; a refused token breaks the connection;
   * nothing is stored.
   */
  async listTaggedMedia(
    input: InstagramMediaListInput,
  ): Promise<InstagramMediaPage<InstagramTaggedMediaGraphItem>> {
    const session = await this.openLiveRead(input);
    const page = await this.callLive({
      input,
      session,
      read: (target) =>
        listInstagramTaggedMedia({
          ...target,
          limit: input.limit,
          after: input.after,
          requestId: input.requestId,
        }),
    });
    return { items: page.items, limit: input.limit, nextCursor: page.nextCursor };
  }

  /**
   * Marks the account's stored post as gone (feat-instagram-collabs-and-media IM8) — Meta answered
   * that it does not exist (`isMetaMediaNotFound`) to the missed-comment check's read (WK1).
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope (joining the caller's unit of work when one is open): `unavailable_at` set to `now` only
   * when it is not set yet. Failure modes: none of its own — `null` when the post is not stored for
   * this account. Side effects: writes one `app.instagram_media` row; the health evaluation reads it
   * (`post_unavailable`). Never Meta.
   */
  async markMediaUnavailable({
    scope,
    channelAccount,
    instagramMediaId,
    now,
  }: InstagramStoredMediaTarget & {
    /** When Meta answered that the post does not exist. */
    now: Date;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.markUnavailable({ ...channelAccount, instagramMediaId, now }),
    });
  }

  /**
   * Clears the account's stored post's "gone" mark after a good read of it (IM8, WK1).
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope (joining the caller's unit when one is open), only on a row that carries the mark.
   * Failure modes: none of its own — `null` when nothing was cleared. Side effects: writes at most
   * one `app.instagram_media` row; the health evaluation then resolves the open `post_unavailable`.
   * Notes: `now` (the good read's time) is accepted so both calls take one input; nothing stores it.
   * An upsert of the post clears the mark too ({@link InstagramMediaService.upsertFromInstagram}).
   */
  async clearMediaUnavailable({
    scope,
    channelAccount,
    instagramMediaId,
  }: InstagramStoredMediaTarget & {
    /** When the good read happened — not stored. */
    now: Date;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.clearUnavailable({ ...channelAccount, instagramMediaId }),
    });
  }

  /**
   * Stores a post as Instagram sent it, or refreshes the stored one (IA17) — the write of
   * `app.instagram_media` for event processing (a comment on a post not stored yet, sub-domain 4)
   * and "next post" linking (sub-domain 3); the story picker stores its stories through the same
   * mapping and upsert ({@link InstagramMediaService.listStories}, S-TRIG-42).
   *
   * @remarks
   * Algorithm: map the Instagram object (types lowered, `timestamp` → `published_at`, missing
   * counts → 0, the object kept as `graph_data`, its collaborators — `[]` when the read had none, the
   * stored ones kept with `isCollaboratorsRead: false`, feat-instagram-collabs-and-media IM9), then one insert-or-refresh by
   * `(organization_id, instagram_media_id)` in the account's organization scope — joining the
   * caller's unit of work when one is open. A media id already stored under another of the
   * organization's accounts is left untouched and answers `null`, so two accounts' posts never mix
   * (AC-3.8). A good read clears the post's "gone" mark (`unavailable_at`, IM8). Failure modes: an
   * object without an id or a readable `timestamp` throws an `outage`
   * `MetaGraphApiError` (Instagram misbehaving) before any write; a scope of another organization
   * than the account's fails the composite key or the policy's `WITH CHECK`. Side effects: writes
   * one `app.instagram_media` row. No Instagram call — the caller read the post first
   * (`readInstagramMediaItem`), outside any database context.
   */
  async upsertFromInstagram({
    scope,
    channelAccount,
    mediaItem,
    isCollaboratorsRead = true,
  }: InstagramMediaUpsertInput): Promise<InstagramMediaRow | null> {
    const values = toInstagramMediaValues({ channelAccount, mediaItem });
    return withAppDatabaseContext({
      scope,
      callback: () => this.mediaRepository.upsertForAccount({ ...values, isCollaboratorsRead }),
    });
  }

  /**
   * The account's stored post with this Instagram media id, or `null` when it is not stored yet —
   * event processing reads a commented post from Instagram the first time only (WH13), and an
   * automation's stored-post port reads it (`from_post`'s time, AT7; a `specific` post's go-live
   * check, fix-lane-two D16).
   *
   * @remarks
   * Algorithm: one read keyed by the account and the media id, in the account's organization scope
   * (joining the caller's unit of work when one is open); with `isAvailablePostOnly`, a post
   * Instagram reported gone (`unavailable_at`, IM8) or a stored story reads as not stored (#51).
   * Failure modes: none of its own. Side effects: none — never Instagram.
   */
  async findStoredMedia({
    scope,
    channelAccount,
    instagramMediaId,
    isAvailablePostOnly = false,
  }: InstagramStoredMediaTarget & {
    /** `true` for a post an automation can still target — not gone, not a story; `false` (default) for any stored row. */
    isAvailablePostOnly?: boolean;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.findByInstagramMediaId({
          ...channelAccount,
          instagramMediaId,
          isAvailablePostOnly,
        }),
    });
  }

  /**
   * The account's stored post with this short code, or `null` when it is not stored — a post shared
   * by its link only (R4 #3).
   *
   * @remarks
   * Algorithm: one read keyed by the account, in its organization scope (joining the caller's unit
   * of work when one is open). Failure modes: none of its own. Side effects: none — never Instagram.
   */
  async findStoredMediaByShortcode({
    scope,
    channelAccount,
    shortcode,
  }: Omit<InstagramStoredMediaTarget, 'instagramMediaId'> & {
    shortcode: string;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.mediaRepository.findByShortcode({ ...channelAccount, shortcode }),
    });
  }

  /**
   * The missed-comment watch's write on a stored post (D40, IA17): when it read the comments, when it
   * reads next (`null` stops the watch) and the newest comment it saw — for the missed-comment look
   * (WC-26, sub-domain 5) and whoever starts or stops watching a post (sub-domain 4).
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope (joining the caller's unit when one is open); a field left `undefined` keeps its value and
   * `last_comment_at` never moves back. Failure modes: none of its own — `null` when the post is not
   * stored for this account. Side effects: writes one `app.instagram_media` row. Never Meta.
   */
  async updateCommentWatch({
    scope,
    channelAccount,
    instagramMediaId,
    watch,
  }: InstagramStoredMediaTarget & {
    watch: InstagramMediaCommentWatchValues;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.updateCommentWatch({ ...channelAccount, instagramMediaId, watch }),
    });
  }

  /**
   * The account's watched posts the missed-comment look reads next (WC-26, sub-domain 5): the due
   * ones (or, for the full pass after an outage, every watched one), a Live left out, read longest
   * ago first, at most `limit`.
   *
   * @remarks
   * Algorithm: one read in the account's organization scope. Failure modes: none of its own. Side
   * effects: none. Never Meta.
   */
  async listWatchedPosts({
    scope,
    channelAccount,
    isDueOnly,
    limit,
  }: Omit<InstagramStoredMediaTarget, 'instagramMediaId'> & {
    isDueOnly: boolean;
    limit: number;
  }): Promise<InstagramMediaRow[]> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.listWatchedPosts({ ...channelAccount, isDueOnly, limit }),
    });
  }

  /**
   * Records that a Live ended (D40, IA17) — the Live check (WC-16, sub-domain 6) — so its waiting
   * private replies expire without a call.
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope; the first end time stays. Failure modes: none of its own — `null` when the Live is not
   * stored for this account. Side effects: writes one `app.instagram_media` row. Never Meta.
   */
  async recordLiveEnded({
    scope,
    channelAccount,
    instagramMediaId,
    endedAt,
  }: InstagramStoredMediaTarget & {
    /** When the Live ended — Meta's "Live ended" answer, or the check that no longer sees it. */
    endedAt: Date;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.recordLiveEnded({ ...channelAccount, instagramMediaId, endedAt }),
    });
  }

  /**
   * Deletes every stored post of the account — Meta's data deletion (IA20, IQ4), revoked accounts
   * included. Returns how many were deleted.
   *
   * @remarks
   * Algorithm: one delete keyed by the account, in its organization scope — joining the caller's
   * transaction (route 8's erase) when one is open. Failure modes: none of its own. Side effects:
   * deletes `app.instagram_media` rows; automations, runs and comment logs keep naming the post by
   * its Instagram media id (IA17).
   */
  async deleteForAccount({
    scope,
    channelAccount,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccount: ChannelAccountKey;
  }): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.mediaRepository.deleteForAccount(channelAccount),
    });
  }

  /**
   * IA15's first step for every picker read, before the cache (IM7): the named account, its
   * connection and token (database, one unit) — an `error` account or connection, or no token,
   * answers `404 instagram_reconnect_required` without a call — then the app settings and the
   * connection's usage recorder (MD2).
   */
  private async openLiveRead({
    scope,
    channelAccountPublicId,
  }: Omit<InstagramLiveReadInput, 'requestId'>): Promise<InstagramLiveReadSession> {
    const access = await this.accountService.findAccountReadAccess({
      scope,
      channelAccountPublicId,
    });
    if (
      access.account.connection_status !== 'connected' ||
      access.connectionStatus !== 'connected' ||
      access.encryptedAccessToken === null
    ) {
      throw instagramReconnectRequiredError();
    }
    assertInstagramConfigured();
    return { access, encryptedAccessToken: access.encryptedAccessToken };
  }

  /** The access check and the stored page, in one unit of work; no page when the posts were never read. */
  private readStoredPostPage(input: InstagramMediaPostListInput): Promise<InstagramStoredPostPage> {
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async () => {
        const session = await this.openLiveRead(input);
        const { account, channelAccount } = session.access;
        if (account.media_synced_at === null) return { session, page: null };
        const page = await this.mediaRepository.listPosts({
          ...channelAccount,
          listReadBackTo: account.media_synced_back_to,
          kind: input.kind,
          mediaType: input.mediaType,
          limit: input.limit,
          after: input.after,
        });
        return { session, page };
      },
    });
  }

  /** Runs `fn` as the account's only read of its posts; Redis down → without the lock (fail open). */
  private runOnePostsRead<TResult>({
    input,
    fn,
  }: {
    input: InstagramLiveReadInput;
    fn: () => Promise<TResult>;
  }): Promise<TResult> {
    return withRedisLock({
      options: {
        key: `app:instagram_media:read:${input.scope.organizationPublicId}:${input.channelAccountPublicId}`,
        ttlSeconds: POSTS_READ_LOCK_TTL_SECONDS,
        waitTimeoutMs: POSTS_READ_LOCK_WAIT_MS,
        failOpen: true,
      },
      fn,
    });
  }

  /**
   * The one read a post list page is missing: the newest posts of an account whose posts were never
   * read, else the 50 before `media_synced_back_to`. Under the lock the account is read again; when
   * another page's read moved on from what this page saw (`seen`), Instagram is not asked twice.
   */
  private async readMorePosts({
    input,
    seen,
  }: {
    input: InstagramLiveReadInput;
    seen: InstagramAccountReadAccess;
  }): Promise<void> {
    try {
      await this.runOnePostsRead({
        input,
        fn: async () => {
          const session = await this.openLiveRead(input);
          const { account } = session.access;
          if (
            account.media_synced_at?.getTime() !== seen.account.media_synced_at?.getTime() ||
            account.media_synced_back_to?.getTime() !== seen.account.media_synced_back_to?.getTime()
          ) {
            return;
          }
          if (account.media_synced_at === null) await this.readNewestPosts({ input, session });
          else await this.readOlderPosts({ input, session, before: account.media_synced_back_to });
        },
      });
    } catch (error) {
      if (error instanceof RedisLockUnavailableError) throw instagramUnavailableError(undefined);
      throw error;
    }
  }

  /** Refresh without ids: the newest posts, unless they were read a moment ago. */
  private async refreshNewestPosts(
    input: InstagramLiveReadInput,
  ): Promise<InstagramMediaRefreshOutput> {
    const session = await this.openLiveRead(input);
    const { access } = session;
    const syncedAt = access.account.media_synced_at;
    if (
      syncedAt !== null &&
      serverNow() - syncedAt.getTime() <
        INSTAGRAM_MEDIA_REFRESH_MIN_SECONDS * MILLISECONDS_PER_SECOND
    ) {
      return toRefreshOutput({ access });
    }
    return toRefreshOutput({ access, ...(await this.readNewestPosts({ input, session })) });
  }

  /**
   * Reads Instagram's post list from the newest post on and stores it: until it meets the posts the last
   * read had, at most {@link INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES} pages — one page when there was no
   * last read, or when the collaborators have to be read post by post.
   *
   * @remarks
   * Every post published before the last read was in its reach, so a stretch that goes back past that
   * time leaves no hole: what was read before still counts (`media_synced_back_to` moves back, never
   * forward). A stretch that does not reach it starts over from its own oldest post, and the older posts
   * are read again as someone scrolls to them.
   *
   * No post at all is not believed while the account has listed posts, or while Instagram names a next
   * page: nothing is stored and the answer is `503 instagram_unavailable`. A later page without a post
   * does not end the list either, because Instagram just said that it goes on.
   */
  private async readNewestPosts({
    input,
    session,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
  }): Promise<{ refreshedAt: Date | null; addedCount: number }> {
    const { media_synced_at: lastReadAt, media_synced_back_to: lastReadBackTo } =
      session.access.account;
    const posts: InstagramMediaValues[] = [];
    let stretch: InstagramPostStretch;
    let before: Date | null = null;
    let isCollaboratorsRead = true;
    let isLastReadMet = false;
    let hasOlder = false;
    let pagesRead = 0;
    do {
      stretch = await this.readPostStretch({
        input,
        session,
        before,
        maximumPages: INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES - pagesRead,
      });
      pagesRead += stretch.pagesRead;
      posts.push(...stretch.posts);
      isCollaboratorsRead = isCollaboratorsRead && stretch.isCollaboratorsRead;
      hasOlder = stretch.hasOlder || (stretch.posts.length === 0 && before !== null);
      before = stretch.oldestAt ?? before;
      isLastReadMet = lastReadAt !== null && before !== null && before < lastReadAt;
    } while (
      hasOlder &&
      stretch.posts.length > 0 &&
      !isLastReadMet &&
      lastReadAt !== null &&
      !stretch.isCollaboratorsExpansionRefused &&
      pagesRead < INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES
    );
    if (posts.length === 0 && (hasOlder || (await this.hasListedPosts({ input, session })))) {
      throw instagramUnavailableError(undefined);
    }
    let listReadBackTo = before;
    if (!hasOlder) listReadBackTo = null;
    else if (isLastReadMet) {
      const isPastLastRead = lastReadBackTo !== null && before !== null && before < lastReadBackTo;
      // A last read that found no post did not read the list to its end.
      const isLastReadKept =
        !isPastLastRead &&
        (lastReadBackTo !== null || (await this.hasListedPosts({ input, session })));
      listReadBackTo = isLastReadKept ? lastReadBackTo : before;
    }
    return this.storeStretch({
      input,
      session,
      stretch: { ...stretch, posts, oldestAt: before, hasOlder, isCollaboratorsRead },
      before: null,
      listReadBackTo,
    });
  }

  /** Whether the account's stored post list holds a post, however far down. */
  private async hasListedPosts({
    input,
    session,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
  }): Promise<boolean> {
    const { posts } = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.mediaRepository.listPosts({
          ...session.access.channelAccount,
          listReadBackTo: null,
          kind: undefined,
          mediaType: undefined,
          limit: 1,
          after: undefined,
        }),
    });
    return posts.length > 0;
  }

  /**
   * Reads and stores the 50 posts before `before`, where the last reads stopped. When no page held a
   * post and Instagram still names a next one, nothing is stored: `503 instagram_unavailable`.
   */
  private async readOlderPosts({
    input,
    session,
    before,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    before: Date | null;
  }): Promise<void> {
    if (before === null) return;
    const stretch = await this.readPostStretch({
      input,
      session,
      before,
      maximumPages: INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES,
    });
    if (stretch.posts.length === 0 && stretch.hasOlder) throw instagramUnavailableError(undefined);
    await this.storeStretch({
      input,
      session,
      stretch,
      before,
      listReadBackTo: stretch.hasOlder ? stretch.oldestAt : null,
    });
  }

  /**
   * One live read of up to 50 posts, newest first, from the newest (`before: null`) or from a publish
   * time back — by time, not by Instagram's cursor, which does not outlive the page it came with.
   *
   * @remarks
   * `until` is a second later than `before`, so a post of the same second is never skipped, whether or
   * not Instagram counts the bound itself; a post read twice is stored once. A page that does not go
   * back past `before` is the end of the list — a list that never moves would be read for ever. A page
   * without a post that can be stored is not: while Instagram names a next page, that one is read at
   * Instagram's cursor, at most `maximumPages` in all.
   */
  private async readPostStretch({
    input,
    session,
    before,
    maximumPages,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    before: Date | null;
    maximumPages: number;
  }): Promise<InstagramPostStretch> {
    let page: InstagramLivePostPage;
    let posts: InstagramMediaValues[];
    let nextCursor: string | null = null;
    let pagesRead = 0;
    do {
      page = await this.readPostPage({
        input,
        session,
        limit: INSTAGRAM_MEDIA_PAGE_SIZE.maximum,
        ...(nextCursor === null ? {} : { after: nextCursor }),
        ...(before === null ? {} : { until: new Date(before.getTime() + MILLISECONDS_PER_SECOND) }),
      });
      pagesRead += 1;
      posts = toStorableMediaValues({
        channelAccount: session.access.channelAccount,
        mediaItems: page.mediaItems,
      });
      nextCursor = page.nextCursor;
    } while (posts.length === 0 && nextCursor !== null && pagesRead < maximumPages);
    const oldestAt = posts.at(-1)?.publishedAt ?? null;
    const isMovingBack = oldestAt === null || before === null || oldestAt < before;
    return {
      posts,
      oldestAt,
      hasOlder: page.hasOlder && isMovingBack,
      isCollaboratorsExpansionRefused: page.isCollaboratorsExpansionRefused,
      isCollaboratorsRead: page.isCollaboratorsRead,
      pagesRead,
    };
  }

  /**
   * Stores a stretch of the post list in one unit of work, whatever its length in four statements: which
   * of its posts were listed already, the posts, the listed posts it no longer holds, and how far the
   * account's list is read now.
   */
  private storeStretch({
    input,
    session,
    stretch,
    before,
    listReadBackTo,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    stretch: InstagramPostStretch;
    /** Where the stretch begins; `null` — at the newest post. */
    before: Date | null;
    listReadBackTo: Date | null;
  }): Promise<{ refreshedAt: Date | null; addedCount: number }> {
    const { channelAccount } = session.access;
    const { posts, isCollaboratorsRead } = stretch;
    const instagramMediaIds = [...new Set(posts.map((post) => post.instagramMediaId))];
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async () => {
        const stored = await this.mediaRepository.listPostsByInstagramMediaIds({
          ...channelAccount,
          instagramMediaIds,
        });
        const listedIds = new Set(
          stored.filter((post) => post.listed_at !== null).map((post) => post.instagram_media_id),
        );
        const written = await this.mediaRepository.upsertManyForAccount({
          channelAccount,
          posts,
          isListed: true,
          isCollaboratorsRead,
        });
        await this.mediaRepository.unlistMissingPosts({
          ...channelAccount,
          listedInstagramMediaIds: instagramMediaIds,
          publishedAfter: stretch.hasOlder ? stretch.oldestAt : null,
          publishedBefore: before,
        });
        const refreshedAt = await this.mediaRepository.recordPostsRead({
          ...channelAccount,
          listReadBackTo,
          isNewestRead: before === null,
        });
        return {
          refreshedAt,
          addedCount: written.filter((post) => !listedIds.has(post.instagram_media_id)).length,
        };
      },
    });
  }

  /**
   * Refresh with ids: the named posts that are not stored, or whose links ended, read from Instagram
   * and stored. The post list is left as it is.
   *
   * @remarks
   * A post reported gone, and an id Instagram answered nothing for in the last day
   * ({@link withoutUnansweredMedia}), is not asked about. An answered post that is not stored yet is
   * stored only when its owner's username is the account's: the ids are the caller's. The read does not
   * ask for collaborators, so stored ones stay. A post Instagram says does not exist leaves the post
   * list; its `unavailable_at` stays the missed-comment check's to set (IM8).
   */
  private async readPostsByIds({
    input,
    instagramMediaIds,
  }: {
    input: InstagramLiveReadInput;
    instagramMediaIds: readonly string[];
  }): Promise<InstagramMediaRefreshOutput> {
    const session = await this.openLiveRead(input);
    const { access } = session;
    const { account, channelAccount } = access;
    const stored = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.mediaRepository.listPostsByInstagramMediaIds({ ...channelAccount, instagramMediaIds }),
    });
    const storedIds = new Set(stored.map((post) => post.instagram_media_id));
    const upToDateIds = new Set(
      stored
        .filter(
          (post) =>
            post.unavailable_at !== null ||
            !serializeStoredInstagramMediaItem({ post, isCollaboratorsAccessGranted: false })
              .is_link_expired,
        )
        .map((post) => post.instagram_media_id),
    );
    const wantedIds = await withoutUnansweredMedia({
      channelAccountPublicId: account.public_id,
      instagramMediaIds: instagramMediaIds.filter((id) => !upToDateIds.has(id)),
    });
    if (wantedIds.length === 0) return toRefreshOutput({ access });
    const { items, goneIds, unansweredIds } = await this.callLive({
      input,
      session,
      read: ({ encryptedAccessToken, recordUsage }) =>
        readInstagramMediaItemsByIds({
          encryptedAccessToken,
          instagramMediaIds: wantedIds,
          maximumCalls: INSTAGRAM_MEDIA_IDS_REFRESH_MAX_META_CALLS,
          requestId: input.requestId,
          recordUsage,
        }),
    });
    const ownItems = items.filter(
      (item) =>
        storedIds.has(item.id) ||
        (item.username !== undefined &&
          item.username.toLowerCase() === account.username?.toLowerCase()),
    );
    const written = await withAppDatabaseContext({
      scope: input.scope,
      callback: async () => {
        await this.mediaRepository.unlistPosts({ ...channelAccount, instagramMediaIds: goneIds });
        return this.mediaRepository.upsertManyForAccount({
          channelAccount,
          posts: toStorableMediaValues({ channelAccount, mediaItems: ownItems }),
          isListed: false,
          isCollaboratorsRead: false,
        });
      },
    });
    // A story is never one of the posts, so its id counts as unanswered.
    const writtenIds = new Set(
      written
        .filter((post) => post.media_product_type !== 'story')
        .map((post) => post.instagram_media_id),
    );
    await rememberUnansweredMedia({
      channelAccountPublicId: account.public_id,
      instagramMediaIds: [...goneIds, ...unansweredIds, ...items.map((item) => item.id)].filter(
        (id) => !writtenIds.has(id),
      ),
    });
    return {
      ...toRefreshOutput({ access }),
      is_from_instagram: true,
    };
  }

  /**
   * One page of the post list at Instagram's own cursor — the `after` of a page that was opened before
   * the posts came from the database: read live, filtered, stored, with Instagram's next cursor, so that
   * page scrolls on to its end. A failed store is logged and the page still answers.
   */
  private async listMediaAtInstagramCursor(
    input: InstagramMediaPostListInput & { after: string },
  ): Promise<InstagramMediaPage<InstagramMediaItemOutput>> {
    const session = await this.openLiveRead(input);
    const { mediaItems, nextCursor, isCollaboratorsRead } = await this.readPostPage({
      input,
      session,
      limit: input.limit,
      after: input.after,
    });
    await this.storeShownMedia({
      input,
      list: 'posts',
      channelAccount: session.access.channelAccount,
      mediaItems,
      isCollaboratorsRead,
    });
    return {
      items: mediaItems
        .map(serializeInstagramMediaItem)
        .filter((item) => matchesPostFilters({ item, input })),
      limit: input.limit,
      nextCursor,
    };
  }

  /**
   * What one live picker page shows, stored as `app.instagram_media` rows: the story picker's stories,
   * of product type `story` (fix-instagram-flow-tests S-TRIG-42) — their publish time is what a story
   * reply's `between` scope reads (`readStoredMediaPublishedAt` in intake — never Meta on the hot path,
   * T-D33) — and the posts of a page at Instagram's own cursor.
   *
   * @remarks
   * Algorithm: each item mapped as {@link InstagramMediaService.upsertFromInstagram} maps it (one
   * without an id or a readable time is skipped), then one statement after the Meta calls. A media id
   * stored under another of the organization's accounts is left untouched (the upsert's guard, AC-3.8).
   * Failure modes: a failed store is logged (`app.instagram_media.stories_store_failed` /
   * `app.instagram_media.posts_store_failed`) and the picker still answers (fail open). Side effects: up
   * to one `app.instagram_media` write per item.
   */
  private async storeShownMedia({
    input,
    list,
    channelAccount,
    mediaItems,
    isCollaboratorsRead,
  }: {
    input: InstagramLiveReadInput;
    list: 'stories' | 'posts';
    channelAccount: ChannelAccountKey;
    mediaItems: readonly InstagramMediaGraphItem[];
    isCollaboratorsRead: boolean;
  }): Promise<void> {
    const posts = toStorableMediaValues({ channelAccount, mediaItems });
    if (posts.length === 0) return;
    try {
      await withAppDatabaseContext({
        scope: input.scope,
        callback: () =>
          this.mediaRepository.upsertManyForAccount({
            channelAccount,
            posts,
            isListed: list === 'posts',
            isCollaboratorsRead,
          }),
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: input.scope.organizationPublicId,
          channelAccountPublicId: input.channelAccountPublicId,
          ...(list === 'stories' ? { storyCount: posts.length } : { postCount: posts.length }),
          errorName: error instanceof Error ? error.name : typeof error,
        },
        list === 'stories'
          ? 'app.instagram_media.stories_store_failed'
          : 'app.instagram_media.posts_store_failed',
      );
    }
  }

  /**
   * The Meta target of one call, after its pace check: the account's Instagram user id, the token
   * and the connection's usage recorder (MD2; `undefined` when the connection is gone).
   */
  private buildLiveReadTarget({
    input,
    session,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
  }): InstagramLiveReadTarget {
    const { access } = session;
    return {
      instagramUserId: access.account.instagram_user_id,
      encryptedAccessToken: session.encryptedAccessToken,
      recordUsage:
        access.channelConnectionPublicId === null
          ? undefined
          : this.usagePort.buildUsageRecorder({
              scope: input.scope,
              channelConnectionPublicId: access.channelConnectionPublicId,
            }),
    };
  }

  /**
   * One live Meta call of an opened read (no database context open, change-instagram-ux-polish
   * MD2, MD3): the pace check, the call with the usage recorder, the error mapping of 2.C.9.
   */
  private async callLive<TResult>({
    input,
    session,
    read,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    read: (target: InstagramLiveReadTarget) => Promise<TResult>;
  }): Promise<TResult> {
    await this.assertPaceAllowsRead({ scope: input.scope, access: session.access });
    const target = this.buildLiveReadTarget({ input, session });
    try {
      return await read(target);
    } catch (error) {
      throw await this.toLiveReadRouteError({
        scope: input.scope,
        access: session.access,
        requestId: input.requestId,
        error,
      });
    }
  }

  /**
   * The 60 s picker cache around one page (feat-instagram-collabs-and-media IM7): the connection's
   * list-cache generation (CC4), then the cached page — a hit answers without Meta; on a miss
   * `read`, then the page cached under the generation read before it. No connection public id, or
   * a generation Redis cannot read, means no cache for this read (fail-open). An error thrown by
   * `read` is never cached.
   */
  private async readThroughPickerCache<TItem>({
    input,
    session,
    list,
    read,
  }: {
    input: InstagramMediaListInput;
    session: InstagramLiveReadSession;
    list: InstagramPickerList;
    read: () => Promise<{ items: TItem[]; nextCursor: string | null }>;
  }): Promise<InstagramMediaPage<TItem>> {
    const { access } = session;
    const generation =
      access.channelConnectionPublicId === null
        ? null
        : await readChannelConnectionListCacheGeneration({
            organizationPublicId: input.scope.organizationPublicId,
            channelConnectionPublicId: access.channelConnectionPublicId,
          });
    const cacheKey =
      generation === null || access.channelConnectionPublicId === null
        ? null
        : {
            organizationPublicId: input.scope.organizationPublicId,
            channelAccountPublicId: access.account.public_id,
            channelConnectionPublicId: access.channelConnectionPublicId,
            generation,
            list,
            limit: input.limit,
            after: input.after,
          };
    const cached = cacheKey === null ? null : await getCachedInstagramPickerPage<TItem>(cacheKey);
    if (cached !== null) {
      return { items: cached.items, limit: input.limit, nextCursor: cached.nextCursor };
    }
    const page = await read();
    if (cacheKey !== null) {
      await setCachedInstagramPickerPage({
        key: cacheKey,
        page: { items: page.items, nextCursor: page.nextCursor },
      });
    }
    return { items: page.items, limit: input.limit, nextCursor: page.nextCursor };
  }

  /**
   * One page of Instagram's post list, read live — at its cursor (`after`) or from a time back
   * (`until`) — with each post's collaborators when the connection may read them (IM1, IM3).
   *
   * @remarks
   * When Meta refuses the collaborators on the list (IM2), each feed or reel post's are read on their
   * own, at most {@link INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS} (C-D20). A page read by time is
   * then cut to that many posts, and the rest is left to the next read; a page at Instagram's cursor
   * cannot be cut, so its later posts go without.
   */
  private async readPostPage({
    input,
    session,
    limit,
    after,
    until,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    limit: number;
    after?: string;
    until?: Date;
  }): Promise<InstagramLivePostPage> {
    const { isCollaboratorsAccessGranted } = session.access;
    const { items, nextCursor, isCollaboratorsExpansionRefused } = await this.callLive({
      input,
      session,
      read: (target) =>
        listInstagramMedia({
          ...target,
          limit,
          after,
          until,
          isCollaboratorsIncluded: isCollaboratorsAccessGranted,
          requestId: input.requestId,
        }),
    });
    const page = { nextCursor, isCollaboratorsExpansionRefused };
    if (!isCollaboratorsExpansionRefused) {
      return {
        ...page,
        mediaItems: items,
        hasOlder: nextCursor !== null,
        isCollaboratorsRead: isCollaboratorsAccessGranted,
      };
    }
    const kept =
      after === undefined
        ? items.slice(0, INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS)
        : items;
    return {
      ...page,
      ...(await this.readCollaboratorsOneByOne({ input, session, mediaItems: kept })),
      hasOlder: nextCursor !== null || kept.length < items.length,
    };
  }

  /**
   * The posts with their collaborators read one by one (IM2). After the first failed read, or past the
   * maximum, the remaining posts go without, and `isCollaboratorsRead` is `false`: stored posts then keep
   * the collaborators they have.
   */
  private async readCollaboratorsOneByOne({
    input,
    session,
    mediaItems,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    mediaItems: readonly InstagramMediaGraphItem[];
  }): Promise<Pick<InstagramLivePostPage, 'mediaItems' | 'isCollaboratorsRead'>> {
    const read: InstagramMediaGraphItem[] = [];
    let callCount = 0;
    let isCollaboratorsRead = true;
    for (const mediaItem of mediaItems) {
      const productType = readInstagramMediaProductType(mediaItem.media_product_type);
      if (
        productType === null ||
        !INSTAGRAM_COLLABORATOR_MEDIA_PRODUCT_TYPES.includes(productType)
      ) {
        read.push(mediaItem);
        continue;
      }
      isCollaboratorsRead =
        isCollaboratorsRead && callCount < INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS;
      if (!isCollaboratorsRead) {
        read.push(mediaItem);
        continue;
      }
      callCount += 1;
      const collaborators = await this.readCollaboratorsFallback({
        input,
        session,
        instagramMediaId: mediaItem.id,
      });
      isCollaboratorsRead = collaborators !== null;
      read.push(
        collaborators === null
          ? mediaItem
          : { ...mediaItem, collaborators: { data: collaborators } },
      );
    }
    return { mediaItems: read, isCollaboratorsRead };
  }

  /**
   * One post's collaborators when Meta refused the page's expansion (IM2): the pace check, then
   * `GET /{ig_media_id}/collaborators` — every failure (the pace saying wait, a refusal, an outage,
   * even a refused token: the next page read handles that) is logged and answers `null`, which the
   * caller takes as "not known" (K3) and as the signal to stop the page's fallback.
   */
  private async readCollaboratorsFallback({
    input,
    session,
    instagramMediaId,
  }: {
    input: InstagramLiveReadInput;
    session: InstagramLiveReadSession;
    instagramMediaId: string;
  }): Promise<InstagramMediaCollaboratorGraphItem[] | null> {
    try {
      await this.assertPaceAllowsRead({ scope: input.scope, access: session.access });
      const target = this.buildLiveReadTarget({ input, session });
      return await listInstagramMediaCollaborators({
        encryptedAccessToken: target.encryptedAccessToken,
        instagramMediaId,
        requestId: input.requestId,
        recordUsage: target.recordUsage,
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: input.scope.organizationPublicId,
          instagramMediaId,
          meta_error: describeMetaGraphError(error),
        },
        'app.instagram_media.collaborators_read_failed',
      );
      return null;
    }
  }

  /**
   * The pace check before a live read (change-instagram-ux-polish MD3): the account's and its
   * business's usage entries — the senders' one read — and on `wait` (≥ 95 %) `503
   * instagram_unavailable` with `Retry-After` the seconds to Meta's time (else the outage window),
   * no Meta call. A usage read that fails is logged and the read goes on (fail open, never a `500`).
   */
  private async assertPaceAllowsRead({
    scope,
    access,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramAccountReadAccess;
  }): Promise<void> {
    if (access.channelConnectionPublicId === null) return;
    let usage: Awaited<ReturnType<InstagramMediaUsagePort['readConnectionUsage']>>;
    try {
      usage = await this.usagePort.readConnectionUsage({
        scope,
        channelConnectionPublicId: access.channelConnectionPublicId,
        assetIds: [access.account.instagram_user_id, access.clientBusinessId].filter(
          (assetId): assetId is string => assetId !== null,
        ),
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: scope.organizationPublicId,
          channelConnectionPublicId: access.channelConnectionPublicId,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_media.live_read_usage_failed',
      );
      return;
    }
    if (usage.pace !== 'wait') return;
    throw instagramUnavailableError(
      usage.waitUntil === null
        ? undefined
        : Math.max(1, Math.ceil((usage.waitUntil.getTime() - serverNow()) / 1000)),
    );
  }

  /**
   * A picker's Meta failure as its route error (2.C.9): the circuit open →
   * `503 instagram_unavailable`; Meta refusing the token (code 190) → the connection's break (MC11),
   * then `404 instagram_reconnect_required`; a refused permission → `404 instagram_reconnect_required`
   * without a break; any other Meta failure (down, throttling, a refused request) →
   * `503 instagram_unavailable` with `Retry-After`. Anything else passes unchanged.
   */
  private async toLiveReadRouteError({
    scope,
    access,
    requestId,
    error,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramAccountReadAccess;
    /** The picker request's id, carried into the reconnect notice jobs for log correlation. */
    requestId: string;
    error: unknown;
  }): Promise<unknown> {
    if (error instanceof CircuitBreakerOpenError) return metaGraphCircuitOpenError(error);
    if (!(error instanceof MetaGraphApiError)) return error;
    if (error.errorClass !== 'auth') return instagramUnavailableError(error.retryAfterSeconds);
    if (isMetaTokenRefused(error)) {
      await this.connectionBreakPort.markConnectionBroken({
        scope,
        channelConnection: access.channelConnection,
        lastCheckError: describeMetaGraphError(error),
        requestId,
      });
    }
    return instagramReconnectRequiredError();
  }
}
