import {
  channelAccountPath,
  insertChannelAccount,
} from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { bumpChannelConnectionListCacheGenerationAfterCommit } from '@/domains/app/sub-domains/channel-connection/channel-connection-list-cache-generation.cache.js';
import { META_PAGES_ENGAGEMENT_PERMISSION } from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import {
  META_GRAPH_VERSION,
  META_GRAPH_BASE_URL,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.constants.js';
import { provisionOrganizationWithOwner } from '@/domains/tenancy/sub-domains/organization/organization-provisioning.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  TEST_INSTAGRAM_LONG_LIVED_TOKEN,
  buildInstagramProfile,
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  connectInstagramAccount,
  mockInstagramUnsubscribe,
  type InstagramTeamFixture,
  type TestInstagramProfile,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

/** `GET /app/social/instagram/accounts/{channel_account_id}/media` (route 13). */
function mediaPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/media`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/stories` (route 14). */
function storiesPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/stories`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/tagged-media` (route 181 — the media service's live read). */
function taggedMediaPath(channelAccountPublicId: string): string {
  return testApiPath(`/app/social/instagram/accounts/${channelAccountPublicId}/tagged-media`);
}
/** `GET /app/social/instagram/accounts/{channel_account_id}/collaborative-media` (feat-instagram-collabs-and-media route 3). */
function collaborativeMediaPath(channelAccountPublicId: string): string {
  return testApiPath(
    `/app/social/instagram/accounts/${channelAccountPublicId}/collaborative-media`,
  );
}
/** `POST /app/social/instagram/accounts/{channel_account_id}/media/refresh`. */
function refreshPath(channelAccountPublicId: string): string {
  return `${mediaPath(channelAccountPublicId)}/refresh`;
}
/** A well-formed `cha_` id no organization has. */
const UNKNOWN_ACCOUNT_ID = `cha_${'0'.repeat(21)}`;

/** A post page as Instagram sends it: one image post, and a next page. */
const MEDIA_FIRST_PAGE = {
  data: [
    {
      id: '18030000000000001',
      caption: 'New drop this Friday — comment SHOP for the link',
      media_type: 'IMAGE',
      media_product_type: 'FEED',
      media_url: 'https://scontent.cdninstagram.com/v/acme-post.jpg',
      permalink: 'https://www.instagram.com/p/AcmePost/',
      timestamp: '2026-11-20T10:00:00+0000',
      comments_count: 12,
      like_count: 340,
    },
    {
      id: '18030000000000002',
      media_type: 'VIDEO',
      media_product_type: 'REELS',
      thumbnail_url: 'https://scontent.cdninstagram.com/v/acme-reel.jpg',
      permalink: 'https://www.instagram.com/reel/AcmeReel/',
      timestamp: '2026-11-19T08:30:00+0000',
      comments_count: 4,
      like_count: 98,
    },
  ],
  paging: {
    cursors: { before: 'QVFIUbefore', after: 'QVFIUnextpage' },
    next: 'https://graph.facebook.com/v27.0/next-page',
  },
};

/** The last post page: Instagram names a cursor but no next page. */
const MEDIA_LAST_PAGE = {
  data: [
    {
      id: '18030000000000003',
      caption: 'Our first post',
      media_type: 'CAROUSEL_ALBUM',
      media_product_type: 'FEED',
      permalink: 'https://www.instagram.com/p/AcmeFirst/',
      timestamp: '2026-01-02T09:00:00+0000',
      comments_count: 0,
      like_count: 21,
      children: {
        data: [
          {
            id: '18030000000000004',
            media_type: 'IMAGE',
            media_url: 'https://cdn.example.com/a.jpg',
          },
        ],
      },
    },
  ],
  paging: { cursors: { before: 'QVFIUnextpage', after: 'QVFIUlast' } },
};

/** A story page as Instagram sends it. */
const STORIES_PAGE = {
  data: [
    {
      id: '17900000000000001',
      media_type: 'IMAGE',
      media_url: 'https://scontent.cdninstagram.com/v/acme-story.jpg',
      permalink: 'https://www.instagram.com/stories/acme.shop/17900000000000001/',
      timestamp: '2026-11-21T07:15:00+0000',
    },
  ],
  paging: { cursors: { before: 'QVFIUs1', after: 'QVFIUs2' } },
};

/** Another story page: the account's stories a while later. */
const LATER_STORIES_PAGE = {
  data: [{ ...STORIES_PAGE.data[0], id: '17900000000000002' }],
  paging: STORIES_PAGE.paging,
};

/** A post as Instagram sends it, published `minutes` before 1 December 2026, 10:00 UTC. */
function buildPost({
  id,
  minutes,
  ...fields
}: { id: string; minutes: number } & Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    caption: `Post ${id}`,
    media_type: 'IMAGE',
    media_product_type: 'FEED',
    media_url: buildPictureLink({ name: id, endsInHours: 48 }),
    permalink: `https://www.instagram.com/p/${id}/`,
    timestamp: new Date(Date.UTC(2026, 11, 1, 10, 0) - minutes * 60_000)
      .toISOString()
      .replace('.000Z', '+0000'),
    comments_count: 1,
    like_count: 2,
    ...fields,
  };
}

/** A picture link as Instagram signs it: `oe` is the end, Unix seconds in hex. */
function buildPictureLink({ name, endsInHours }: { name: string; endsInHours: number }): string {
  const end = Math.floor(Date.now() / 1000) + endsInHours * 3600;
  return `https://scontent.cdninstagram.com/v/${name}.jpg?oe=${end.toString(16).toUpperCase()}`;
}

/** `count` posts, one a minute, newest first: `18040000000000001` is the newest. */
function buildPosts({ count, first = 1 }: { count: number; first?: number }) {
  return Array.from({ length: count }, (_, index) =>
    buildPost({ id: `1804${String(first + index).padStart(13, '0')}`, minutes: first + index }),
  );
}

/** One page of Instagram's post list, with or without older posts behind it. */
function buildPostPage(posts: Array<Record<string, unknown>>, hasOlder = false) {
  return {
    data: posts,
    paging: {
      cursors: { after: 'QVFIUolder' },
      ...(hasOlder ? { next: 'https://graph.facebook.com/v27.0/next-page' } : {}),
    },
  };
}

/** A tagged-media page as Instagram sends it (route 181). */
const TAGGED_PAGE = {
  data: [
    {
      id: '17900000000000004',
      username: 'maria.makes',
      media_type: 'IMAGE',
      permalink: 'https://www.instagram.com/p/MariaMug/',
      timestamp: '2026-11-27T18:20:00+0000',
    },
  ],
  paging: { cursors: { before: 'QVFIUt1', after: 'QVFIUt2' } },
};

/** Meta's business use-case usage header for one asset at `percent`, regaining access in `regainMinutes`. */
function usageHeader({
  assetId,
  percent,
  regainMinutes = 0,
}: {
  assetId: string;
  percent: number;
  regainMinutes?: number;
}): Record<string, string> {
  return {
    'x-business-use-case-usage': JSON.stringify({
      [assetId]: [
        {
          type: 'instagram',
          call_count: percent,
          total_cputime: 1,
          total_time: 1,
          estimated_time_to_regain_access: regainMinutes,
        },
      ],
    }),
  };
}

/** A Graph error body, as graph.facebook.com sends it. */
function graphError(code: number, errorSubcode?: number) {
  return {
    error: {
      message: 'Instagram error',
      type: 'OAuthException',
      code,
      ...(errorSubcode === undefined ? {} : { error_subcode: errorSubcode }),
      fbtrace_id: 'trace-integration',
    },
  };
}

/**
 * Routes 13–14 — the post and story pickers of one named account (routes-final § 2.C, ROUTE R8)
 * over HTTP: every success and every error of 2.C.9 and 2.5, `kind` and the picture fallback,
 * team-only, the Editor and Viewer roles, another organization's or a revoked account refused, the
 * break on Meta's 190 (MC11); that the post list comes from the stored posts and only its first read, a
 * page of older posts and Refresh ask Instagram; the story picker storing its stories (S-TRIG-42), the
 * collab list nothing. Meta is mocked with nock; the database, auth and permissions are real.
 */
describe('Instagram media routes (post and story pickers)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** Connects a fresh Instagram account for `fixture` (start, callback, pick): its profile and `cha_` id. */
  async function connectAccount(
    fixture: InstagramTeamFixture = team,
  ): Promise<{ profile: TestInstagramProfile; accountId: string; connectionId: string }> {
    const profile = buildInstagramProfile();
    const connected = await connectInstagramAccount({ app, token: fixture.ownerToken, profile });
    return {
      profile,
      accountId: connected.instagramAccountPublicId,
      connectionId: connected.channelConnectionPublicId,
    };
  }

  /** The Graph host, expecting the connection's token (decrypted by the client) in the header only. */
  function graph(): nock.Scope {
    return nock(META_GRAPH_BASE_URL).matchHeader(
      'authorization',
      `Bearer ${TEST_INSTAGRAM_LONG_LIVED_TOKEN}`,
    );
  }

  function edgePath({
    profile,
    edge,
  }: {
    profile: TestInstagramProfile;
    edge: 'media' | 'stories' | 'tags' | 'collaborative_media';
  }) {
    return `/${META_GRAPH_VERSION}/${profile.id}/${edge}`;
  }

  function get({
    url,
    token = team.ownerToken,
  }: {
    url: string;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { url, token });
  }

  function refresh({
    accountId,
    token = team.ownerToken,
    payload,
  }: {
    accountId: string;
    token?: string;
    payload?: Record<string, unknown>;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: refreshPath(accountId),
      token,
      ...(payload === undefined ? {} : { payload }),
    });
  }

  /** The next read of the account's posts: one Meta call answering `posts`. */
  function mockPostsRead({
    profile,
    posts,
    hasOlder = false,
    query = true,
  }: {
    profile: TestInstagramProfile;
    posts: Array<Record<string, unknown>>;
    hasOlder?: boolean;
    query?: true | ((query: Record<string, unknown>) => boolean);
  }): nock.Scope {
    return graph()
      .get(edgePath({ profile, edge: 'media' }))
      .query(query)
      .reply(200, buildPostPage(posts, hasOlder));
  }

  /** Moves the account's last read of its posts back, past the double-click guard. */
  async function agePostsRead(channelAccountPublicId: string): Promise<void> {
    await operatorQuery`
      UPDATE app.instagram_accounts instagram_account
         SET media_synced_at = media_synced_at - interval '1 hour'
        FROM app.channel_accounts account
       WHERE account.id = instagram_account.channel_account_id
         AND account.public_id = ${channelAccountPublicId}`;
  }

  /** The account's two post list times: when its newest posts were read, and how far back. */
  async function postsReadTimes(channelAccountPublicId: string): Promise<unknown> {
    const rows = await operatorQuery<Array<Record<string, unknown>>>`
      SELECT instagram_account.media_synced_at, instagram_account.media_synced_back_to
        FROM app.instagram_accounts instagram_account
        JOIN app.channel_accounts account ON account.id = instagram_account.channel_account_id
       WHERE account.public_id = ${channelAccountPublicId}`;
    return rows[0];
  }

  function idsOf(response: InjectHttpResult): unknown[] {
    return (response.json() as { data: Array<Record<string, unknown>> }).data.map(
      (item) => item.instagram_media_id,
    );
  }

  function dataOf<TData>(response: InjectHttpResult): TData {
    return (response.json() as { data: TData }).data;
  }

  function nextOf(response: InjectHttpResult): string | null {
    return (response.json() as { meta: { pagination: { next: string | null } } }).meta.pagination
      .next;
  }

  function errorOf(response: InjectHttpResult): { code?: string; reason?: string } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  async function storedMediaCount(): Promise<number> {
    const rows = await operatorQuery<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM app.instagram_media`;
    return Number(rows[0]?.count);
  }

  /** The stored posts (not stories), with their account's public id (fix-lane-two D35). */
  async function storedPosts(): Promise<Array<Record<string, unknown>>> {
    return operatorQuery<Array<Record<string, unknown>>>`
      SELECT media.instagram_media_id, media.media_product_type, media.comments_count,
             media.unavailable_at, account.public_id AS channel_account_public_id
        FROM app.instagram_media media
        JOIN app.channel_accounts account ON account.id = media.channel_account_id
       WHERE media.media_product_type IS DISTINCT FROM 'story'
       ORDER BY media.instagram_media_id`;
  }

  /** The stored stories, with their account's public id (S-TRIG-42). */
  async function storedStories(): Promise<Array<Record<string, unknown>>> {
    const rows = await operatorQuery<
      Array<{
        instagram_media_id: string;
        media_product_type: string | null;
        media_type: string | null;
        published_at: Date;
        channel_account_public_id: string;
      }>
    >`
      SELECT media.instagram_media_id, media.media_product_type, media.media_type,
             media.published_at, account.public_id AS channel_account_public_id
        FROM app.instagram_media media
        JOIN app.channel_accounts account ON account.id = media.channel_account_id
       WHERE media.media_product_type = 'story'
       ORDER BY media.instagram_media_id`;
    return rows.map((row) => ({ ...row, published_at: new Date(row.published_at).toISOString() }));
  }

  async function accountStatus(channelAccountPublicId: string): Promise<string | undefined> {
    const rows = await operatorQuery<Array<{ connection_status: string }>>`
      SELECT connection_status FROM app.channel_accounts WHERE public_id = ${channelAccountPublicId}`;
    return rows[0]?.connection_status;
  }

  describe('GET /app/social/instagram/accounts/{channel_account_id}/media (route 13)', () => {
    it('reads an account’s posts from Meta once by itself, with kind and the picture fallback and no total — storing each post (fix-lane-two D35)', async () => {
      const { profile, accountId } = await connectAccount();
      const meta = graph()
        .get(edgePath({ profile, edge: 'media' }))
        // The newest 50, whatever the page asks for: the next pages come from the database.
        .query(
          (query) => query.limit === '50' && query.after === undefined && query.until === undefined,
        )
        .reply(200, MEDIA_FIRST_PAGE);

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(200);
      expect(meta.isDone()).toBe(true);
      expect(response.body).not.toContain(TEST_INSTAGRAM_LONG_LIVED_TOKEN);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        {
          instagram_media_id: '18030000000000001',
          kind: 'post',
          caption: 'New drop this Friday — comment SHOP for the link',
          media_type: 'image',
          media_product_type: 'feed',
          media_url: 'https://scontent.cdninstagram.com/v/acme-post.jpg',
          thumbnail_url: null,
          permalink: 'https://www.instagram.com/p/AcmePost/',
          published_at: '2026-11-20T10:00:00.000Z',
          comments_count: 12,
          like_count: 340,
          children: null,
          // No pages_read_engagement on the connection: no partners asked for (IM1).
          collaborators: [],
          is_link_expired: false,
        },
        expect.objectContaining({
          instagram_media_id: '18030000000000002',
          kind: 'reel',
          media_type: 'video',
          media_product_type: 'reels',
          // No media_url from Meta: the thumbnail stands in (plan:L811).
          media_url: 'https://scontent.cdninstagram.com/v/acme-reel.jpg',
          thumbnail_url: 'https://scontent.cdninstagram.com/v/acme-reel.jpg',
        }),
      ]);
      expect(body.meta.pagination).toEqual({
        per_page: 25,
        // This API's own cursor: Meta said older posts are left to read.
        next: expect.any(String),
        has_more: true,
      });
      expect(body.meta.pagination.next).not.toBe('QVFIUnextpage');
      expect(body.meta.pagination).not.toHaveProperty('estimated_total');
      // D35: the shown posts are stored for this account, so a picked post passes go-live (#51).
      expect(await storedPosts()).toEqual([
        {
          instagram_media_id: '18030000000000001',
          media_product_type: 'feed',
          comments_count: 12,
          unavailable_at: null,
          channel_account_public_id: accountId,
        },
        {
          instagram_media_id: '18030000000000002',
          media_product_type: 'reels',
          comments_count: 4,
          unavailable_at: null,
          channel_account_public_id: accountId,
        },
      ]);
    });

    it('updates a stored post from the list it read, and clears a post’s gone mark', async () => {
      const { profile, accountId } = await connectAccount();
      // The first post stored with other counts; the second reported gone by Instagram (IM8).
      await operatorQuery`
        INSERT INTO app.instagram_media
          (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at, comments_count, unavailable_at)
        SELECT account.organization_id, account.id, media.instagram_media_id, 'feed', now(), media.comments_count, media.unavailable_at
          FROM app.channel_accounts account,
               (VALUES ('18030000000000001', 99, NULL::timestamptz),
                       ('18030000000000002', 1, now())) AS media (instagram_media_id, comments_count, unavailable_at)
         WHERE account.public_id = ${accountId}`;
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_FIRST_PAGE);

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(200);
      expect(idsOf(response)).toEqual(['18030000000000001', '18030000000000002']);
      expect(await storedPosts()).toEqual([
        expect.objectContaining({ instagram_media_id: '18030000000000001', comments_count: 12 }),
        expect.objectContaining({
          instagram_media_id: '18030000000000002',
          media_product_type: 'reels',
          comments_count: 4,
          unavailable_at: null,
        }),
      ]);
    });

    it('opens the list again from the database, with no Meta call', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 3 }) });
      const first = await get({ url: mediaPath(accountId) });
      const laterCall = mockPostsRead({ profile, posts: [] });

      const second = await get({ url: mediaPath(accountId) });

      expect(second.statusCode, second.body).toBe(200);
      expect(dataOf(second)).toEqual(dataOf(first));
      expect(idsOf(second)).toEqual([
        '18040000000000001',
        '18040000000000002',
        '18040000000000003',
      ]);
      expect(nextOf(second)).toBeNull();
      expect(laterCall.isDone()).toBe(false);
    });

    it('pages the stored posts without Meta, and reads the next 50 only past the oldest one read', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 50 }), hasOlder: true });
      const first = await get({ url: `${mediaPath(accountId)}?limit=30` });
      expect(idsOf(first)).toHaveLength(30);
      const oldestRead = Date.UTC(2026, 11, 1, 10, 0) - 50 * 60_000;
      const olderCall = mockPostsRead({
        profile,
        posts: buildPosts({ count: 20, first: 50 }),
        // A second later than the oldest post read, so a post of the same second is never skipped.
        query: (query) =>
          query.until === String(oldestRead / 1000 + 1) && query.after === undefined,
      });

      const second = await get({
        url: `${mediaPath(accountId)}?limit=20&after=${encodeURIComponent(nextOf(first) ?? '')}`,
      });
      expect(idsOf(second).at(-1)).toBe('18040000000000050');
      expect(olderCall.isDone()).toBe(false);

      const third = await get({
        url: `${mediaPath(accountId)}?limit=30&after=${encodeURIComponent(nextOf(second) ?? '')}`,
      });
      expect(third.statusCode, third.body).toBe(200);
      expect(olderCall.isDone()).toBe(true);
      expect(idsOf(third)).toHaveLength(19);
      expect(idsOf(third).at(-1)).toBe('18040000000000069');
      expect(nextOf(third)).toBeNull();
      expect(new Set([first, second, third].flatMap(idsOf)).size).toBe(69);
    });

    it('reads on behind an empty older page that names a next page, to the posts after it', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 2 }), hasOlder: true });
      await get({ url: `${mediaPath(accountId)}?limit=2` });
      mockPostsRead({
        profile,
        posts: [],
        hasOlder: true,
        query: (query) => query.until !== undefined && query.after === undefined,
      });
      mockPostsRead({
        profile,
        posts: buildPosts({ count: 3, first: 3 }),
        query: (query) => query.until !== undefined && query.after === 'QVFIUolder',
      });

      const response = await get({ url: `${mediaPath(accountId)}?limit=10` });

      expect(response.statusCode, response.body).toBe(200);
      expect(idsOf(response)).toEqual(buildPosts({ count: 5 }).map((post) => post.id));
      expect(nextOf(response)).toBeNull();
    });

    it('never takes older pages without a post for the end of the list while Instagram names a next page', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 2 }), hasOlder: true });
      await get({ url: `${mediaPath(accountId)}?limit=2` });
      const before = await postsReadTimes(accountId);
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .times(INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES)
        .reply(200, buildPostPage([], true));

      const short = await get({ url: `${mediaPath(accountId)}?limit=10` });

      expect(short.statusCode, short.body).toBe(200);
      expect(idsOf(short)).toHaveLength(2);
      expect(nextOf(short)).toEqual(expect.any(String));
      expect(nock.isDone()).toBe(true);
      expect(await postsReadTimes(accountId)).toEqual(before);
      // Instagram answers again: the older posts come back.
      mockPostsRead({ profile, posts: buildPosts({ count: 3, first: 3 }) });
      const older = await get({
        url: `${mediaPath(accountId)}?limit=10&after=${encodeURIComponent(nextOf(short) ?? '')}`,
      });
      expect(idsOf(older)).toHaveLength(3);
      expect(nextOf(older)).toBeNull();
    });

    it('answers an empty list, 200, for an account without a post — and reads its older posts once it has some', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: [] });
      const empty = await get({ url: mediaPath(accountId) });
      expect(empty.statusCode, empty.body).toBe(200);
      expect(idsOf(empty)).toEqual([]);
      expect(nextOf(empty)).toBeNull();
      await agePostsRead(accountId);
      mockPostsRead({ profile, posts: [] });
      const still = await refresh({ accountId });
      expect(still.statusCode, still.body).toBe(200);
      expect(dataOf<{ is_from_instagram: boolean }>(still).is_from_instagram).toBe(true);

      // An empty answer says nothing about how far back the posts go: the next read starts over.
      await agePostsRead(accountId);
      mockPostsRead({ profile, posts: buildPosts({ count: 50 }), hasOlder: true });
      await refresh({ accountId });
      mockPostsRead({ profile, posts: buildPosts({ count: 4, first: 50 }) });
      const first = await get({ url: `${mediaPath(accountId)}?limit=50` });
      const older = await get({
        url: `${mediaPath(accountId)}?limit=50&after=${encodeURIComponent(nextOf(first) ?? '')}`,
      });
      expect(new Set([first, older].flatMap(idsOf)).size).toBe(53);
    });

    it('asks Meta once when two pages open an account whose posts were never read', async () => {
      const { profile, accountId } = await connectAccount();
      const secondCall = mockPostsRead({ profile, posts: buildPosts({ count: 2 }) })
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(500, graphError(2));

      const responses = await Promise.all([
        get({ url: mediaPath(accountId) }),
        get({ url: mediaPath(accountId) }),
      ]);

      expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
      expect(responses.map(idsOf)).toEqual([
        ['18040000000000001', '18040000000000002'],
        ['18040000000000001', '18040000000000002'],
      ]);
      expect(secondCall.isDone()).toBe(false);
    });

    it('still shows the stored posts, with a next page, while Instagram is down', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 2 }), hasOlder: true });
      expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(500, graphError(2));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode, response.body).toBe(200);
      expect(idsOf(response)).toEqual(['18040000000000001', '18040000000000002']);
      expect(nextOf(response)).toEqual(expect.any(String));
    });

    it('leaves out a post that came another way — an ad’s post, a Live, a story', async () => {
      const { profile, accountId } = await connectAccount();
      await operatorQuery`
        INSERT INTO app.instagram_media
          (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        SELECT organization_id, id, '18050000000000001', 'ad', now()
          FROM app.channel_accounts WHERE public_id = ${accountId}`;
      mockPostsRead({ profile, posts: buildPosts({ count: 1 }) });

      const response = await get({ url: mediaPath(accountId) });

      expect(idsOf(response)).toEqual(['18040000000000001']);
    });

    describe('instagram_media_ids — the posts a page already names', () => {
      it('answers them in one page without Meta, however far down the list, and leaves out the others', async () => {
        const { profile, accountId } = await connectAccount();
        mockPostsRead({ profile, posts: buildPosts({ count: 50 }) });
        await get({ url: `${mediaPath(accountId)}?limit=1` });
        await operatorQuery`
          UPDATE app.instagram_media SET unavailable_at = now()
           WHERE instagram_media_id = '18040000000000002'`;
        const laterCall = mockPostsRead({ profile, posts: [] });

        const response = await get({
          url: `${mediaPath(accountId)}?instagram_media_ids=18040000000000048,18040000000000002,18040000000000007,18049999999999999`,
        });

        expect(response.statusCode, response.body).toBe(200);
        expect(idsOf(response)).toEqual(['18040000000000007', '18040000000000048']);
        expect((response.json() as { meta: { pagination: unknown } }).meta.pagination).toEqual({
          per_page: 4,
          next: null,
          has_more: false,
        });
        expect(laterCall.isDone()).toBe(false);
      });

      it.each([
        ['an id that is not digits', 'instagram_media_ids=18040000000000001,abc'],
        ['a repeated id', 'instagram_media_ids=18040000000000001,18040000000000001'],
        [
          'more than 50 ids',
          `instagram_media_ids=${Array.from({ length: 51 }, (_, index) => index + 1).join(',')}`,
        ],
        ['a filter beside them', 'instagram_media_ids=18040000000000001&kind=reel'],
        ['a cursor beside them', 'instagram_media_ids=18040000000000001&after=QVFIUnextpage'],
      ])('answers 400 on %s', async (_case, query) => {
        const { accountId } = await connectAccount();

        const response = await get({ url: `${mediaPath(accountId)}?${query}` });

        expect(response.statusCode).toBe(400);
        const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
        expect(error.errors?.map((item) => item.field)).toContain(
          'querystring.instagram_media_ids',
        );
      });
    });

    it('still reads live at Meta’s own cursor, for a page opened before the posts were stored', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query((query) => query.limit === '2' && query.after === 'QVFIUnextpage')
        .reply(200, MEDIA_LAST_PAGE);

      const response = await get({ url: `${mediaPath(accountId)}?limit=2&after=QVFIUnextpage` });

      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.meta.pagination).toEqual({ per_page: 2, next: null, has_more: false });
      expect(body.data[0]).toMatchObject({
        kind: 'post',
        media_type: 'carousel_album',
        // No media_url from Meta: the carousel's first child is its picture (IM4).
        media_url: 'https://cdn.example.com/a.jpg',
        thumbnail_url: 'https://cdn.example.com/a.jpg',
        children: [
          {
            instagram_media_id: '18030000000000004',
            media_type: 'image',
            media_url: 'https://cdn.example.com/a.jpg',
          },
        ],
      });
    });

    it.each(['editorToken', 'viewerToken'] as const)(
      'lets the %s holder browse (instagram-account:read, AC-4.6)',
      async (tokenName) => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .reply(200, MEDIA_LAST_PAGE);

        const response = await get({ url: mediaPath(accountId), token: team[tokenName] });

        expect(response.statusCode).toBe(200);
      },
    );

    it.each([
      ['limit 0', '?limit=0', 'querystring.limit'],
      ['limit 51', '?limit=51', 'querystring.limit'],
      ['an empty after', '?after=', 'querystring.after'],
      ['an after over 1000 characters', `?after=${'a'.repeat(1001)}`, 'querystring.after'],
    ])(
      'answers 400 on %s (the field named as the query validation names it)',
      async (_case, query, field) => {
        const { accountId } = await connectAccount();

        const response = await get({ url: `${mediaPath(accountId)}${query}` });

        expect(response.statusCode).toBe(400);
        const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
        expect(error.errors?.map((item) => item.field)).toContain(field);
      },
    );

    it('answers 400 on an unknown query field', async () => {
      const response = await get({ url: `${mediaPath(UNKNOWN_ACCOUNT_ID)}?offset=10` });

      expect(response.statusCode).toBe(400);
      const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
      expect(error.errors?.map((item) => item.field)).toContain('querystring.offset');
    });

    it('answers 404 channel_account_not_found for an id no organization has', async () => {
      const response = await get({ url: mediaPath(UNKNOWN_ACCOUNT_ID) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it('answers 404 channel_account_not_found once the account is disconnected (AC-4.4)', async () => {
      const { profile, accountId } = await connectAccount();
      mockInstagramUnsubscribe({ instagramUserId: profile.id });
      const disconnected = await injectAuthenticated(app, {
        method: 'DELETE',
        url: channelAccountPath(accountId),
        token: team.ownerToken,
      });
      expect(disconnected.statusCode).toBe(204);

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it("answers 404 channel_account_not_found for another organization's account, never calling Meta (AC-4.4)", async () => {
      const { profile, accountId } = await connectAccount();
      const otherTeam = await createInstagramTeam();
      const foreignCall = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_FIRST_PAGE);

      const response = await get({ url: mediaPath(accountId), token: otherTeam.ownerToken });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
      expect(foreignCall.isDone()).toBe(false);
    });

    it.each([
      ['the account', 'channel_accounts'],
      ['its connection', 'channel_connections'],
    ] as const)(
      'answers 404 instagram_reconnect_required when %s is error, without calling Meta',
      async (_case, table) => {
        const { accountId, connectionId } = await connectAccount();
        if (table === 'channel_accounts') {
          await operatorQuery`
            UPDATE app.channel_accounts SET connection_status = 'error' WHERE public_id = ${accountId}`;
        } else {
          await operatorQuery`
            UPDATE app.channel_connections SET status = 'error', status_changed_at = now()
            WHERE public_id = ${connectionId}`;
        }

        const response = await get({ url: mediaPath(accountId) });

        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('instagram_reconnect_required');
        expect(nock.pendingMocks()).toEqual([]);
      },
    );

    it('breaks the connection’s accounts when Meta refuses the token (190), then answers 404 instagram_reconnect_required', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(400, graphError(190, 463));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
      // Subcode 463 lands as `error`: the channel account has no `expired` (CA4).
      expect(await accountStatus(accountId)).toBe('error');

      // The account page now shows the reconnect card.
      const account = await injectAuthenticated(app, {
        url: channelAccountPath(accountId),
        token: team.ownerToken,
      });
      expect(
        (account.json() as { data: { connection_status: string } }).data.connection_status,
      ).toBe('error');
    });

    it('answers 404 instagram_reconnect_required on a refused permission, the account still connected', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(403, graphError(10));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
      expect(await accountStatus(accountId)).toBe('connected');
    });

    it('answers 503 instagram_unavailable with Meta’s Retry-After when it throttles, the account still connected (AC-4.5)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(429, graphError(4), { 'Retry-After': '120' });

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(response.headers['retry-after']).toBe('120');
      expect(await accountStatus(accountId)).toBe('connected');
      expect(await storedMediaCount()).toBe(0);
    });

    it('answers 503 instagram_unavailable with a Retry-After when Meta fails', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(500, graphError(2));

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('answers 503 instagram_not_configured, with its reason, when the Meta app is not set', async () => {
      const { accountId } = await connectAccount();
      const savedAppId = process.env.META_APP_ID;
      delete process.env.META_APP_ID;
      resetEnvCacheForTests();
      try {
        const response = await get({ url: mediaPath(accountId) });

        expect(response.statusCode).toBe(503);
        expect(errorOf(response).code).toBe('service_unavailable');
        expect(errorOf(response).reason).toBe('instagram_not_configured');
      } finally {
        process.env.META_APP_ID = savedAppId;
        resetEnvCacheForTests();
      }
    });

    it('answers 404 team_organization_required on a personal organization, even with the code', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes();

      const response = await get({ url: mediaPath(UNKNOWN_ACCOUNT_ID), token: personal.token });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('team_organization_required');
    });

    it('answers 403 missing_permission to a caller without instagram-account:read', async () => {
      const owner = await createTestUser();
      const { organization } = await provisionOrganizationWithOwner({
        name: 'Personal',
        slug: null,
        type: 'PERSONAL',
        ownerUserId: owner.id,
      });
      const token = await generateTestToken({
        userId: owner.public_id,
        organizationPublicId: organization.public_id,
      });

      const response = await get({ url: mediaPath(UNKNOWN_ACCOUNT_ID), token });

      expect(response.statusCode).toBe(403);
      expect(errorOf(response).reason).toBe('missing_permission');
    });
  });

  describe('POST /app/social/instagram/accounts/{channel_account_id}/media/refresh', () => {
    it('adds a new post, updates a changed one and takes a deleted one off the list', async () => {
      const { profile, accountId } = await connectAccount();
      const [first, second, third] = buildPosts({ count: 3 });
      mockPostsRead({ profile, posts: [first!, second!, third!] });
      await get({ url: mediaPath(accountId) });
      await agePostsRead(accountId);
      const newPost = buildPost({ id: '18040000000000099', minutes: 0 });
      mockPostsRead({
        profile,
        posts: [newPost, { ...first!, caption: 'Edited', comments_count: 7 }, third!],
      });

      const response = await refresh({ accountId });

      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf(response)).toEqual({
        channel_account_id: accountId,
        refreshed_at: expect.any(String),
        is_from_instagram: true,
        added_count: 1,
      });
      const list = await get({ url: mediaPath(accountId) });
      expect(idsOf(list)).toEqual(['18040000000000099', '18040000000000001', '18040000000000003']);
      expect(dataOf<Array<Record<string, unknown>>>(list)[1]).toMatchObject({
        caption: 'Edited',
        comments_count: 7,
      });
      // The deleted post stays stored: automations and their history still name it.
      expect((await storedPosts()).map((post) => post.instagram_media_id)).toContain(
        '18040000000000002',
      );
    });

    it('answers a second press within seconds, or at the same time, without asking Meta again', async () => {
      const { profile, accountId } = await connectAccount();
      const secondCall = mockPostsRead({ profile, posts: buildPosts({ count: 1 }) })
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(500, graphError(2));

      const together = await Promise.all([refresh({ accountId }), refresh({ accountId })]);
      const again = await refresh({ accountId });

      const answers = [...together, again].map((response) =>
        dataOf<{ is_from_instagram: boolean; refreshed_at: string }>(response),
      );
      expect(answers.filter((answer) => answer.is_from_instagram)).toHaveLength(1);
      expect(new Set(answers.map((answer) => answer.refreshed_at)).size).toBe(1);
      expect(secondCall.isDone()).toBe(false);
    });

    it('reads on until it meets the posts it had, so nothing between is missing', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 10, first: 61 }), hasOlder: true });
      await get({ url: `${mediaPath(accountId)}?limit=5` });
      // The last read was before the 60 newer posts were published.
      await operatorQuery`
        UPDATE app.instagram_accounts SET media_synced_at = '2026-12-01T09:00:00Z'`;
      mockPostsRead({ profile, posts: buildPosts({ count: 50 }), hasOlder: true });
      const gapCall = mockPostsRead({
        profile,
        posts: buildPosts({ count: 21, first: 50 }),
        hasOlder: true,
        query: (query) => query.until !== undefined,
      });

      const response = await refresh({ accountId });

      expect(dataOf<{ added_count: number }>(response).added_count).toBe(60);
      expect(gapCall.isDone()).toBe(true);
      const list = await get({ url: `${mediaPath(accountId)}?limit=50` });
      expect(idsOf(list)).toHaveLength(50);
    });

    it('keeps the stored posts and answers 503 with Retry-After while Instagram is down', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 2 }) });
      await get({ url: mediaPath(accountId) });
      await agePostsRead(accountId);
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(429, graphError(4), { 'Retry-After': '120' });

      const response = await refresh({ accountId });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(response.headers['retry-after']).toBe('120');
      expect(idsOf(await get({ url: mediaPath(accountId) }))).toHaveLength(2);
    });

    it.each([
      { name: 'an empty last page', posts: [], hasOlder: false, calls: 1 },
      {
        name: 'empty pages that each name a next one',
        posts: [],
        hasOlder: true,
        calls: INSTAGRAM_MEDIA_REFRESH_MAX_META_PAGES,
      },
      {
        name: 'a page whose posts cannot be stored',
        posts: [buildPost({ id: '18040000000000001', minutes: 1, timestamp: 'soon' })],
        hasOlder: false,
        calls: 1,
      },
    ])(
      'keeps the saved posts and answers 503 when Instagram answers $name',
      async ({ posts, hasOlder, calls }) => {
        const { profile, accountId } = await connectAccount();
        mockPostsRead({ profile, posts: buildPosts({ count: 50 }), hasOlder: true });
        const saved = await get({ url: `${mediaPath(accountId)}?limit=50` });
        await agePostsRead(accountId);
        const before = await postsReadTimes(accountId);
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query(true)
          .times(calls)
          .reply(200, buildPostPage(posts, hasOlder));

        const response = await refresh({ accountId });

        expect(response.statusCode, response.body).toBe(503);
        expect(errorOf(response).reason).toBe('instagram_unavailable');
        expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
        expect(nock.isDone()).toBe(true);
        expect(await postsReadTimes(accountId)).toEqual(before);
        const list = await get({ url: `${mediaPath(accountId)}?limit=50` });
        expect(idsOf(list)).toEqual(idsOf(saved));

        // The next good Refresh, then a scroll: the posts older than the newest 50 still come.
        mockPostsRead({ profile, posts: buildPosts({ count: 50 }), hasOlder: true });
        expect((await refresh({ accountId })).statusCode).toBe(200);
        mockPostsRead({ profile, posts: buildPosts({ count: 4, first: 50 }) });
        const older = await get({
          url: `${mediaPath(accountId)}?limit=50&after=${encodeURIComponent(nextOf(list) ?? '')}`,
        });
        expect(idsOf(older)).toHaveLength(3);
      },
    );

    it('reads on behind an empty newest page that names a next page', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 2, first: 2 }) });
      await get({ url: mediaPath(accountId) });
      await agePostsRead(accountId);
      mockPostsRead({
        profile,
        posts: [],
        hasOlder: true,
        query: (query) => query.after === undefined,
      });
      mockPostsRead({
        profile,
        posts: buildPosts({ count: 3 }),
        query: (query) => query.after === 'QVFIUolder',
      });

      const response = await refresh({ accountId });

      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf<{ added_count: number }>(response).added_count).toBe(1);
      expect(idsOf(await get({ url: mediaPath(accountId) }))).toHaveLength(3);
    });

    it('keeps the older posts when a later page of the same Refresh comes back empty', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 10, first: 61 }), hasOlder: true });
      await get({ url: `${mediaPath(accountId)}?limit=5` });
      // The last read was before the 60 newer posts were published.
      await operatorQuery`
        UPDATE app.instagram_accounts SET media_synced_at = '2026-12-01T09:00:00Z'`;
      mockPostsRead({ profile, posts: buildPosts({ count: 50 }), hasOlder: true });
      mockPostsRead({ profile, posts: [], query: (query) => query.until !== undefined });

      const response = await refresh({ accountId });

      expect(response.statusCode, response.body).toBe(200);
      const list = await get({ url: `${mediaPath(accountId)}?limit=50` });
      expect(idsOf(list)).toHaveLength(50);
      mockPostsRead({ profile, posts: buildPosts({ count: 21, first: 50 }) });
      const older = await get({
        url: `${mediaPath(accountId)}?limit=50&after=${encodeURIComponent(nextOf(list) ?? '')}`,
      });
      expect(idsOf(older)).toHaveLength(20);
    });

    it('answers 409 instagram_not_connected once Meta refused the token, and the list then asks for a reconnect', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(400, graphError(190, 463));

      const response = await refresh({ accountId });

      expect(response.statusCode).toBe(409);
      expect(errorOf(response).reason).toBe('instagram_not_connected');
      expect(await accountStatus(accountId)).toBe('error');
      const list = await get({ url: mediaPath(accountId) });
      expect(list.statusCode).toBe(404);
      expect(errorOf(list).reason).toBe('instagram_reconnect_required');
    });

    it('stops at Meta’s pace limit without a call, while the stored list still opens', async () => {
      const { profile, accountId, connectionId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(
          200,
          buildPostPage(buildPosts({ count: 1 })),
          usageHeader({ assetId: profile.id, percent: 96, regainMinutes: 5 }),
        );
      await get({ url: mediaPath(accountId) });
      await vi.waitFor(
        async () => {
          const rows = await operatorQuery<Array<{ usage_percent: number }>>`
            SELECT usage.usage_percent
              FROM app.channel_connection_usages usage
              JOIN app.channel_connections connection ON connection.id = usage.channel_connection_id
             WHERE connection.public_id = ${connectionId}`;
          expect(rows.map((row) => Number(row.usage_percent))).toEqual([96]);
        },
        { timeout: 5_000, interval: 50 },
      );
      await agePostsRead(accountId);
      const pacedCall = mockPostsRead({ profile, posts: [] });

      const response = await refresh({ accountId });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      expect(pacedCall.isDone()).toBe(false);
      expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);
    });

    describe('with instagram_media_ids', () => {
      /** The multiple-ids read of `ids`, answering `answer`. */
      function mockIdsRead({
        ids,
        status = 200,
        answer,
      }: {
        ids: string[];
        status?: number;
        answer: Record<string, unknown>;
      }): nock.Scope {
        return graph()
          .get(`/${META_GRAPH_VERSION}/`)
          .query((query) => query.ids === ids.join(','))
          .reply(status, answer);
      }

      it('reads again only the posts whose links ended, and the list shows the new links', async () => {
        const { profile, accountId } = await connectAccount();
        const [fresh, ended] = buildPosts({ count: 2 });
        const endedPost = {
          ...ended!,
          media_url: buildPictureLink({ name: 'ended', endsInHours: -1 }),
        };
        mockPostsRead({ profile, posts: [fresh!, endedPost] });
        const list = await get({ url: mediaPath(accountId) });
        expect(
          dataOf<Array<{ is_link_expired: boolean }>>(list).map((item) => item.is_link_expired),
        ).toEqual([false, true]);
        const newLink = buildPictureLink({ name: 'new', endsInHours: 72 });
        mockIdsRead({
          ids: ['18040000000000002'],
          answer: {
            '18040000000000002': { ...ended!, media_url: newLink, username: profile.username },
          },
        });

        const response = await refresh({
          accountId,
          payload: { instagram_media_ids: ['18040000000000001', '18040000000000002'] },
        });

        expect(response.statusCode, response.body).toBe(200);
        expect(dataOf(response)).toMatchObject({ is_from_instagram: true, added_count: 0 });
        const after = await get({ url: mediaPath(accountId) });
        expect(dataOf<Array<Record<string, unknown>>>(after)[1]).toMatchObject({
          media_url: newLink,
          is_link_expired: false,
        });
        // Everything is up to date now: no Meta call is left to make.
        const repeat = await refresh({
          accountId,
          payload: { instagram_media_ids: ['18040000000000001', '18040000000000002'] },
        });
        expect(dataOf(repeat)).toMatchObject({ is_from_instagram: false });
      });

      it('stores a missing post of the account, never another account’s, and asks about one that is no post of its own once', async () => {
        const { profile, accountId } = await connectAccount();
        const own = buildPost({ id: '18060000000000001', minutes: 5 });
        const foreign = buildPost({ id: '18060000000000002', minutes: 6 });
        const story = buildPost({ id: '18060000000000003', minutes: 7 });
        const ids = [own.id, foreign.id, story.id].map(String);
        mockIdsRead({
          ids,
          answer: {
            '18060000000000001': { ...own, username: profile.username },
            '18060000000000002': { ...foreign, username: 'someone.else' },
            '18060000000000003': {
              ...story,
              media_product_type: 'STORY',
              username: profile.username,
            },
          },
        });
        const payload = { instagram_media_ids: ids };

        const response = await refresh({ accountId, payload });

        expect(response.statusCode, response.body).toBe(200);
        expect((await storedPosts()).map((post) => post.instagram_media_id)).not.toContain(
          '18060000000000002',
        );
        const lookup = await get({
          url: `${mediaPath(accountId)}?instagram_media_ids=${ids.join(',')}`,
        });
        expect(idsOf(lookup)).toEqual(['18060000000000001']);
        // None of them needs Meta again today.
        const repeat = await refresh({ accountId, payload });
        expect(repeat.statusCode, repeat.body).toBe(200);
        expect(dataOf(repeat)).toMatchObject({ is_from_instagram: false });
      });

      it('takes a post Instagram says does not exist off the list, and still updates the others', async () => {
        const { profile, accountId } = await connectAccount();
        const posts = buildPosts({ count: 2 }).map((post) => ({
          ...post,
          media_url: buildPictureLink({ name: String(post.id), endsInHours: -1 }),
        }));
        mockPostsRead({ profile, posts });
        await get({ url: mediaPath(accountId) });
        const ids = ['18040000000000001', '18040000000000002'];
        // A batch that holds a deleted post is refused as a whole, then read in halves.
        mockIdsRead({ ids, status: 400, answer: graphError(100, 33) });
        mockIdsRead({ ids: [ids[0]!], status: 400, answer: graphError(100, 33) });
        mockIdsRead({
          ids: [ids[1]!],
          answer: { [ids[1]!]: { ...buildPosts({ count: 2 })[1], username: profile.username } },
        });

        const response = await refresh({ accountId, payload: { instagram_media_ids: ids } });

        expect(response.statusCode, response.body).toBe(200);
        const list = await get({ url: mediaPath(accountId) });
        expect(idsOf(list)).toEqual(['18040000000000002']);
        expect(dataOf<Array<Record<string, unknown>>>(list)[0]).toMatchObject({
          is_link_expired: false,
        });
      });

      it.each([
        ['an empty list', { instagram_media_ids: [] }],
        ['an id that is not digits', { instagram_media_ids: ['abc'] }],
        ['a repeated id', { instagram_media_ids: ['1', '1'] }],
        ['an unknown field', { limit: 10 }],
      ])('answers 400 on %s', async (_case, payload) => {
        const { accountId } = await connectAccount();

        expect((await refresh({ accountId, payload })).statusCode).toBe(400);
      });
    });

    it('lets a Viewer refresh, as a Viewer’s open of the picker read Instagram before', async () => {
      const { profile, accountId } = await connectAccount();
      mockPostsRead({ profile, posts: buildPosts({ count: 1 }) });

      const response = await refresh({ accountId, token: team.viewerToken });

      expect(response.statusCode, response.body).toBe(200);
    });

    it("answers 404 channel_account_not_found for another organization's account, never calling Meta", async () => {
      const { profile, accountId } = await connectAccount();
      const otherTeam = await createInstagramTeam();
      const foreignCall = mockPostsRead({ profile, posts: [] });

      const response = await refresh({ accountId, token: otherTeam.ownerToken });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
      expect(foreignCall.isDone()).toBe(false);
    });

    it('answers 422 on a personal organization', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes();

      const response = await refresh({ accountId: UNKNOWN_ACCOUNT_ID, token: personal.token });

      expect(response.statusCode).toBe(422);
    });
  });

  describe('GET /app/social/instagram/accounts/{channel_account_id}/stories (route 14)', () => {
    it('lists the live stories, each ending 24 hours after it was published — and stores each one (S-TRIG-42)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query((query) => query.limit === '10')
        .reply(200, STORIES_PAGE);

      const response = await get({ url: `${storiesPath(accountId)}?limit=10` });

      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        {
          instagram_story_id: '17900000000000001',
          media_type: 'image',
          media_url: 'https://scontent.cdninstagram.com/v/acme-story.jpg',
          thumbnail_url: null,
          permalink: 'https://www.instagram.com/stories/acme.shop/17900000000000001/',
          published_at: '2026-11-21T07:15:00.000Z',
          expires_at: '2026-11-22T07:15:00.000Z',
        },
      ]);
      expect(body.meta.pagination).toEqual({ per_page: 10, next: null, has_more: false });
      // A story reply's `between` reads the stored story's publish time (fix-instagram-flow-tests
      // S-TRIG-42): the listed story is kept as a `story` row of this account.
      expect(await storedStories()).toEqual([
        {
          instagram_media_id: '17900000000000001',
          media_product_type: 'story',
          media_type: 'image',
          published_at: '2026-11-21T07:15:00.000Z',
          channel_account_public_id: accountId,
        },
      ]);
    });

    it('lists the stories from the 60 s cache on a repeat without a second Meta read, the stored row kept', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .once()
        .reply(200, STORIES_PAGE);

      const first = await get({ url: storiesPath(accountId) });
      const second = await get({ url: storiesPath(accountId) });

      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      expect(await storedMediaCount()).toBe(1);
    });

    it('lets a Viewer browse stories (AC-4.6)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .reply(200, STORIES_PAGE);

      const response = await get({ url: storiesPath(accountId), token: team.viewerToken });

      expect(response.statusCode).toBe(200);
    });

    it('answers 400 on limit 51', async () => {
      const response = await get({ url: `${storiesPath(UNKNOWN_ACCOUNT_ID)}?limit=51` });

      expect(response.statusCode).toBe(400);
    });

    it('answers 404 channel_account_not_found for a revoked account (AC-4.4)', async () => {
      const revoked = await insertChannelAccount({
        organizationId: team.organization.id,
        providerAccountId: '17841499999999999',
        connectionStatus: 'revoked',
      });

      const response = await get({ url: storiesPath(revoked.public_id) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it('breaks the account on a refused token and answers 404 instagram_reconnect_required', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .reply(400, graphError(190));

      const response = await get({ url: storiesPath(accountId) });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('instagram_reconnect_required');
      expect(await accountStatus(accountId)).toBe('error');
    });

    it('answers 503 instagram_unavailable with Retry-After when Meta throttles', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'stories' }))
        .query(true)
        .reply(429, graphError(613), { 'Retry-After': '30' });

      const response = await get({ url: storiesPath(accountId) });

      expect(response.statusCode).toBe(503);
      expect(errorOf(response).reason).toBe('instagram_unavailable');
      expect(response.headers['retry-after']).toBe('30');
    });

    it('answers 404 team_organization_required on a personal organization', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes();

      const response = await get({ url: storiesPath(UNKNOWN_ACCOUNT_ID), token: personal.token });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('team_organization_required');
    });
  });
  describe('Meta usage and the pace on the live routes 14 and 181 (change-instagram-ux-polish MD2, MD3, AC-7.1, AC-7.2)', () => {
    const ROUTES = [
      ['14 (live stories)', 'stories', storiesPath, STORIES_PAGE],
      ['181 (tagged media)', 'tags', taggedMediaPath, TAGGED_PAGE],
    ] as const;

    /** The connection's stored usage percent for the account's asset (MC19's Postgres row). */
    async function storedUsagePercents({
      connectionId,
      assetId,
    }: {
      connectionId: string;
      assetId: string;
    }): Promise<number[]> {
      const rows = await operatorQuery<Array<{ usage_percent: number }>>`
        SELECT usage.usage_percent
        FROM app.channel_connection_usages usage
        JOIN app.channel_connections connection ON connection.id = usage.channel_connection_id
        WHERE connection.public_id = ${connectionId} AND usage.asset_id = ${assetId}`;
      return rows.map((row) => Number(row.usage_percent));
    }

    it.each(ROUTES)(
      'route %s records Meta’s usage, then at ≥ 95 % answers 503 with Retry-After and makes no Meta call',
      async (_route, edge, pathOf, page) => {
        const { profile, accountId, connectionId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge }))
          .query(true)
          .reply(200, page, usageHeader({ assetId: profile.id, percent: 96, regainMinutes: 5 }));

        const first = await get({ url: pathOf(accountId) });

        expect(first.statusCode).toBe(200);
        // The usage row is written after the answer is sent (fire and forget), so wait for it.
        await vi.waitFor(
          async () => {
            expect(await storedUsagePercents({ connectionId, assetId: profile.id })).toEqual([96]);
          },
          { timeout: 5_000, interval: 50 },
        );

        const paced = graph().get(edgePath({ profile, edge })).query(true).reply(200, page);
        // Another page than the first: route 14 serves a repeated read from the picker cache
        // (IM7), which makes no Meta call at all.
        const second = await get({ url: `${pathOf(accountId)}?limit=10` });

        expect(second.statusCode).toBe(503);
        expect(errorOf(second).reason).toBe('instagram_unavailable');
        const retryAfter = Number(second.headers['retry-after']);
        // Meta's own time to regain access (5 minutes), counted from its answer.
        expect(retryAfter).toBeGreaterThan(0);
        expect(retryAfter).toBeLessThanOrEqual(300);
        expect(paced.isDone()).toBe(false);
        expect(await accountStatus(accountId)).toBe('connected');
      },
    );

    it('still reads at a slow pace (80–94 %): only wait stops a live read, so DMs keep their pace rules', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_FIRST_PAGE, usageHeader({ assetId: profile.id, percent: 85 }));
      expect((await get({ url: mediaPath(accountId) })).statusCode).toBe(200);
      await agePostsRead(accountId);

      const next = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, MEDIA_LAST_PAGE);
      const response = await refresh({ accountId });

      expect(response.statusCode).toBe(200);
      expect(next.isDone()).toBe(true);
    });

    it.each(ROUTES)(
      "route %s answers 404 channel_account_not_found for another organization's account, never calling Meta",
      async (_route, edge, pathOf, page) => {
        const { profile, accountId } = await connectAccount();
        const otherTeam = await createInstagramTeam();
        const foreignCall = graph().get(edgePath({ profile, edge })).query(true).reply(200, page);

        const response = await get({ url: pathOf(accountId), token: otherTeam.ownerToken });

        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('channel_account_not_found');
        expect(foreignCall.isDone()).toBe(false);
      },
    );
  });

  describe('collab partners, filters and the picker cache (feat-instagram-collabs-and-media routes 1–3)', () => {
    /** Grants `pages_read_engagement` on the account's connection, straight in Postgres. */
    async function grantPagesEngagement(connectionId: string): Promise<void> {
      await operatorQuery`
        UPDATE app.channel_connections
        SET scopes = array_append(scopes, ${META_PAGES_ENGAGEMENT_PERMISSION})
        WHERE public_id = ${connectionId}`;
    }

    it('asks Meta for the partners only with pages_read_engagement, lowering their status (IM1)', async () => {
      const { profile, accountId, connectionId } = await connectAccount();
      await grantPagesEngagement(connectionId);
      const meta = graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query((query) => String(query.fields).includes('collaborators{id,username,invite_status}'))
        .reply(200, {
          data: [
            {
              ...MEDIA_LAST_PAGE.data[0],
              collaborators: {
                data: [
                  {
                    id: '17841400000000077',
                    username: 'studio.partner',
                    invite_status: 'Accepted',
                  },
                  { id: '17841400000000078', username: 'gone.partner', invite_status: 'Declined' },
                ],
              },
            },
          ],
          paging: MEDIA_LAST_PAGE.paging,
        });

      const response = await get({ url: mediaPath(accountId) });

      expect(response.statusCode, response.body).toBe(200);
      expect(meta.isDone()).toBe(true);
      expect((response.json() as { data: Array<Record<string, unknown>> }).data[0]).toMatchObject({
        collaborators: [
          {
            instagram_user_id: '17841400000000077',
            username: 'studio.partner',
            invite_status: 'accepted',
          },
        ],
      });
    });

    it('keeps only the asked kind and media type (IM3)', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'media' }))
        .query(true)
        .reply(200, { data: MEDIA_FIRST_PAGE.data, paging: MEDIA_LAST_PAGE.paging });

      const response = await get({ url: `${mediaPath(accountId)}?kind=reel&media_type=video` });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data: Array<Record<string, unknown>> };
      expect(body.data.map((item) => item.instagram_media_id)).toEqual(['18030000000000002']);
    });

    it('fills a filtered page from the stored posts, reading at most 3 times 50 older ones (IM4)', async () => {
      const { profile, accountId } = await connectAccount();
      /** Fifty posts from `first` on, only the oldest of them a reel. */
      const pageWithOneReel = (first: number) =>
        buildPosts({ count: 50, first }).map((post, index) =>
          index === 49 ? { ...post, media_product_type: 'REELS', media_type: 'VIDEO' } : post,
        );
      const reads = [1, 51, 101, 151].map((first) =>
        mockPostsRead({ profile, posts: pageWithOneReel(first), hasOlder: true }),
      );

      const first = await get({ url: `${mediaPath(accountId)}?kind=reel&limit=10` });

      expect(first.statusCode, first.body).toBe(200);
      expect(idsOf(first)).toEqual(['18040000000000050', '18040000000000100', '18040000000000150']);
      expect(reads.map((read) => read.isDone())).toEqual([true, true, true, false]);
      const second = await get({
        url: `${mediaPath(accountId)}?kind=reel&limit=1&after=${encodeURIComponent(nextOf(first) ?? '')}`,
      });
      expect(idsOf(second)).toEqual(['18040000000000200']);
      const posts = await get({
        url: `${mediaPath(accountId)}?kind=post&media_type=image&limit=50`,
      });
      expect(idsOf(posts)).toHaveLength(50);
      expect(idsOf(posts)).not.toContain('18040000000000050');
    });

    it.each([
      ['an unknown kind', '?kind=story', 'querystring.kind'],
      ['an unknown media type', '?media_type=gif', 'querystring.media_type'],
    ])('answers 400 on %s', async (_case, query, field) => {
      const { accountId } = await connectAccount();

      const response = await get({ url: `${mediaPath(accountId)}${query}` });

      expect(response.statusCode).toBe(400);
      const error = (response.json() as { error: { errors?: Array<{ field: string }> } }).error;
      expect(error.errors?.map((item) => item.field)).toContain(field);
    });

    it('lists collab posts other creators own, never automatable (route 3, IM6), to a Viewer too', async () => {
      const { profile, accountId } = await connectAccount();
      graph()
        .get(edgePath({ profile, edge: 'collaborative_media' }))
        .query(true)
        .reply(200, {
          data: [
            {
              id: '18030000000000055',
              username: 'studio.partner',
              caption: 'Our collab',
              media_type: 'IMAGE',
              media_product_type: 'FEED',
              media_url: 'https://scontent.cdninstagram.com/v/collab.jpg',
              permalink: 'https://www.instagram.com/p/Collab/',
              timestamp: '2026-12-01T10:00:00+0000',
            },
          ],
          paging: { cursors: { after: 'QVFIUc1' } },
        });

      const response = await get({
        url: collaborativeMediaPath(accountId),
        token: team.viewerToken,
      });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as {
        data: Array<Record<string, unknown>>;
        meta: { pagination: Record<string, unknown> };
      };
      expect(body.data).toEqual([
        expect.objectContaining({
          instagram_media_id: '18030000000000055',
          owner_username: 'studio.partner',
          kind: 'post',
          is_automatable: false,
          not_automatable_reason: 'not_owner',
        }),
      ]);
      expect(body.meta.pagination).toEqual({ per_page: 25, next: null, has_more: false });
      expect(await storedMediaCount()).toBe(0);
    });

    it('answers 400 on an unknown collab-list query field, and 404 for another organization', async () => {
      const { profile, accountId } = await connectAccount();
      expect(
        (await get({ url: `${collaborativeMediaPath(accountId)}?kind=reel` })).statusCode,
      ).toBe(400);

      const otherTeam = await createInstagramTeam();
      const foreignCall = graph()
        .get(edgePath({ profile, edge: 'collaborative_media' }))
        .query(true)
        .reply(200, { data: [] });
      const foreign = await get({
        url: collaborativeMediaPath(accountId),
        token: otherTeam.ownerToken,
      });
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).reason).toBe('channel_account_not_found');
      expect(foreignCall.isDone()).toBe(false);
    });

    describe('the picker cache (IM7, CC4 — be-read-cache-guard tests 1–5)', () => {
      it('serves a repeated read from the cache, even after Meta changed (test 1)', async () => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'stories' }))
          .query(true)
          .reply(200, STORIES_PAGE);
        const first = await get({ url: storiesPath(accountId) });
        expect(first.statusCode, first.body).toBe(200);

        const changed = graph()
          .get(edgePath({ profile, edge: 'stories' }))
          .query(true)
          .reply(200, LATER_STORIES_PAGE);
        const second = await get({ url: storiesPath(accountId) });

        expect(second.statusCode).toBe(200);
        // request_id differs per request; the cached payload must not.
        const withoutRequestId = (response: typeof first) => {
          const body = response.json() as { data: unknown; meta: Record<string, unknown> };
          const { request_id: _requestId, ...meta } = body.meta;
          return { data: body.data, meta };
        };
        expect(withoutRequestId(second)).toEqual(withoutRequestId(first));
        expect(changed.isDone()).toBe(false);
      });

      it("drops the cached pages when the connection's generation is bumped (test 2)", async () => {
        // Every write path bumps — channel-connection.service.unit.test.ts (CC4).
        const { profile, accountId, connectionId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'stories' }))
          .query(true)
          .reply(200, STORIES_PAGE);
        expect((await get({ url: storiesPath(accountId) })).statusCode).toBe(200);

        await bumpChannelConnectionListCacheGenerationAfterCommit({
          organizationPublicId: team.organization.public_id,
          channelConnectionPublicId: connectionId,
        });
        const fresh = graph()
          .get(edgePath({ profile, edge: 'stories' }))
          .query(true)
          .reply(200, LATER_STORIES_PAGE);
        const response = await get({ url: storiesPath(accountId) });

        expect(response.statusCode).toBe(200);
        expect(fresh.isDone()).toBe(true);
      });

      it("never serves one organization's cached page to another (test 3)", async () => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'stories' }))
          .query(true)
          .reply(200, STORIES_PAGE);
        expect((await get({ url: storiesPath(accountId) })).statusCode).toBe(200);

        const otherTeam = await createInstagramTeam();
        const other = await connectAccount(otherTeam);
        const otherRead = graph()
          .get(edgePath({ profile: other.profile, edge: 'stories' }))
          .query(true)
          .reply(200, LATER_STORIES_PAGE);
        const response = await get({
          url: storiesPath(other.accountId),
          token: otherTeam.ownerToken,
        });

        expect(response.statusCode).toBe(200);
        expect(otherRead.isDone()).toBe(true);
        expect(
          (response.json() as { data: Array<{ instagram_story_id: string }> }).data[0]
            ?.instagram_story_id,
        ).toBe('17900000000000002');
      });

      it('refuses an account revoked while its page is still cached (test 4)', async () => {
        const { profile, accountId } = await connectAccount();
        graph()
          .get(edgePath({ profile, edge: 'stories' }))
          .query(true)
          .reply(200, STORIES_PAGE);
        expect((await get({ url: storiesPath(accountId) })).statusCode).toBe(200);

        // Straight in Postgres: no bump, so the page is still warm.
        await operatorQuery`
          UPDATE app.channel_accounts SET connection_status = 'revoked', disconnected_at = now()
          WHERE public_id = ${accountId}`;
        const response = await get({ url: storiesPath(accountId) });

        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('channel_account_not_found');
      });

      it('reads Meta live each time while Redis is down for the cache (test 5)', async () => {
        const { profile, accountId } = await connectAccount();
        const isCacheKey = (key: unknown) =>
          String(key).startsWith('app:instagram_picker') ||
          String(key).startsWith('app:list_cache_generation');
        const originalGet = redisConnection.get.bind(redisConnection);
        const originalSet = redisConnection.set.bind(redisConnection);
        vi.spyOn(redisConnection, 'get').mockImplementation(((key: string) =>
          isCacheKey(key)
            ? Promise.reject(new Error('ECONNREFUSED'))
            : originalGet(key)) as typeof redisConnection.get);
        vi.spyOn(redisConnection, 'set').mockImplementation(((key: string, ...rest: unknown[]) =>
          isCacheKey(key)
            ? Promise.reject(new Error('ECONNREFUSED'))
            : (originalSet as (...args: unknown[]) => Promise<unknown>)(
                key,
                ...rest,
              )) as typeof redisConnection.set);

        for (const attempt of [1, 2]) {
          const read = graph()
            .get(edgePath({ profile, edge: 'stories' }))
            .query(true)
            .reply(200, STORIES_PAGE);
          const response = await get({ url: storiesPath(accountId) });
          expect(response.statusCode, `${attempt}: ${response.body}`).toBe(200);
          expect(read.isDone()).toBe(true);
        }
      });
    });

    it('reads the partners again on the next refresh after a failed read of them (IM2, C-D27)', async () => {
      const { profile, accountId, connectionId } = await connectAccount();
      await grantPagesEngagement(connectionId);
      const postId = MEDIA_LAST_PAGE.data[0]!.id;
      const partner = { id: '17841400000000077', username: 'studio.partner' };

      for (const attempt of ['fails', 'works'] as const) {
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query((query) => String(query.fields).includes('collaborators'))
          .reply(403, graphError(10));
        graph()
          .get(edgePath({ profile, edge: 'media' }))
          .query((query) => !String(query.fields).includes('collaborators'))
          .reply(200, { data: [MEDIA_LAST_PAGE.data[0]], paging: MEDIA_LAST_PAGE.paging });
        const fallback = graph().get(`/${META_GRAPH_VERSION}/${postId}/collaborators`).query(true);
        const fallbackRead =
          attempt === 'fails'
            ? fallback.reply(403, graphError(10))
            : fallback.reply(200, { data: [{ ...partner, invite_status: 'Accepted' }] });

        expect((await refresh({ accountId })).statusCode).toBe(200);

        expect(fallbackRead.isDone(), attempt).toBe(true);
        await agePostsRead(accountId);
      }
      const list = await get({ url: mediaPath(accountId) });
      expect(dataOf<Array<Record<string, unknown>>>(list)[0]).toMatchObject({
        collaborators: [expect.objectContaining({ username: 'studio.partner' })],
      });
    });
  });
});
